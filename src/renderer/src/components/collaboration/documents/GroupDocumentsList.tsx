import { useState } from 'react'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SpaceEmptyLine, SpaceRow, SpaceSectionTitle } from '@/components/shared-spaces/space-rows'
import type { CollaborationDocument } from '../../../../../shared/conversations/collaboration-wire'
import { documentPeerColorClass } from './document-peer-color'
import type { DocumentPeer } from './use-open-document-peers'

const TITLE_MAX = 120

export function GroupDocumentsList({
  documents,
  peers,
  direct,
  onCreate,
  onOpen
}: {
  documents: readonly CollaborationDocument[]
  peers: ReadonlyMap<string, DocumentPeer>
  /** A chat between two people, where a new doc is open to the other person at once. */
  direct: boolean
  /** Absent for people who may only read here. Resolves false when nothing was created. */
  onCreate?: (title: string) => Promise<boolean>
  onOpen: (document: CollaborationDocument) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [title, setTitle] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const naming = onCreate !== undefined && title !== null

  const create = async (): Promise<void> => {
    if (!onCreate || !title?.trim() || busy) {
      return
    }
    setBusy(true)
    const created = await onCreate(title.trim())
    setBusy(false)
    if (created) {
      setTitle(null)
    }
  }

  return (
    <section className="flex flex-col gap-0.5" data-group-documents="">
      <SpaceSectionTitle
        className="px-2"
        action={
          onCreate && !naming ? (
            <Button type="button" size="xs" variant="ghost" onClick={() => setTitle('')}>
              {t('collaboration.documents.create', 'New doc')}
            </Button>
          ) : null
        }
      >
        {t('collaboration.documents.documents', 'Docs')}
      </SpaceSectionTitle>
      {naming ? (
        <form
          className="flex flex-col gap-1 px-2 pb-1"
          onSubmit={(event) => {
            event.preventDefault()
            void create()
          }}
        >
          <div className="flex items-center gap-1">
            <Input
              autoFocus
              density="compact"
              className="min-w-0 flex-1"
              value={title}
              maxLength={TITLE_MAX}
              placeholder={t('collaboration.documents.title', 'Title')}
              aria-label={t('collaboration.documents.title', 'Title')}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setTitle(null)
                }
              }}
            />
            <Button type="submit" size="xs" variant="ghost" disabled={busy || !title.trim()}>
              {t('collaboration.documents.createShort', 'Create')}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setTitle(null)}>
              {t('collaboration.documents.cancel', 'Cancel')}
            </Button>
          </div>
          {direct ? (
            <p className="text-settings-caption text-muted-foreground">
              {t(
                'collaboration.documents.directDisclosure',
                'Both people in this chat can edit the new doc.'
              )}
            </p>
          ) : null}
        </form>
      ) : null}
      {documents.length === 0 && !naming ? (
        <SpaceEmptyLine>
          {onCreate
            ? t(
                'collaboration.documents.emptyWriter',
                'Create a doc to write together with everyone here.'
              )
            : t('collaboration.documents.empty', 'No docs yet.')}
        </SpaceEmptyLine>
      ) : null}
      <ul className="flex flex-col">
        {documents.map((document) => {
          const peer = peers.get(document.documentId)
          return (
            <li
              key={document.documentId}
              data-document-row={document.documentId}
              data-document-peer={peer ? '' : undefined}
              className={cn('relative', peer && documentPeerColorClass(peer.accountId))}
            >
              {peer ? (
                <span
                  aria-hidden
                  className="document-strip pointer-events-none absolute inset-y-1.5 start-0"
                />
              ) : null}
              <SpaceRow
                className="min-h-8 py-1"
                leading={<FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                title={document.title}
                onSelect={() => onOpen(document)}
                trailing={<DocumentRowNote document={document} peer={peer} />}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Who is in the doc right now, else what is unusual about the viewer's access to it. */
function DocumentRowNote({
  document,
  peer
}: {
  document: CollaborationDocument
  peer: DocumentPeer | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const note = peer
    ? t('collaboration.documents.peerEditing', '{{name}} is editing', {
        name: peer.name ?? t('collaboration.documents.someone', 'Someone')
      })
    : document.permissions.role === 'viewer'
      ? t('collaboration.documents.viewer', 'View only')
      : document.permissions.role === 'commenter'
        ? t('collaboration.documents.commenter', 'Can comment')
        : document.audience === 'restricted'
          ? t('collaboration.documents.restricted', 'Restricted')
          : null
  return note ? (
    <span className="max-w-36 truncate pe-1 text-settings-caption text-muted-foreground">
      {note}
    </span>
  ) : null
}
