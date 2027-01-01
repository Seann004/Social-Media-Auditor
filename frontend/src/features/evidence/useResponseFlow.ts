import { useCallback, useRef, useState } from 'react'
import { useStore } from '../../store/useStore'
import type { ChecklistItemStatus } from '../../types'
import { EvidenceApiError, postDecision } from './api'
import { responseAction } from './state'
import type { AnswerStatus, AppliedAnswer, DecisionRequest, DecisionView, SuggestionView } from './types'
import type { UseEvidenceResult } from './useEvidence'

const GENERIC_MESSAGE = 'The decision could not be saved. Check your connection and try again.'

export interface ResponseFlowOptions {
  projectId: string
  /** True for an auditor on an audit that is not locked. Everyone else keeps the plain save path. */
  canDecide: boolean
  evidence: Pick<UseEvidenceResult, 'suggestionsByItem' | 'decisionsByItem' | 'refresh'>
  /** True while the item's answer is one the AI filled in. */
  isFilled?: (itemId: string) => boolean
  /** Text typed in the findings box and not yet saved, or undefined. */
  getUnsavedFindings: (itemId: string) => string | undefined
  /** Text typed in the notes box and not yet saved, or undefined. */
  getUnsavedNotes: (itemId: string) => string | undefined
  /** Resolves when saves started by the page (blur saves) have finished, so none lands after the decision. */
  settleSaves?: () => Promise<void>
  /** Page-local follow-up once the decision is saved (findings box, photos). */
  onDecided: (itemId: string, answer: AppliedAnswer) => void
}

export interface ResponseFlow {
  canDecide: boolean
  /** Handles an answer-button click. False means the flow did not take it: save it the usual way. */
  handleClick: (itemId: string, clicked: ChecklistItemStatus) => Promise<boolean>
  isBusy: (itemId: string) => boolean
  /** A failed decision, for the card. */
  errorFor: (itemId: string) => string | null
}

function messageOf(err: unknown): string {
  return err instanceof EvidenceApiError ? err.message : GENERIC_MESSAGE
}

export function useResponseFlow(options: ResponseFlowOptions): ResponseFlow {
  const { projectId, canDecide, evidence, isFilled, getUnsavedFindings, getUnsavedNotes, settleSaves, onDecided } = options
  const responses = useStore((s) => s.responses)
  const [busyItems, setBusyItems] = useState<ReadonlySet<string>>(new Set())
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  // A ref as well as state: a second click in the same tick must see the first one.
  const inFlight = useRef(new Set<string>())

  const statusOf = (itemId: string): ChecklistItemStatus | undefined => responses[`${projectId}__${itemId}`]?.status
  const suggestionOf = (itemId: string): SuggestionView | null => evidence.suggestionsByItem.get(itemId) ?? null
  const decisionOf = (itemId: string): DecisionView | null => evidence.decisionsByItem.get(itemId) ?? null

  const setError = (itemId: string, message: string | null): void =>
    setErrors((prev) => {
      const { [itemId]: _dropped, ...rest } = prev
      return message === null ? rest : { ...rest, [itemId]: message }
    })

  const submit = useCallback(
    async (itemId: string, suggestionId: string, body: DecisionRequest): Promise<boolean> => {
      if (inFlight.current.has(itemId)) return false
      inFlight.current.add(itemId)
      setBusyItems((prev) => new Set(prev).add(itemId))
      setError(itemId, null)
      try {
        // A blur save still running could land after the decision and bring the old answer back.
        await settleSaves?.()
        // Typed text travels with the decision: the server writes it for this auditor, who may have no row yet.
        const findings = getUnsavedFindings(itemId)
        const notes = getUnsavedNotes(itemId)
        const { answer } = await postDecision(suggestionId, {
          ...body,
          ...(findings !== undefined ? { findings } : {}),
          ...(notes !== undefined ? { notes } : {}),
        })
        const store = useStore.getState()
        store.applyServerAnswer(projectId, itemId, { status: answer.status, findings: answer.findings })
        try {
          await store.refreshAfterAnswer(projectId)
        } catch (err) {
          // The decision is saved; only the score and project status are stale until the next load.
          console.error('[useResponseFlow] Could not refresh compliance after the decision:', err)
        }
        onDecided(itemId, answer)
        void evidence.refresh()
        return true
      } catch (err) {
        setError(itemId, messageOf(err))
        return false
      } finally {
        inFlight.current.delete(itemId)
        setBusyItems((prev) => {
          const next = new Set(prev)
          next.delete(itemId)
          return next
        })
      }
    },
    [projectId, getUnsavedFindings, getUnsavedNotes, settleSaves, onDecided, evidence],
  )

  const handleClick = async (itemId: string, clicked: ChecklistItemStatus): Promise<boolean> => {
    if (!canDecide) return false
    if (inFlight.current.has(itemId)) return true // a decision is posting: this click is not a new answer
    const suggestion = suggestionOf(itemId)
    const decision = decisionOf(itemId)
    const next = responseAction({ suggestion, decision, currentStatus: statusOf(itemId), clicked, isFilled: isFilled?.(itemId) })
    if (next.action === 'save' || !next.suggestionId) return false
    if (next.action === 'accept') {
      await submit(itemId, next.suggestionId, { decision: 'accepted', origin: 'answer_button' })
      return true
    }
    await submit(itemId, next.suggestionId, { decision: 'overridden', origin: 'answer_button', finalResult: clicked as AnswerStatus })
    return true
  }

  return {
    canDecide,
    handleClick,
    isBusy: (itemId) => busyItems.has(itemId),
    errorFor: (itemId) => errors[itemId] ?? null,
  }
}

