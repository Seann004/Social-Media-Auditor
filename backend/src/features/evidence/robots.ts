import robotsParserModule from 'robots-parser'
import { logCaptureFailure } from './captureLog.js'
import { PAGE_TIMEOUT_MS, ROBOTS_RETRY_DELAYS_MS, USER_AGENT } from './config.js'
import type { UrlGuard } from './urlGuard.js'

export interface RobotsDecision {
  allowed: boolean
  reason: string | null
}

export interface RobotsChecker {
  isAllowed(url: string): Promise<RobotsDecision>
}

type ParseRobots = (url: string, contents: string) => { isAllowed(url: string, userAgent: string): boolean | undefined }

/** The package is `module.exports = fn`, but its types declare an ES default export, which NodeNext resolves wrongly. */
const parseRobots = robotsParserModule as unknown as ParseRobots

/** `networkFailure`: robots.txt could not be reached at all, so the next page asks again instead of keeping the refusal. */
type RuleSet = { kind: 'rules'; isAllowed(url: string): boolean } | { kind: 'fixed'; decision: RobotsDecision; networkFailure?: true }

export interface RobotsOptions {
  /** Waits before each retry after a network failure; one more try than waits. Default ROBOTS_RETRY_DELAYS_MS. */
  retryDelaysMs?: readonly number[]
}

const pause = (ms: number): Promise<void> => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve())

const ALLOW_ALL: RuleSet = { kind: 'fixed', decision: { allowed: true, reason: null } }
export const ROBOTS_DISALLOWED_REASON = 'robots.txt does not allow this page.'

function unreadable(why: string): Extract<RuleSet, { kind: 'fixed' }> {
  return { kind: 'fixed', decision: { allowed: false, reason: `robots.txt could not be read (${why}), so the page was skipped.` } }
}

function getRobotsFile(url: string): Promise<Response> {
  return fetch(url, {
    redirect: 'manual',
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  })
}

function redirectLocation(response: Response, from: string): string | null {
  const location = response.headers.get('location')
  if (response.status < 300 || response.status >= 400 || !location) return null
  try {
    return new URL(location, from).href
  } catch {
    // The guard refuses a url it cannot parse.
    return location
  }
}

/** Fetches robots.txt, following one redirect if the guard allows the target. */
async function fetchRobotsFile(robotsUrl: string, guard: UrlGuard): Promise<Response | RuleSet> {
  const first = await guard.check(robotsUrl)
  if (!first.allowed) return unreadable(first.reason)

  const response = await getRobotsFile(robotsUrl)
  const target = redirectLocation(response, robotsUrl)
  if (target === null) return response
  await response.body?.cancel()

  const verdict = await guard.check(target)
  if (!verdict.allowed) return unreadable(`it redirects to a refused address: ${verdict.reason}`)

  const landed = await getRobotsFile(target)
  if (redirectLocation(landed, target) === null) return landed
  await landed.body?.cancel()
  return unreadable('it redirects more than once')
}

async function loadRules(origin: string, guard: UrlGuard, delaysMs: readonly number[]): Promise<RuleSet> {
  for (let retry = 0; ; retry++) {
    const rules = await loadRulesOnce(origin, guard)
    if (rules.kind === 'rules' || rules.networkFailure !== true || retry >= delaysMs.length) return rules
    await pause(delaysMs[retry])
  }
}

async function loadRulesOnce(origin: string, guard: UrlGuard): Promise<RuleSet> {
  // Rules are matched against this url's origin, even when the file came from a redirect target.
  const robotsUrl = `${origin}/robots.txt`
  try {
    const result = await fetchRobotsFile(robotsUrl, guard)
    if (!(result instanceof Response)) return result

    if (result.status === 404 || result.status === 410) {
      await result.body?.cancel()
      return ALLOW_ALL
    }
    if (!result.ok) {
      await result.body?.cancel()
      return unreadable(`HTTP ${result.status}`)
    }
    const rules = parseRobots(robotsUrl, await result.text())
    return { kind: 'rules', isAllowed: (url) => rules.isAllowed(url, USER_AGENT) === true }
  } catch (err) {
    logCaptureFailure('Could not read robots.txt', robotsUrl, err)
    return { ...unreadable('it could not be fetched'), networkFailure: true }
  }
}

/**
 * Reads a site's robots.txt once and applies it to each url. A missing file allows
 * everything. Any other failure disallows, so that a broken or unreachable robots.txt
 * can never be mistaken for permission. Keep one checker per run: rules are cached, except
 * after a network failure (asked three times, with waits between), which the next page of the site tries again.
 */
export function createRobotsChecker(guard: UrlGuard, options: RobotsOptions = {}): RobotsChecker {
  const delaysMs = options.retryDelaysMs ?? ROBOTS_RETRY_DELAYS_MS
  const rulesByOrigin = new Map<string, Promise<RuleSet>>()

  const rulesFor = (origin: string): Promise<RuleSet> => {
    const known = rulesByOrigin.get(origin)
    if (known) return known
    const pending = loadRules(origin, guard, delaysMs)
    rulesByOrigin.set(origin, pending)
    // A network failure is not kept: the next page of this site reads robots.txt again.
    void pending.then((rules) => {
      if (rules.kind === 'fixed' && rules.networkFailure === true && rulesByOrigin.get(origin) === pending) rulesByOrigin.delete(origin)
    })
    return pending
  }

  return {
    async isAllowed(url: string): Promise<RobotsDecision> {
      let origin: string
      try {
        origin = new URL(url).origin
      } catch {
        return { allowed: false, reason: 'robots.txt could not be checked for an invalid URL.' }
      }
      const rules = await rulesFor(origin)
      if (rules.kind === 'fixed') return rules.decision
      return rules.isAllowed(url) ? { allowed: true, reason: null } : { allowed: false, reason: ROBOTS_DISALLOWED_REASON }
    },
  }
}
