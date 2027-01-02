const TAG = 'text-2xs text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'

/** The clause an item comes from. Opens the clause's wording. */
export function ClauseTag({ reference, onClick }: { reference?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${TAG} max-w-full break-all px-1.5 py-0.5 text-left font-mono`}>
      {reference || 'No ref'}
    </button>
  )
}

/** Opens the guidance on how to check an item. */
export function HelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${TAG} shrink-0 border border-blue-100 px-2 py-0.5 font-semibold`}>
      Help
    </button>
  )
}
