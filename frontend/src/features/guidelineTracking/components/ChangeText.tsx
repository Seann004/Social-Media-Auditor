import type { ChangePart } from '../types'

/** A change's text with the old words in red and the new ones in green. */
export function Parts({ parts }: { parts: readonly ChangePart[] }) {
  return <>{parts.map((part, i) => <span key={i}>{i > 0 && ' '}<Part part={part} /></span>)}</>
}

function Part({ part }: { part: ChangePart }) {
  if (part.op === 'removed') return <del className="bg-rose-100 text-rose-800 rounded-sm px-0.5">{part.text}</del>
  if (part.op === 'added') return <ins className="bg-emerald-100 text-emerald-800 rounded-sm px-0.5 no-underline">{part.text}</ins>
  return <span>{part.text}</span>
}
