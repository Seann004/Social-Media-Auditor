import type { ChecklistItemStatus } from '../../../types'
import type { ResponseFlow } from '../useResponseFlow'
import type { DecisionView, ItemKindView, RunView, SuggestionView } from '../types'
import ProvenanceBadge from './ProvenanceBadge'
import SuggestionCard from './SuggestionCard'

interface Props {
  itemId: string
  flow: ResponseFlow
  suggestion: SuggestionView | undefined
  decision: DecisionView | null
  currentStatus: ChecklistItemStatus | undefined
  /** The AI's high-confidence kind of the item, so the card can say when the suggestion's source can't show it. */
  kind?: ItemKindView
  /** The run the suggestions belong to: an item it left unchecked gets no such note. */
  resultRun?: RunView | null
  /** The day the AI filled the answer in, while nobody has kept or changed it. */
  filledOn?: string | null
  /** Only the platform's own word can answer the item. */
  onlyWord?: boolean
}

/** The suggestion card of one checklist item, wired to the response flow. Without a suggestion only what still has to be said. */
export default function ItemSuggestion({ itemId, flow, suggestion, decision, currentStatus, kind, resultRun, filledOn = null, onlyWord }: Props) {
  if (!suggestion) {
    // A failed answer-button decision on an item without a card still has to be told to the auditor.
    const error = flow.errorFor(itemId)
    return (
      <>
        {filledOn && (
          <p className="mt-3">
            <ProvenanceBadge decision={decision} currentStatus={currentStatus} filledOn={filledOn} />
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-rose-600">
            {error}
          </p>
        )}
      </>
    )
  }
  return (
    <SuggestionCard
      suggestion={suggestion}
      decision={decision}
      currentStatus={currentStatus}
      canDecide={flow.canDecide}
      busy={flow.isBusy(itemId)}
      error={flow.errorFor(itemId)}
      onAccept={() => void flow.accept(itemId)}
      onOverride={() => flow.openOverride(itemId, 'override')}
      onKeepMine={() => flow.openOverride(itemId, 'keep')}
      kind={kind}
      filledOn={filledOn}
      onlyWord={onlyWord}
      unchecked={resultRun?.uncheckedItemIds.includes(itemId) ?? false}
    />
  )
}
