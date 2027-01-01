import type { AiJsonOptions, AiJsonResult, AiPart } from '../../src/features/evidence/aiCall.js'
import type { AssessedItem, AssessInput, AssessItem, AssessOutput } from '../../src/features/evidence/assess.js'

/** What the stand-in AI is asked when it answers from every saved page. */
export interface MapQuestion {
  /** The first block: every page, the same for each item. */
  book: string
  platform: string
  /** One line per test account. */
  accounts: string[]
  /** That every settings section of an account was opened. */
  records: { account: string | null; passageId: string; text: string }[]
  pages: { page: string; kind: string; title: string; address: string; account: string | null; passages: { passageId: string; text: string }[] }[]
  item: { text: string; name: string | null }
  /** What was just done in the app for the item. */
  stepsTaken: string[]
  /** The block with what was seen after the run began, or null when there is none. */
  later: { text: string; pages: MapQuestion['pages']; gone: string[]; clicksFromStart: Record<string, number> } | null
  pictures: Extract<AiPart, { type: 'image' }>[]
  system: string
}

export type MapReply = Record<string, unknown> | null

export function questionOf({ user, system }: AiJsonOptions): MapQuestion {
  const parts = user as readonly AiPart[]
  const texts = parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
  const dataOf = (text: string): Record<string, never> => JSON.parse(text.slice(text.indexOf('{'))) as Record<string, never>
  const added = texts[1]?.startsWith('Seen since') ? dataOf(texts[1] as string) : null
  const asked = dataOf(texts.at(added === null ? 1 : 2) as string)
  return {
    book: texts[0] as string,
    later: added === null ? null : { text: texts[1] as string, pages: added.pages, gone: added.goneLabels, clicksFromStart: added.clicksFromStart },
    platform: dataOf(texts[0] as string).platform,
    accounts: dataOf(texts[0] as string).testAccounts,
    records: [...(dataOf(texts[0] as string).records as MapQuestion['records']), ...((added?.records ?? []) as MapQuestion['records'])],
    // It goes by what it is told: a page named as gone isn't read.
    pages: [...(dataOf(texts[0] as string).pages as MapQuestion['pages']), ...((added?.pages ?? []) as MapQuestion['pages'])].filter((p) => !((added?.goneLabels ?? []) as string[]).includes(p.page)),
    item: asked.item,
    stepsTaken: asked.stepsTaken ?? [],
    pictures: parts.flatMap((p) => (p.type === 'image' ? [p] : [])),
    system,
  }
}

/** A quote of this text, from the page that holds it. */
export function quoteOf(question: MapQuestion, text: string): { passageId: string; text: string }[] {
  const holder = question.pages.flatMap((p) => p.passages).find((p) => p.text.includes(text))
  return holder === undefined ? [] : [{ passageId: holder.passageId, text }]
}

export const replying = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  finding: 'shown',
  absenceMeans: 'no',
  isOpinion: false,
  reason: 'The privacy page offers it.',
  quotes: [],
  conflicting: false,
  confidence: 'high',
  wantPictures: [],
  pictureProof: [],
  ...over,
})

export interface MapAi {
  asked: MapQuestion[]
  ask: (opts: AiJsonOptions) => Promise<AiJsonResult>
}

/** An AI that answers as told. `answer` gets the question and how many were asked before it. */
export function mapAi(answer: (question: MapQuestion, before: number) => MapReply): MapAi {
  const asked: MapQuestion[] = []
  return {
    asked,
    ask: async (opts) => {
      const question = questionOf(opts)
      asked.push(question)
      return { content: answer(question, asked.length - 1), tokens: 1_000, costTokens: 100 }
    },
  }
}

/** An account's line, taken apart again (accountLine). */
function accountOf(line: string): NonNullable<AssessInput['accounts']>[number] {
  const [, label, group, age, state] = /^(.*): (under 18|adult), (?:age (\d+)|age not given), (.*)$/.exec(line) ?? []
  return { label, ageGroup: group === 'adult' ? 'adult' : 'under_18', age: age === undefined ? null : Number(age), untouched: state.startsWith('untouched') }
}

type Assess = (input: AssessInput) => Promise<AssessOutput>

/** The finding that leads to this answer. */
function findingFor({ suggestedResult, notFoundAfterSearch }: AssessedItem): Record<string, unknown> {
  if (suggestedResult === null) return { finding: 'unclear' }
  if (notFoundAfterSearch) return { finding: 'not_found', absenceMeans: suggestedResult }
  if (suggestedResult === 'not_applicable') return { finding: 'feature_absent', absenceMeans: 'not_applicable' }
  return { finding: { yes: 'shown', partially: 'partly_shown', no: 'opposite_shown' }[suggestedResult] }
}

/**
 * Lets a stand-in judge that answers items (assessBatch) answer from the saved pages. It is given each page's passages under the
 * labels the AI sees, with the account or the public page each is from.
 */
export function askingJudge(items: () => readonly AssessItem[], assess: Assess): (opts: AiJsonOptions) => Promise<AiJsonResult> {
  return async (opts) => {
    const question = questionOf(opts)
    const item = items().find((i) => i.text === question.item.text)
    if (item === undefined) throw new Error(`asked about an unknown item: ${question.item.text}`)
    const sent = question.pages.flatMap((p) => p.passages.map((passage) => ({ ...passage, page: p })))
    const output = await assess({
      items: [item],
      platform: question.platform,
      apiKey: opts.apiKey,
      model: opts.model,
      evidenceKind: 'app',
      accounts: question.accounts.map(accountOf),
      passages: [...sent, ...question.records].map(({ passageId, text }, i) => ({ id: passageId, pageId: '', position: i, kind: 'text' as const, text })),
      passageSources: new Map(sent.map(({ passageId, page }) => [passageId, page.account === null ? { helpPage: `https://public.example.test${page.address}` } : { account: page.account, step: 1 }])),
    } as AssessInput)
    const [answer] = output.results
    const content = answer === undefined ? null : replying({ ...findingFor(answer), reason: answer.reason, quotes: answer.quotes.map((q) => ({ passageId: q.passageId ?? 'none', text: q.text })), conflicting: answer.conflicting, confidence: answer.confidence })
    return { content, tokens: output.tokensUsed }
  }
}
