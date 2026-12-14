import { useState } from 'react'
import { DownloadSimpleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { fetchVersionFile, messageOf } from '../api'
import { versionTitle } from '../format'
import { NO_MARKS } from '../marks'
import type { GuidelineVersion } from '../types'
import Dialog, { ErrorNote } from './Dialog'
import DocumentPane from './DocumentPane'

/** The browser needs the address a moment longer than the click. */
const KEEP_ADDRESS_MS = 10_000

async function download({ guidelineId, id, fileName }: GuidelineVersion): Promise<void> {
  const bytes = await fetchVersionFile(guidelineId, id)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), KEEP_ADDRESS_MS)
}

export default function ViewVersionDialog({ version, onClose }: { version: GuidelineVersion; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await download(version)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={versionTitle(version)}
      onClose={onClose}
      size="xl"
      bodyClassName="flex flex-col h-[75vh] min-h-0"
      footer={
        <>
          {error ? <div className="mr-auto"><ErrorNote>{error}</ErrorNote></div> : <p className="mr-auto text-xs text-slate-500 truncate max-w-full">{version.fileName}</p>}
          <Button variant="secondary" size="sm" onClick={save} disabled={busy}>
            <DownloadSimpleIcon size={15} aria-hidden />{busy ? 'Preparing…' : 'Download PDF'}
          </Button>
        </>
      }
    >
      <DocumentPane guidelineId={version.guidelineId} versionId={version.id} label={versionTitle(version)} zoom={1} marks={NO_MARKS} />
    </Dialog>
  )
}
