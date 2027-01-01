import { rateLimit } from 'express-rate-limit'
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express'
import { API_RATE_WINDOW_MS, MAX_ROUTE_PARAM_LENGTH, ROUTE_ID_PATTERN } from './config.js'
import type { AuditData, ProjectAccess } from './auditData.js'

export const fail = (res: Response, status: number, error: string): void => {
  res.status(status).json({ error })
}
export const invalid = (res: Response): void => fail(res, 400, 'Invalid request')
export const notFound = (res: Response, error = 'Not found'): void => fail(res, 404, error)

export type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>

/** Express 4 does not catch a rejected promise, so every async handler goes through here. */
export function route(handler: AsyncHandler): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next)
  }
}

/** Every route parameter must be a short id: letters, digits and dashes. Anything else is 400. */
export const validParams: RequestHandler = (req, res, next) => {
  for (const value of Object.values(req.params)) {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ROUTE_PARAM_LENGTH || !ROUTE_ID_PATTERN.test(value)) {
      res.status(400).json({ error: 'Invalid request' })
      return
    }
  }
  next()
}

/** A limit for each signed-in user. It must come after requireSession. */
export function userLimiter(limit: number): RequestHandler {
  return rateLimit({
    windowMs: API_RATE_WINDOW_MS,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (_req, res) => String((res.locals.session as { userId: string }).userId),
    handler: (_req, res) => {
      res.status(429).json({ error: 'Too many requests. Wait a moment and try again.' })
    },
  })
}

/** True when `access` is exactly one of the allowed values. */
export function isAllowed(access: ProjectAccess | null, allowed: readonly ProjectAccess[]): boolean {
  return allowed.some((a) => a === access)
}

/**
 * Body-parser failures and anything a handler throws. The answer is always plain JSON: no stack, no
 * database message, no key. The cause goes to the log.
 */
export const jsonErrorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const status = typeof err?.status === 'number' ? err.status : 500
  if (res.headersSent) return
  if (status === 413) {
    res.status(413).json({ error: 'Request too large' })
  } else if (status >= 400 && status < 500) {
    res.status(400).json({ error: 'Invalid request' })
  } else {
    const cause = err instanceof Error ? err.message : typeof err?.message === 'string' ? err.message : 'unknown error'
    console.error(`[evidence] ${req.method} ${req.path} failed:`, cause)
    res.status(500).json({ error: 'Something went wrong' })
  }
}

/** One request at a time per project, inside this process. Returns a release function, or null when held. */
export function createProjectLock(): (projectId: string) => (() => void) | null {
  const held = new Set<string>()
  return (projectId) => {
    if (held.has(projectId)) return null
    held.add(projectId)
    return () => void held.delete(projectId)
  }
}

/** The signed-in user, as requireSession left it. */
export const sessionOf = (res: Response): { userId: string; role: string } => res.locals.session

/** Who sets the AI up: the address, the repository and the test accounts. They review the audit, so they don't run it. */
export const SET_UP: readonly ProjectAccess[] = ['head_auditor']
/** Who runs the AI and decides on its answers. */
export const RUN: readonly ProjectAccess[] = ['auditor']
/** Who sees the set-up, the runs and their answers. */
export const VIEW: readonly ProjectAccess[] = ['head_auditor', 'auditor']

const NO_ACCESS = 'You do not have access to this project.'
export const ONLY_HEAD_SETS_UP = 'Only the head auditor of this project can change the AI set-up.'
export const ONLY_AUDITOR_RUNS = 'Only an auditor on this project can run AI checks.'

export interface ProjectGate {
  /**
   * The caller's access to a project, checked against the allowed values. Answers 403 itself when it fails: with `refusal`
   * for someone who is on the project in another role. Anyone else isn't told more than that they have no access.
   */
  authorise(res: Response, projectId: string, allowed: readonly ProjectAccess[], refusal?: string): Promise<boolean>
  /** Middleware for routes with the project in `:id`. */
  onProject(allowed: readonly ProjectAccess[], refusal?: string): RequestHandler
}

export function projectGate(audit: Pick<AuditData, 'getProjectAccess'>): ProjectGate {
  async function authorise(res: Response, projectId: string, allowed: readonly ProjectAccess[], refusal = NO_ACCESS): Promise<boolean> {
    const { userId, role } = sessionOf(res)
    const access = await audit.getProjectAccess(projectId, userId, role)
    if (isAllowed(access, allowed)) return true
    fail(res, 403, access === null ? NO_ACCESS : refusal)
    return false
  }

  const onProject = (allowed: readonly ProjectAccess[], refusal?: string): RequestHandler =>
    route(async (req, res, next) => {
      if (await authorise(res, req.params.id, allowed, refusal)) next()
    })

  return { authorise, onProject }
}

/**
 * One piece of work at a time per project, inside this process: a second call waits for the first to
 * settle, whether it succeeded or failed. Unlike createProjectLock, nobody is refused.
 */
export function createProjectQueue(): <T>(projectId: string, work: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>()
  return (projectId, work) => {
    const previous = tails.get(projectId) ?? Promise.resolve()
    const run = previous.then(work)
    const tail = run.catch(() => undefined)
    tails.set(projectId, tail)
    // Forget the project once nothing is waiting behind this call.
    void tail.then(() => {
      if (tails.get(projectId) === tail) tails.delete(projectId)
    })
    return run
  }
}
