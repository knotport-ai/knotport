import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type {
  CollaborationDocument,
  CollaborationDocumentRole
} from '../../../../../shared/conversations/collaboration-document-wire'
import type { SpaceMember } from '../../../../../shared/conversations/collaboration-wire'

type Access = CollaborationDocumentRole | 'inherit'

export function DocumentAccessDialog({
  api,
  document,
  account,
  open,
  close,
  onChanged
}: {
  api: CollaborationApi
  document: CollaborationDocument
  account: string
  open: boolean
  close: () => void
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [members, setMembers] = useState<SpaceMember[]>([])
  const [title, setTitle] = useState(document.title)
  const [audience, setAudience] = useState(document.audience)
  const [roles, setRoles] = useState<Record<string, Access>>({})
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let alive = true
    setLoaded(false)
    setError(false)
    setTitle(document.title)
    setAudience(document.audience)
    setRoles(Object.fromEntries((document.acl ?? []).map((entry) => [entry.accountId, entry.role])))
    const load = async (): Promise<void> => {
      const list: SpaceMember[] = []
      let cursor: string | undefined
      do {
        const response = await api.spaces.members({ spaceId: document.spaceId, cursor }, account)
        if (!response.ok) {
          if (alive) {
            setError(true)
          }
          return
        }
        list.push(
          ...response.value.items.filter(
            (member) => member.state === 'active' && member.role !== 'owner'
          )
        )
        cursor = response.value.nextCursor ?? undefined
      } while (alive && cursor)
      if (alive) {
        setMembers(list)
        setLoaded(true)
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [api, account, document, open])

  const labels: Record<Access, string> = {
    inherit:
      audience === 'space'
        ? t('collaboration.documents.inherit', 'Use group access')
        : t('collaboration.documents.roleNone', 'No access'),
    viewer: t('collaboration.documents.viewer', 'View only'),
    commenter: t('collaboration.documents.commenter', 'Can comment'),
    editor: t('collaboration.documents.editor', 'Can edit')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close()
        }
      }}
    >
      <DialogContent size="form" busy={busy} scrollable>
        <DialogHeader>
          <DialogTitle>{t('collaboration.documents.manageAccess', 'Doc access')}</DialogTitle>
          <DialogDescription>
            {t(
              'collaboration.documents.accessDescription',
              'Choose who in this group can view, comment, or edit this doc.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            setBusy(true)
            const acl = members.flatMap(({ accountId }) => {
              const role = roles[accountId] ?? 'inherit'
              return role === 'inherit' ? [] : [{ accountId, role }]
            })
            void api.documents
              .update(
                {
                  spaceId: document.spaceId,
                  documentId: document.documentId,
                  operationId: createNonSecureContextUuid(),
                  expectedVersion: document.version,
                  title,
                  audience,
                  acl
                },
                account
              )
              .then((result) => {
                setBusy(false)
                setError(!result.ok)
                if (result.ok) {
                  close()
                  onChanged()
                }
              })
          }}
        >
          <label className="grid gap-1 text-settings-body">
            {t('collaboration.documents.title', 'Title')}
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={120}
            />
          </label>
          <Select
            value={audience}
            onValueChange={(value) => {
              if (value === 'space' || value === 'restricted') {
                setAudience(value)
              }
            }}
          >
            <SelectTrigger aria-label={t('collaboration.documents.audience', 'Audience')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="space">
                {t('collaboration.documents.spaceAudience', 'Everyone in this group')}
              </SelectItem>
              <SelectItem value="restricted">
                {t('collaboration.documents.restrictedAudience', 'Only people you choose')}
              </SelectItem>
            </SelectContent>
          </Select>
          <ul className="max-h-64 space-y-1 scrollbar-sleek overflow-auto">
            {members.map((member) => (
              <li key={member.accountId} className="flex items-center justify-between gap-3 py-0.5">
                <span className="min-w-0 truncate text-settings-body">
                  {member.displayName ?? member.accountId}
                </span>
                <Select
                  value={roles[member.accountId] ?? 'inherit'}
                  onValueChange={(role) => {
                    if (
                      role === 'inherit' ||
                      role === 'viewer' ||
                      role === 'commenter' ||
                      role === 'editor'
                    ) {
                      setRoles((current) => ({ ...current, [member.accountId]: role }))
                    }
                  }}
                >
                  <SelectTrigger
                    size="xs"
                    aria-label={member.displayName ?? member.accountId}
                    className="w-36 shrink-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inherit">{labels.inherit}</SelectItem>
                    <SelectItem value="viewer">{labels.viewer}</SelectItem>
                    {member.role !== 'guest' ? (
                      <>
                        <SelectItem value="commenter">{labels.commenter}</SelectItem>
                        <SelectItem value="editor">{labels.editor}</SelectItem>
                      </>
                    ) : null}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
          {error ? (
            <p role="alert" className="text-settings-caption text-destructive">
              {t(
                'collaboration.documents.accessFailed',
                'Access could not be saved. Reopen this dialog and try again.'
              )}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="xs" onClick={close}>
              {t('collaboration.documents.cancel', 'Cancel')}
            </Button>
            <Button size="xs" disabled={busy || !loaded || !title.trim()}>
              {t('collaboration.documents.saveAccess', 'Save access')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
