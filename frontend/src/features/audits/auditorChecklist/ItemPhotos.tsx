import { XCircleIcon as XCircle } from '@phosphor-icons/react'

export interface Photo {
  auditorId: string
  url: string
  name: string
}

interface Props {
  photos: readonly Photo[]
  canRemove: (photo: Photo) => boolean
  onView: (photo: Photo) => void
  onRemove: (photo: Photo) => void
}

export default function ItemPhotos({ photos, canRemove, onView, onRemove }: Props) {
  if (photos.length === 0) return null
  return (
    <ul aria-label="Photos" className="flex flex-wrap gap-2">
      {photos.map((photo, i) => (
        <li key={`${photo.auditorId}_${i}`} className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
          <button
            type="button"
            onClick={() => onView(photo)}
            title={`View ${photo.name} full size`}
            className="block h-full w-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
          >
            <img src={photo.url} alt={photo.name} className="h-full w-full object-cover object-top" />
          </button>
          {canRemove(photo) && (
            <button
              type="button"
              onClick={() => onRemove(photo)}
              title="Remove"
              aria-label={`Remove evidence ${photo.name}`}
              className="absolute right-0.5 top-0.5 rounded-full bg-white opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 [@media(hover:none)]:opacity-100"
            >
              <XCircle size={16} className="text-rose-500" weight="fill" />
            </button>
          )}
          <p className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 py-0.5 text-2xs text-white">{photo.name}</p>
        </li>
      ))}
    </ul>
  )
}
