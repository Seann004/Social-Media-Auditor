import type { AiJsonOptions, AiJsonResult, AiPart } from '../../src/features/evidence/aiCall.js'

/** What the stand-in AI is asked when it answers from every saved page. */
export interface MapQuestion {
  /** The first block: every page, the same for each item. */
  book: string
  pages: { page: string; kind: string; title: string; account: string | null; passages: { passageId: string; text: string }[] }[]
  item: { text: string; name: string | null }
  pictures: Extract<AiPart, { type: 'image' }>[]
  system: string
}

export type MapReply = Record<string, unknown> | null

export function questionOf({ user, system }: AiJsonOptions): MapQuestion {
  const parts = user as readonly AiPart[]
  const texts = parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
  const dataOf = (text: string): Record<string, never> => JSON.parse(text.slice(text.indexOf('{'))) as Record<string, never>
  return {
    book: texts[0] as string,
    pages: dataOf(texts[0] as string).pages,
    item: dataOf(texts[1] as string).item,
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
