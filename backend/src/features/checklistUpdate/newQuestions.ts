import type { ClaudeCallDeps } from '../evidence/claudeCall.js'
import { mergeDuplicates } from '../generator/merge.js'
import type { Requirement } from '../generator/requirements.js'
import { reviewDrafts } from '../generator/review.js'
import { shapeItem, writeChecks } from '../generator/wholeDocument.js'
import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Change } from '../guidelineTracking/types.js'
import type { ClaudeInput } from './ask.js'
import type { NewRequirement } from './judgeChanges.js'
import type { Tokens } from './types.js'

/** Writes questions for what is new in the guideline, with the Generator's own steps. */

/** A question to add: its category is still the heading that Claude gave. */
export type NewQuestion = { item: Omit<VersionItem, 'itemId'>; changeId: number }

export interface NewQuestions extends Tokens {
  questions: NewQuestion[]
  /** Changes that state the same as another one: its question stands for both. */
  repeated: ReadonlySet<number>
  /** Requirements that got no question. */
  missing: { changeId: number; statement: string }[]
}

type Wanted = Requirement & { changeId: number }

/** Joins what is asked for twice. A failed request is tried once more: without it, an admin gets the same question twice. */
async function joinRepeats(input: ClaudeInput & { requirements: readonly Wanted[] }, deps: ClaudeCallDeps): Promise<{ requirements: Wanted[] } & Tokens> {
  if (input.requirements.length < 2) return { requirements: [...input.requirements], inputTokens: 0, outputTokens: 0 }
  const first = await mergeDuplicates({ ...input, withPassages: true }, deps)
  if (!first.failed) return first
  const second = await mergeDuplicates({ ...input, withPassages: true }, deps)
  return { ...second, inputTokens: first.inputTokens + second.inputTokens, outputTokens: first.outputTokens + second.outputTokens }
}

export async function writeNewQuestions(input: ClaudeInput & { wanted: readonly { change: Change; requirement: NewRequirement }[] }, deps: ClaudeCallDeps): Promise<NewQuestions> {
  const listed = input.wanted.map(({ change, requirement }, i): Wanted => ({
    id: `R${i + 1}`, ...requirement, reference: change.clause ?? '', verbatimClauseText: change.after?.text ?? '', changeId: change.id,
  }))
  if (listed.length === 0) return { questions: [], repeated: new Set(), missing: [], inputTokens: 0, outputTokens: 0 }
  const base = { apiKey: input.apiKey, model: input.model, ...(input.signal === undefined ? {} : { signal: input.signal }) }
  const merged = await joinRepeats({ ...base, requirements: listed }, deps)
  const written = await writeChecks({ ...base, requirements: merged.requirements }, deps)
  const reviewed = await reviewDrafts({ ...base, drafts: written.drafts }, deps)
  const changeOf = new Map(merged.requirements.map((r) => [r.id, r.changeId]))
  const asked = new Set(reviewed.drafts.map((draft) => draft.requirementId))
  const missing = merged.requirements.filter((r) => !asked.has(r.id)).map(({ changeId, statement }) => ({ changeId, statement }))
  const kept = new Set(changeOf.values())
  return {
    questions: reviewed.drafts.flatMap((draft): NewQuestion[] => {
      const changeId = changeOf.get(draft.requirementId ?? '')
      if (changeId === undefined) return []
      const { section, text, severity, reference, helpText, verbatimClauseText, itemName, evidenceSource, answerOptions } = shapeItem(draft)
      return [{
        changeId,
        item: { itemDescription: text, category: section, severity, reference: reference || null, itemName, helpText: helpText || null, answerOptions, verbatimClauseText, itemCode: null, rowType: 'ITEM', evidenceSource },
      }]
    }),
    // Which one a repeated requirement was merged into is not kept: with one missing, none of them counts as asked.
    repeated: new Set(missing.length > 0 ? [] : listed.map((r) => r.changeId).filter((id) => !kept.has(id))),
    missing,
    inputTokens: merged.inputTokens + written.inputTokens + reviewed.inputTokens,
    outputTokens: merged.outputTokens + written.outputTokens + reviewed.outputTokens,
  }
}
