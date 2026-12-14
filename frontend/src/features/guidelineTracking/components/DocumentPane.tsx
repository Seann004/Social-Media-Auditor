import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { usePdf } from '../usePdf'
import { ErrorNote } from './Dialog'
import PdfPane, { type PdfPaneHandle, type PdfPaneProps } from './PdfPane'

interface DocumentPaneProps extends Omit<PdfPaneProps, 'pdf'> {
  guidelineId: string
  versionId: string
}

/** A saved version's document: loads it, then shows it. */
const DocumentPane = forwardRef<PdfPaneHandle, DocumentPaneProps>(function DocumentPane({ guidelineId, versionId, ...view }, ref) {
  const { pdf, error } = usePdf(guidelineId, versionId)
  const pane = useRef<PdfPaneHandle>(null)
  /** Asked for before the document was open. */
  const waiting = useRef<number | null>(null)

  useImperativeHandle(ref, () => ({
    show(place) {
      if (pane.current) pane.current.show(place)
      else waiting.current = place
    },
  }), [])
  useEffect(() => {
    if (!pdf || waiting.current === null) return
    pane.current?.show(waiting.current)
    waiting.current = null
  }, [pdf])

  if (error) return <div className="flex-1 min-h-0 p-4 bg-slate-100"><ErrorNote>{error}</ErrorNote></div>
  if (!pdf) return <p className="flex-1 min-h-0 flex items-center justify-center bg-slate-100 text-sm text-slate-500 animate-pulse">Opening the document…</p>
  return <PdfPane ref={pane} pdf={pdf} {...view} />
})

export default DocumentPane
