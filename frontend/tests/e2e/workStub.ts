// Divided work on top of the core stub: who does what, each auditor's own part, and the results of each auditor.
// Shapes follow backend/src/features/assignments and features/auditorResults. Nothing here talks to a real server.
import type { Page, Route } from '@playwright/test'
import { CORE_ITEMS, GUIDELINE, SECOND_AUDITOR, SEEDED_PROJECT, installCoreStub, type CoreStub, type StoredAnswer } from './coreStub'
import { AUDITOR, HEAD } from './stubApi'

interface Assignment { itemId: string; userId: string }
interface SendBack { id: string; projectId: string; itemId: string; userId: string; sentBy: string; note: string; sentAt: string; answeredAt: string | null; answerWhenSent: string | null }
interface WorkState { divided: boolean; revision: number; assignments: Assignment[]; off: string[]; submittedBy: string[] }

const PROJECT = SEEDED_PROJECT.id
const PEOPLE = [AUDITOR, SECOND_AUDITOR]
const WEIGHT: Record<string, number> = { compliant: 1, partially: 0.5, non_compliant: 0 }
export const itemId = (key: (typeof CORE_ITEMS)[number]['key']): string => `${PROJECT}-${key}`
const ALL_ITEMS = CORE_ITEMS.map((it) => itemId(it.key))

/** An empty page of the app's origin, on which no script runs. */
export const BLANK_PAGE = '/blank-page'

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
const NO_EFFECTS = { stopCounting: [], countAgain: [], reopen: [], lookAgain: [], unassigned: [] }

export interface WorkStub extends CoreStub {
  work(): WorkState
  sendBacks(): SendBack[]
}

/** One project, in progress, with two auditors. Undivided until the head auditor saves. */
export async function installWorkStub(page: Page): Promise<WorkStub> {
  const core = await installCoreStub(page, { project: 'in_progress' })
  const project = () => core.project(PROJECT)!
  project().memberIds.push(SECOND_AUDITOR.userId)
  let work: WorkState = { divided: false, revision: 0, assignments: [], off: [], submittedBy: [] }

  let sendBacks: SendBack[] = []
  let finalAnswers: { itemId: string; resolvedBy: string; resolvedStatus: string; notes: string; resolvedAt: string; lookAgain: boolean }[] = []

  const isOn = (id: string) => !work.off.includes(id)
  const has = (userId: string, id: string) => isOn(id) && (!work.divided || work.assignments.some((a) => a.itemId === id && a.userId === userId))
  const itemsOf = (userId: string) => ALL_ITEMS.filter((id) => has(userId, id))
  const answersOf = (userId: string) => core.answers(PROJECT).filter((a) => a.userId === userId && has(userId, a.itemId))
  const waitingFor = () => PEOPLE.map((u) => u.userId).filter((u) => itemsOf(u).length > 0 && !work.submittedBy.includes(u))
  const unassigned = () => ALL_ITEMS.filter((id) => isOn(id) && !PEOPLE.some((u) => has(u.userId, id)))
  const isApproved = () => project().submissionStatus === 'approved'

  const headView = () => ({
    available: true, divided: work.divided, revision: work.revision, submittedBy: work.submittedBy, submissionStatus: project().submissionStatus,
    assignments: work.divided ? work.assignments : PEOPLE.flatMap((u) => ALL_ITEMS.map((id) => ({ itemId: id, userId: u.userId }))),
    items: CORE_ITEMS.map((it, i) => ({ itemId: itemId(it.key), guidelineId: `${PROJECT}-${GUIDELINE.guidelineId}`, category: GUIDELINE.categories[0], on: isOn(itemId(it.key)), code: null, reference: `OSC ${i + 1}`, text: it.text })),
  })
  const auditorView = (userId: string) => ({
    available: true, divided: work.divided, myItemCount: itemsOf(userId).length, mySubmittedAt: work.submittedBy.includes(userId) ? '2027-01-02T09:00:00.000Z' : null,
    sharedItemIds: itemsOf(userId).filter((id) => PEOPLE.every((u) => has(u.userId, id))), waitingFor: waitingFor(), unassigned: unassigned().length,
  })
  const summaryOf = ({ userId, userName }: { userId: string; userName: string }) => {
    const mine = answersOf(userId)
    const count = (result: StoredAnswer['result']) => mine.filter((a) => a.result === result).length
    const scored = mine.filter((a) => a.result in WEIGHT)
    return {
      userId, name: userName, onProject: true, assigned: itemsOf(userId).length, done: mine.length,
      compliant: count('compliant'), partially: count('partially'), nonCompliant: count('non_compliant'), notApplicable: count('not_applicable'), flagged: count('needs_review'),
      score: scored.length === 0 ? null : Math.round((scored.reduce((sum, a) => sum + WEIGHT[a.result], 0) / scored.length) * 1000) / 10,
      kappa: null, sharedItems: 0, status: work.submittedBy.includes(userId) ? 'submitted' : mine.length > 0 ? 'in_progress' : 'not_started',
    }
  }

  const submit = (route: Route, userId: string) => {
    if (answersOf(userId).length < itemsOf(userId).length) return json(route, { error: 'Answer every item of your part first.' }, 409)
    work = { ...work, submittedBy: [...work.submittedBy, userId] }
    sendBacks = sendBacks.map((r) => (r.userId === userId && r.answeredAt === null ? { ...r, answeredAt: '2027-01-02T12:00:00.000Z' } : r))
    const movedToReview = waitingFor().length === 0 && unassigned().length === 0
    if (movedToReview) Object.assign(project(), { submissionStatus: 'pending_review', projectStatus: 'under_review' })
    return json(route, { success: true, movedToReview, waitingFor: waitingFor(), unassigned: unassigned().length })
  }
  const review = (route: Route) => {
    const { approved, remarks, sendBackTo = [] } = route.request().postDataJSON() as { approved: boolean; remarks: string; sendBackTo?: string[] }
    core.reviews.push({ projectId: PROJECT, approved, remarks })
    if (!approved) work = { ...work, submittedBy: work.submittedBy.filter((u) => !sendBackTo.includes(u)) }
    Object.assign(project(), approved ? { submissionStatus: 'approved', projectStatus: 'completed' } : { submissionStatus: 'rejected', projectStatus: 'in_progress', submissionRemarks: remarks })
    return json(route, { success: true })
  }
  const settle = (route: Route, id: string) => {
    const { status, notes } = route.request().postDataJSON() as { status: string; notes: string }
    finalAnswers = [...finalAnswers.filter((f) => f.itemId !== id), { itemId: id, resolvedBy: HEAD.userId, resolvedStatus: status, notes, resolvedAt: '2027-01-02T10:00:00.000Z', lookAgain: false }]
    return json(route, { success: true })
  }
  // Mirrors backend/src/features/sendBack/sendBack.ts: to whoever holds or answered it; only a submitted part opens again.
  const sendBack = (route: Route) => {
    const { items } = route.request().postDataJSON() as { items: { itemId: string; note: string }[] }
    const answered = core.answers(PROJECT)
    const people = (id: string) => (work.divided ? work.assignments.filter((a) => a.itemId === id).map((a) => a.userId) : [...new Set(answered.filter((a) => a.itemId === id).map((a) => a.userId))])
    const answerOf = (id: string, userId: string) => answered.find((a) => a.itemId === id && a.userId === userId)?.result ?? null
    const rows = items.flatMap(({ itemId: id, note }) => people(id).map((userId) => ({
      id: `sb-${sendBacks.length}-${id}-${userId}`, projectId: PROJECT, itemId: id, userId, sentBy: HEAD.userId, note, sentAt: `2027-01-02T10:${String(sendBacks.length).padStart(2, '0')}:00.000Z`, answeredAt: null,
      answerWhenSent: answerOf(id, userId),
    })))
    const sentTo = [...new Set(rows.map((r) => r.userId))]
    // Every note is kept, also a second one on a question still waiting.
    sendBacks = [...sendBacks, ...rows]
    work = { ...work, submittedBy: work.submittedBy.filter((u) => !sentTo.includes(u)) }
    if (project().submissionStatus === 'pending_review') Object.assign(project(), { submissionStatus: 'rejected', projectStatus: 'in_progress', submissionRemarks: '' })
    return json(route, { success: true, sentTo, count: items.length })
  }
  const saveWork = (route: Route) => {
    const change = route.request().postDataJSON() as { revision: number; assignments: Assignment[]; off: string[]; on: string[] }
    if (change.revision !== work.revision) return json(route, { error: 'Someone changed the work meanwhile. Reload to see it.' }, 409)
    work = { ...work, divided: true, revision: work.revision + 1, assignments: change.assignments, off: [...work.off.filter((id) => !change.on.includes(id)), ...change.off] }
    return json(route, headView())
  }

  const switchItem = (route: Route, id: string) => {
    const { on } = route.request().postDataJSON() as { on: boolean }
    const others = work.off.filter((other) => other !== id)
    work = { ...work, off: on ? others : [...others, id] }
    return json(route, { success: true })
  }

  await page.route(`**${BLANK_PAGE}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '' }))
  // Registered after the core stub, so it runs first. What it does not know falls through.
  await page.route(`**/api/projects/${PROJECT}/**`, (route) => {
    const request = route.request()
    const userId = (request.headers()['authorization'] ?? '').replace('Bearer e2e-token-', '')
    const isHead = userId === HEAD.userId
    // Item ids hold the project id too, so only the first one is cut off.
    const rest = new URL(request.url()).pathname.split(`/projects/${PROJECT}`)[1]
    const settled = /^\/results\/([^/]+)\/resolve$/.exec(rest)
    if (settled && request.method() === 'POST' && isHead) return settle(route, settled[1])
    const switched = /^\/work\/items\/([^/]+)$/.exec(rest)
    if (switched && request.method() === 'PUT' && isHead) return switchItem(route, switched[1])
    switch (`${request.method()} ${rest}`) {
      case 'GET /resolutions': return json(route, finalAnswers)
      case 'GET /send-backs': return json(route, { sendBacks: sendBacks.filter((r) => isHead || r.userId === userId) })
      case 'POST /send-back': return isHead ? sendBack(route) : json(route, { error: 'Only the head auditor can send questions back.' }, 403)
      case 'GET /work': return json(route, isHead ? headView() : auditorView(userId))
      case 'POST /work/preview': return json(route, NO_EFFECTS)
      case 'PUT /work': return saveWork(route)
      case 'GET /auditor-results': return json(route, { auditors: PEOPLE.map(summaryOf), filledByAi: 0 })
      case 'POST /submit': return submit(route, userId)
      case 'POST /review': return review(route)
      // An auditor is sent only their own answers until approval.
      case 'GET /results':
        return json(route, core.answers(PROJECT).filter((a) => isHead || isApproved() || a.userId === userId).map((a) => ({
          ...a, resultId: `r-${a.itemId}-${a.userId}`, guidelineId: `${PROJECT}-${GUIDELINE.guidelineId}`, timeSubmitted: '2027-01-02T08:00:00.000Z', filledByAi: false,
        })))
      case 'GET /checklist':
        return json(route, CORE_ITEMS.filter((it) => (isHead || isApproved() ? isOn(itemId(it.key)) : has(userId, itemId(it.key)))).map((it, i) => ({
          itemId: itemId(it.key), guidelineId: `${PROJECT}-${GUIDELINE.guidelineId}`, category: GUIDELINE.categories[0], itemDescription: it.text, severity: 'major', reference: `OSC ${i + 1}`,
          itemName: null, itemCode: null, rowType: null, helpText: null, verbatimClauseText: null, answerOptions: null,
        })))
      default: return route.fallback()
    }
  })
  return Object.assign(core, { work: () => work, sendBacks: () => sendBacks })
}
