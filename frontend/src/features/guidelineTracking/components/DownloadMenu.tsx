import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { DownloadSimpleIcon, FilePdfIcon, FileXlsIcon } from '@phosphor-icons/react'
import { fetchTracking, fetchVersionFile } from '../api'
import { fileSize, shownDate, versionTitle } from '../format'
import type { GuidelineVersion } from '../types'
import { FOCUS } from './styles'

interface DownloadMenuProps {
  guideline: { id: string; name: string }
  /** Saved document versions. With none, the button exports the checklist straight away. */
  versionCount: number
  exporting: boolean
  onExport: () => void
}

type Versions = { status: 'loading' } | { status: 'ready'; versions: GuidelineVersion[] } | { status: 'failed' }

const MENU_WIDTH = 288
/** Room the menu needs below the button before it opens upwards instead. */
const MENU_ROOM = 340

/** Fixed to the screen under the button (or above it near the bottom), so no card around the button can cut it off. */
function placeUnder(button: HTMLElement): CSSProperties {
  const rect = button.getBoundingClientRect()
  const right = Math.max(8, window.innerWidth - rect.right)
  const opensUp = rect.bottom + MENU_ROOM > window.innerHeight && rect.top > MENU_ROOM
  return opensUp
    ? { position: 'fixed', right, bottom: window.innerHeight - rect.top + 4, width: MENU_WIDTH }
    : { position: 'fixed', right, top: rect.bottom + 4, width: MENU_WIDTH }
}

const ITEM = `w-full flex items-start gap-2.5 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-50 disabled:cursor-wait ${FOCUS}`

function saveFile(bytes: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Released a moment later: revoking during the click can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The library's download button: the checklist as Excel, or any saved version of the document as a PDF. */
export default function DownloadMenu({ guideline, versionCount, exporting, onExport }: DownloadMenuProps) {
  const [open, setOpen] = useState(false)
  const [versions, setVersions] = useState<Versions>({ status: 'loading' })
  const [downloading, setDownloading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ position: 'fixed' })

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setVersions({ status: 'loading' })
    setError(null)
    fetchTracking(guideline.id, controller.signal)
      .then((state) => setVersions({ status: 'ready', versions: state.versions }))
      .catch(() => { if (!controller.signal.aborted) setVersions({ status: 'failed' }) })
    const inside = (target: EventTarget | null) =>
      target instanceof Node && Boolean(box.current?.contains(target) || menu.current?.contains(target))
    const closeOutside = (event: MouseEvent) => { if (!inside(event.target)) setOpen(false) }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    // A fixed menu would stay put while its button moves away, so scrolling the page or resizing closes it.
    const closeOnMove = (event: Event) => { if (!inside(event.target)) setOpen(false) }
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('scroll', closeOnMove, true)
    window.addEventListener('resize', closeOnMove)
    return () => {
      controller.abort()
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('scroll', closeOnMove, true)
      window.removeEventListener('resize', closeOnMove)
    }
  }, [open, guideline.id])

  function press() {
    if (versionCount === 0) onExport()
    else {
      if (!open && button.current) setPlace(placeUnder(button.current))
      setOpen((was) => !was)
    }
  }

  async function downloadVersion(version: GuidelineVersion) {
    setDownloading(version.id)
    setError(null)
    try {
      saveFile(await fetchVersionFile(guideline.id, version.id), version.fileName)
      setOpen(false)
    } catch {
      setError("Couldn't download that version. Try again.")
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        onClick={press}
        disabled={exporting}
        aria-haspopup={versionCount > 0 ? 'menu' : undefined}
        aria-expanded={versionCount > 0 ? open : undefined}
        className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 disabled:cursor-wait disabled:hover:bg-transparent disabled:hover:text-slate-400"
        title={exporting ? 'Exporting…' : versionCount > 0 ? 'Download the checklist or a version' : 'Export to Excel'}
        aria-label={versionCount > 0 ? `Download ${guideline.name}` : `Export ${guideline.name} to Excel`}
      >
        <DownloadSimpleIcon size={15} />
      </button>

      {open && createPortal(
        <div
          ref={menu}
          role="menu"
          aria-label={`Download ${guideline.name}`}
          style={place}
          className="z-50 max-w-[calc(100vw-1rem)] bg-white border border-slate-200 rounded-xl shadow-lg py-1"
        >
          <button type="button" role="menuitem" className={ITEM} onClick={() => { setOpen(false); onExport() }}>
            <FileXlsIcon size={18} className="text-emerald-600 shrink-0 mt-0.5" aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-800">Checklist (Excel)</span>
              <span className="block text-2xs text-slate-500">The current checklist questions</span>
            </span>
          </button>

          <p className="px-3 pt-2 pb-1 text-2xs font-semibold uppercase tracking-wide text-slate-400 border-t border-slate-100 mt-1">Document versions (PDF)</p>
          {versions.status === 'loading' && <p className="px-3 py-2 text-xs text-slate-500">Loading versions…</p>}
          {versions.status === 'failed' && <p className="px-3 py-2 text-xs text-rose-600">Couldn't load the versions.</p>}
          {versions.status === 'ready' && versions.versions.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">No saved versions.</p>}
          {versions.status === 'ready' && (
            <div className="max-h-64 overflow-y-auto">
              {versions.versions.map((version) => (
                <button
                  key={version.id}
                  type="button"
                  role="menuitem"
                  className={ITEM}
                  disabled={downloading !== null}
                  onClick={() => downloadVersion(version)}
                >
                  <FilePdfIcon size={18} className="text-rose-500 shrink-0 mt-0.5" aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-800 truncate">{versionTitle(version)}</span>
                    <span className="block text-2xs text-slate-500 truncate">
                      {downloading === version.id ? 'Downloading…' : `${shownDate(version.createdAt)} · ${fileSize(version.fileSize)}`}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {error && <p role="alert" className="px-3 py-2 text-xs text-rose-600 border-t border-slate-100">{error}</p>}
        </div>,
        document.body,
      )}
    </div>
  )
}
