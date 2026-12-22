import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'
import type { CollaborationDocument } from '../../../../../shared/conversations/collaboration-document-wire'
import type { DocumentReplicaView } from './document-sync-state'

export function documentPermissionLabel(
  document: Pick<CollaborationDocument, 'permissions'>,
  t: Translate
): string {
  switch (document.permissions.role) {
    case 'editor':
      return t('collaboration.documents.editor', 'Can edit')
    case 'commenter':
      return t('collaboration.documents.commenter', 'Can comment')
    case 'viewer':
      return t('collaboration.documents.viewer', 'View only')
  }
}

export function documentSyncLabel(state: DocumentReplicaView, t: Translate): string {
  switch (state.phase) {
    case 'up-to-date':
      return state.queued > 0
        ? t('collaboration.documents.saving', 'Saving…')
        : t('collaboration.documents.upToDate', 'Up to date')
    case 'offline':
      return t('collaboration.documents.offline', 'Offline · edits are saved on this device')
    case 'blocked':
      return state.document
        ? t('collaboration.documents.accessChanged', 'Your access changed')
        : t('collaboration.documents.noAccess', 'You no longer have access to this doc')
    case 'error':
      return t('collaboration.documents.syncFailed', 'Sync paused · retrying')
    case 'loading':
      return t('collaboration.documents.opening', 'Opening doc…')
  }
}

export function DocumentFooter({
  state,
  onDiscard
}: {
  state: DocumentReplicaView
  onDiscard: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const { document } = state
  const showRecovery = state.phase === 'blocked' && state.queued > 0
  return (
    <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-settings-caption text-muted-foreground">
      {document ? (
        <span role="status" data-document-sync={state.phase}>
          {`${documentSyncLabel(state, t)} · ${documentPermissionLabel(document, t)}`}
        </span>
      ) : null}
      {showRecovery ? (
        <span className="flex flex-wrap items-center gap-1">
          <span>
            {t('collaboration.documents.keptLocally', 'Unsent edits are saved on this device.')}
          </span>
          {state.recoveryText ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void navigator.clipboard.writeText(state.recoveryText)}
            >
              {t('collaboration.documents.copyDraft', 'Copy draft')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              if (confirmDiscard) {
                onDiscard()
              } else {
                setConfirmDiscard(true)
              }
            }}
          >
            {confirmDiscard
              ? t('collaboration.documents.confirmDiscard', 'Confirm discard')
              : t('collaboration.documents.discardDraft', 'Discard draft')}
          </Button>
          {confirmDiscard ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setConfirmDiscard(false)}
            >
              {t('collaboration.documents.cancel', 'Cancel')}
            </Button>
          ) : null}
        </span>
      ) : null}
    </footer>
  )
}
