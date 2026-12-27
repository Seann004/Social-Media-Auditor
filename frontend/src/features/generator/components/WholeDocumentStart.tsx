import { useEffect, useState } from 'react'
import { FilePdfIcon as FilePdf, PlayIcon as Play } from '@phosphor-icons/react'

interface WholeDocumentStartProps {
  fileName: string
  pages: number
  chars: number
  estimateUsd: number
  onStart: () => void
  busy: boolean
  /** 'quick' when no Claude key is set: the free Groq Quick draft runs instead, so there is no cost. */
  mode?: 'claude' | 'quick'
}

/** Before a paid "Full document" run: what will be read and roughly what it costs, with a Start button. */
export default function WholeDocumentStart({ fileName, pages, chars, estimateUsd, onStart, busy, mode = 'claude' }: WholeDocumentStartProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 py-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-red-100 bg-red-50">
        <FilePdf size={20} className="text-red-500" />
      </div>
      <div className="w-full max-w-sm">
        <p className="break-all text-sm font-bold text-slate-800">{fileName}</p>
        <p className="mt-1 text-xs text-slate-400">
          {pages} {pages === 1 ? 'page' : 'pages'} · {chars.toLocaleString('en-US')} characters
        </p>
        {mode === 'claude' ? (
          <>
            <p className="mt-3 text-sm font-medium text-slate-600">Estimated cost: about ${estimateUsd.toFixed(2)}</p>
            <p className="mt-1 text-xs text-slate-400">Claude lists the document's requirements, then writes and reviews one check for each. This can take several minutes.</p>
          </>
        ) : (
          <p className="mt-3 text-xs text-slate-500">
            No Claude key is set on the server, so the free Quick draft (Groq) will be used: it reads about 100,000 characters and gives up to 12 items.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onStart}
        disabled={busy}
        className="flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
      >
        <Play size={14} weight="fill" />
        {mode === 'claude' ? 'Start' : 'Start (Quick draft)'}
      </button>
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "Reading the whole document… m:ss", counting up from when the run started. */
export function WholeDocumentProgress({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center">
      <div className="h-12 w-12 animate-spin rounded-full border-4 border-blue-100 border-t-blue-600" />
      <p className="text-lg font-bold text-slate-800">
        Reading the whole document… {Math.floor(seconds / 60)}:{pad(seconds % 60)}
      </p>
      <p className="max-w-sm text-xs text-slate-400">
        Claude Sonnet 5.5 is reading every page. If you leave this page, choose the same PDF and press Start again: the run
        still going on the server is picked up, not paid for twice.
      </p>
    </div>
  )
}
