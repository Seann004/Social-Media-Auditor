import { useEffect, useState } from 'react'
import { fetchVersionFile, messageOf } from './api'
import { loadPdf, type LoadedPdf } from './pdfFile'

/** A saved version's document, opened for drawing and closed when it is no longer shown. */
export function usePdf(guidelineId: string, versionId: string): { pdf: LoadedPdf | null; error: string | null } {
  const [pdf, setPdf] = useState<LoadedPdf | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let opened: LoadedPdf | null = null
    setPdf(null)
    setError(null)

    async function open() {
      const bytes = await fetchVersionFile(guidelineId, versionId, controller.signal)
      // In development React runs this twice: the first run stops here.
      if (controller.signal.aborted) return
      const loaded = await loadPdf(bytes)
      if (controller.signal.aborted) return loaded.close()
      opened = loaded
      setPdf(loaded)
    }
    open().catch((err: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(err))
    })
    return () => {
      controller.abort()
      opened?.close()
    }
  }, [guidelineId, versionId])

  return { pdf, error }
}
