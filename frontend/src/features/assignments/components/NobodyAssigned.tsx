/** The last column of a row. It keeps its width, so that the ticks stay in line. */
export default function NobodyAssigned({ show, label = 'Nobody assigned' }: { show: boolean; label?: string }) {
  return (
    <span className="md:w-32 shrink-0">
      {show && <span className="inline-block px-2 py-0.5 rounded-md text-2xs font-semibold bg-amber-50 text-amber-700 ring-1 ring-amber-200 whitespace-nowrap">{label}</span>}
    </span>
  )
}
