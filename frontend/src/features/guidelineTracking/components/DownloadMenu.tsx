import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { DownloadSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { Guideline } from '../../../types'
import { versionParts } from '../../guidelines/versionParts'
import { fetchChecklistVersions, fetchTracking, fetchVersionFile } from '../api'
import { fileSize, shownDate, versionTitle } from '../format'
import { versionsPath } from '../paths'
import type { ChecklistVersionSummary, GuidelineVersion } from '../types'
import { exportChecklistVersion } from '../versionExcel'
import { FIELD, FOCUS, LABEL } from './styles'

interface DownloadMenuProps {
  guideline: Guideline
  /** Saved document versions. With none, and the checklist still at v1.0, the button exports the checklist straight away. */
  versionCount: number
  exporting: boolean
  onExport: () => void
}

type Versions = { status: 'loading' } | { status: 'ready'; versions: GuidelineVersion[] } | { status: 'failed' }
type Checklists = { status: 'loading' } | { status: 'ready'; versions: ChecklistVersionSummary[] } | { status: 'failed' }

/** A checklist past v1.0 has older versions to download. */
const isPastFirst = (version: string): boolean => !['', '1', '1.0'].includes(versionParts(version).number)

const MENU_WIDTH = 340
/** Room the menu needs below the button before it opens upwards instead. */
const MENU_ROOM = 300

/** Fixed to the screen under the button (or above it near the bottom), so no card around the button can cut it off. */
function placeUnder(button: HTMLElement): CSSProperties {
  const rect = button.getBoundingClientRect()
  // On a narrow screen the panel shrinks, and slides right so its left edge stays on screen too.
  const width = Math.min(MENU_WIDTH, window.innerWidth - 16)
  const right = Math.min(Math.max(8, window.innerWidth - rect.right), window.innerWidth - width - 8)
  const opensUp = rect.bottom + MENU_ROOM > window.innerHeight && rect.top > MENU_ROOM
  return opensUp
    ? { position: 'fixed', right, bottom: window.innerHeight - rect.top + 4, width }
    : { position: 'fixed', right, top: rect.bottom + 4, width }
}

type FileKind = 'excel' | 'pdf'
/** The current checklist, exported as today: used when its saved versions can't be listed. */
const CURRENT = 'current'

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

/** The library's download button: choose the file (checklist as Excel, or the document as a PDF) and its version, then download. */
export default function DownloadMenu({ guideline, versionCount, exporting, onExport }: DownloadMenuProps) {
  const [open, setOpen] = useState(false)
  const [versions, setVersions] = useState<Versions>({ status: 'loading' })
  const [checklists, setChecklists] = useState<Checklists>({ status: 'loading' })
  const [kind, setKind] = useState<FileKind>('excel')
  const [chosen, setChosen] = useState<{ excel: string; pdf: string }>({ excel: '', pdf: '' })
  const [downloading, setDownloading] = useState(false)
  const ids = { file: useId(), version: useId() }
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ position: 'fixed' })

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setVersions({ status: 'loading' })
    setChecklists({ status: 'loading' })
    setError(null)
    setKind('excel')
    setChosen({ excel: '', pdf: '' })
    fetchTracking(guideline.id, controller.signal)
      .then((state) => setVersions({ status: 'ready', versions: state.versions }))
      .catch(() => { if (!controller.signal.aborted) setVersions({ status: 'failed' }) })
    fetchChecklistVersions(guideline.id, controller.signal)
      .then((list) => setChecklists({ status: 'ready', versions: list.versions }))
      .catch(() => { if (!controller.signal.aborted) setChecklists({ status: 'failed' }) })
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

  const hasMenu = versionCount > 0 || isPastFirst(guideline.version)

  function press() {
    if (!hasMenu) onExport()
    else {
      if (!open && button.current) setPlace(placeUnder(button.current))
      setOpen((was) => !was)
    }
  }

  const excelOptions: { id: string; text: string }[] =
    checklists.status === 'ready' && checklists.versions.length > 0
      ? checklists.versions.map((v, i) => ({ id: v.id, text: `v${v.number} · ${i === 0 ? 'current' : shownDate(v.createdAt)}` }))
      : checklists.status === 'loading' ? [] : [{ id: CURRENT, text: 'Current checklist' }]
  const pdfOptions: { id: string; text: string }[] =
    versions.status === 'ready' ? versions.versions.map((v) => ({ id: v.id, text: `${versionTitle(v)} · ${shownDate(v.createdAt)} · ${fileSize(v.fileSize)}` })) : []
  const options = kind === 'excel' ? excelOptions : pdfOptions
  const picked = options.find((o) => o.id === chosen[kind]) ?? options[0]
  const loading = kind === 'excel' ? checklists.status === 'loading' : versions.status === 'loading'
  const note = kind === 'pdf' && versions.status === 'failed' ? "Couldn't load the versions."
    : kind === 'pdf' && versions.status === 'ready' && versions.versions.length === 0 ? 'No saved versions.' : null

  async function download() {
    if (!picked) return
    const isCurrent = kind === 'excel' && (picked.id === CURRENT || picked.id === excelOptions[0]?.id)
    if (isCurrent) {
      setOpen(false)
      onExport()
      return
    }
    setDownloading(true)
    setError(null)
    try {
      if (kind === 'excel') await exportChecklistVersion(guideline, picked.id)
      else {
        const version = versions.status === 'ready' ? versions.versions.find((v) => v.id === picked.id) : undefined
        if (!version) throw new Error('No such version')
        saveFile(await fetchVersionFile(guideline.id, version.id), version.fileName)
      }
      setOpen(false)
    } catch {
      setError("Couldn't download that version. Try again.")
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        onClick={press}
        disabled={exporting}
        aria-haspopup={hasMenu ? 'dialog' : undefined}
        aria-expanded={hasMenu ? open : undefined}
        className="p-1.5 sm:p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 disabled:cursor-wait disabled:hover:bg-transparent disabled:hover:text-slate-400"
        title={exporting ? 'Exporting…' : hasMenu ? 'Download the checklist or a version' : 'Export to Excel'}
        aria-label={hasMenu ? `Download ${guideline.name}` : `Export ${guideline.name} to Excel`}
      >
        <DownloadSimpleIcon size={15} />
      </button>

      {open && createPortal(
        <div
          ref={menu}
          role="dialog"
          aria-label={`Download ${guideline.name}`}
          style={place}
          className="z-50 max-w-[calc(100vw-1rem)] bg-white border border-slate-200 rounded-xl shadow-lg p-3 space-y-3"
        >
          <div>
            <label htmlFor={ids.file} className={LABEL}>File</label>
            <select id={ids.file} className={FIELD} value={kind} disabled={downloading}
              onChange={(event) => { setKind(event.target.value as FileKind); setError(null) }}>
              <option value="excel">Checklist (Excel)</option>
              <option value="pdf">Document (PDF)</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.version} className={LABEL}>Version</label>
            <select id={ids.version} className={FIELD} value={picked?.id ?? ''} disabled={downloading || options.length === 0}
              onChange={(event) => { const id = event.target.value; setChosen((was) => ({ ...was, [kind]: id })); setError(null) }}>
              {options.length === 0 && <option value="">{loading ? 'Loading versions…' : 'None'}</option>}
              {options.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}
            </select>
            {note && <p className={`mt-1.5 text-xs ${versions.status === 'failed' ? 'text-rose-600' : 'text-slate-500'}`}>{note}</p>}
          </div>
          {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
          <div className="flex items-center justify-between gap-3 pt-1">
            <Link to={versionsPath(guideline.id)} onClick={() => setOpen(false)} className={`text-xs font-semibold text-blue-600 hover:text-blue-700 rounded-md ${FOCUS}`}>
              All checklist versions
            </Link>
            <Button size="sm" onClick={() => void download()} disabled={!picked || downloading}>
              {downloading ? 'Downloading…' : 'Download'}
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
