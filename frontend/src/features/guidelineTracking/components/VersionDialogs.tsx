import { deleteVersion, editVersion, previewAddress, stopTracking, trackAddress, uploadVersion } from '../api'
import { versionTitle } from '../format'
import { uploadPath } from '../paths'
import type { GuidelineCheck, GuidelineVersion, KnownSource, TrackingState } from '../types'
import ConfirmDialog from './ConfirmDialog'
import RenameDialog from './RenameDialog'
import TrackDialog from './TrackDialog'
import UploadVersionDialog from './UploadVersionDialog'
import ViewVersionDialog from './ViewVersionDialog'

export type OpenDialog =
  | { kind: 'track' | 'upload' | 'stop' }
  | { kind: 'view' | 'rename' | 'delete'; version: GuidelineVersion }

interface VersionDialogsProps {
  dialog: OpenDialog | null
  guidelineId: string
  state: TrackingState
  suggested?: KnownSource
  onState: (state: TrackingState) => void
  /** What a check found, or null when there is nothing to say. */
  onChecked: (check: GuidelineCheck) => void
  onSaid: (text: string | null) => void
  onClose: () => void
}

/** Everything the version history asks in a dialog. */
export default function VersionDialogs({ dialog, guidelineId: id, state, suggested, onState, onChecked, onSaid, onClose }: VersionDialogsProps) {
  switch (dialog?.kind) {
    case 'track':
      return (
        <TrackDialog onOpen={(url) => previewAddress(id, url)} source={state.source} suggested={suggested} uploadTo={uploadPath(id)} onClose={onClose} onTrack={async (request) => {
          const done = await trackAddress(id, request)
          onState(done.state)
          onChecked(done.check)
        }} />
      )
    case 'upload':
      return (
        <UploadVersionDialog hasVersions={state.versions.length > 0} sourceUrl={state.source?.url ?? null} onClose={onClose} onUpload={async (request) => {
          const done = await uploadVersion(id, request)
          onState(done.state)
          onSaid(`Saved as version ${done.version.versionNo}.`)
        }} />
      )
    case 'stop':
      return (
        <ConfirmDialog title="Stop tracking?" action="Stop tracking" onClose={onClose} onConfirm={async () => {
          onState((await stopTracking(id)).state)
          onSaid(null)
        }}>
          <p>The web address is no longer checked. The versions saved so far stay here.</p>
        </ConfirmDialog>
      )
    case 'view':
      return <ViewVersionDialog version={dialog.version} onClose={onClose} />
    case 'rename':
      return (
        <RenameDialog version={dialog.version} onClose={onClose}
          onSave={async (label) => onState((await editVersion(id, dialog.version.id, { label })).state)} />
      )
    case 'delete':
      return (
        <ConfirmDialog title="Delete this version?" action="Delete version" onClose={onClose} onConfirm={async () => {
          onState((await deleteVersion(id, dialog.version.id)).state)
          onSaid(null)
        }}>
          <p><strong className="text-slate-800">{versionTitle(dialog.version)}</strong> and its document are removed for everyone, with the list of checklist updates it led to. The checklist itself stays as it is. This cannot be undone.</p>
        </ConfirmDialog>
      )
    default:
      return null
  }
}
