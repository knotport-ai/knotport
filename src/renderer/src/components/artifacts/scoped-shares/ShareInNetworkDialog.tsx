import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { contactDisplayName, type ContactView } from '@/components/people/people-view-model'
import type {
  CollaborationInput,
  CollaborationShareScope
} from '../../../../../shared/conversations/collaboration-wire'
import { useShareScopeLabels } from './ScopedShareReview'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'

export type NetworkShareTarget =
  | { kind: 'bot' | 'workspace'; id: string; label: string }
  /** One fixed version of a group's file. The service accepts only people already in the group. */
  | {
      kind: 'artifact'
      id: string
      label: string
      spaceId: string
      memberIds: readonly string[]
    }

const scopeByTarget = {
  bot: ['view', 'run_bot', 'publish_output'],
  workspace: ['view', 'edit_files', 'publish_output'],
  artifact: ['view']
} satisfies Record<NetworkShareTarget['kind'], readonly CollaborationShareScope[]>

export function ShareInNetworkDialog({
  target,
  contacts,
  onClose
}: {
  target: NetworkShareTarget
  contacts: readonly ContactView[]
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels = useShareScopeLabels()
  const headingId = useId()
  const expiresId = useId()
  const [query, setQuery] = useState('')
  const [recipient, setRecipient] = useState<ContactView | null>(null)
  const [expiryDays, setExpiryDays] = useState('7')
  const [scopes, setScopes] = useState<CollaborationShareScope[]>(['view'])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const attempted = useRef<CollaborationInput<'shares.create'> | null>(null)
  const days = Number(expiryDays)
  const validDays = Number.isInteger(days) && days >= 1 && days <= 30
  const visible = contacts.filter(
    (contact) =>
      (target.kind !== 'artifact' || target.memberIds.includes(contact.id)) &&
      `${contactDisplayName(contact)} ${contact.handle ?? ''}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase())
  )

  const share = async (): Promise<void> => {
    const api = window.api?.collaboration
    if (!api || !recipient || !validDays || busy) {
      return
    }
    setBusy(true)
    setFailed(false)
    try {
      const targetId =
        attempted.current?.targetId ??
        (target.kind === 'workspace'
          ? (await requireCollaboration(api.shares.prepareWorkspace({ workspaceId: target.id })))
              .targetId
          : target.id)
      const input = attempted.current ?? {
        recipientAccountId: recipient.id,
        targetKind: target.kind,
        targetId,
        ...(target.kind === 'artifact' ? { spaceId: target.spaceId } : {}),
        scopes,
        operationId: createNonSecureContextUuid(),
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString()
      }
      attempted.current = input
      await requireCollaboration(api.shares.create(input))
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent steadyTop size="form" density="compact" busy={busy}>
        <DialogHeader>
          <DialogTitle size="compact">
            {t('collaboration.shares.shareInNetwork', 'Share in Network')}
          </DialogTitle>
          <DialogDescription size="compact">{target.label}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor={headingId} className="font-medium text-settings-body">
            {t('collaboration.shares.recipient', 'Recipient')}
          </label>
          <Input
            id={headingId}
            density="compact"
            autoComplete="off"
            disabled={busy}
            value={query}
            placeholder={t('collaboration.shares.findPerson', 'Find by name or Knotport ID')}
            onChange={(event) => {
              setQuery(event.target.value)
              setRecipient(null)
              attempted.current = null
            }}
          />
          {visible.length > 0 ? (
            <ul className="max-h-32 overflow-y-auto scrollbar-sleek rounded-md bg-muted/40 p-1">
              {visible.map((contact) => (
                <li key={contact.id}>
                  <Button
                    variant={recipient?.id === contact.id ? 'secondary' : 'ghost'}
                    size="xs"
                    className="w-full justify-start"
                    type="button"
                    disabled={busy}
                    aria-pressed={recipient?.id === contact.id}
                    onClick={() => {
                      setRecipient(contact)
                      attempted.current = null
                    }}
                  >
                    <span className="truncate">{contactDisplayName(contact)}</span>
                    {contact.handle ? (
                      <span className="truncate text-muted-foreground">{contact.handle}</span>
                    ) : null}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-settings-detail text-muted-foreground">
              {t('collaboration.shares.noContacts', 'No matching contacts.')}
            </p>
          )}
        </div>
        <fieldset className="grid grid-cols-2 gap-2" disabled={busy}>
          <legend className="mb-2 font-medium text-settings-body">
            {t('collaboration.shares.permission', 'Access')}
          </legend>
          {scopeByTarget[target.kind].map((scope) => (
            <label key={scope} className="flex items-center gap-2 text-settings-detail">
              <Checkbox
                checked={scopes.includes(scope)}
                disabled={scope === 'view' || busy}
                onCheckedChange={(checked) => {
                  setScopes((previous) =>
                    checked === true
                      ? [...previous, scope]
                      : previous.filter((entry) => entry !== scope)
                  )
                  attempted.current = null
                }}
              />
              {labels[scope]}
            </label>
          ))}
        </fieldset>
        <label htmlFor={expiresId} className="flex items-center gap-3 text-settings-detail">
          {t('collaboration.shares.expiryDays', 'Expires in days')}
          <Input
            className="w-16"
            density="compact"
            id={expiresId}
            type="number"
            min={1}
            max={30}
            disabled={busy}
            value={expiryDays}
            onChange={(event) => {
              setExpiryDays(event.target.value)
              attempted.current = null
            }}
          />
        </label>
        {scopes.includes('run_bot') ? (
          <p className="text-muted-foreground text-settings-detail">
            {t('collaboration.shares.approvalRequired', 'Required for bot runs')}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="text-destructive text-settings-detail">
            {t('collaboration.shares.createFailed', 'Could not share this item. Try again.')}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" size="xs" disabled={busy}>
              {t('collaboration.shares.cancel', 'Cancel')}
            </Button>
          </DialogClose>
          <Button
            size="xs"
            disabled={!recipient || !validDays || busy}
            onClick={() => void share()}
          >
            {t('collaboration.shares.sendOffer', 'Send offer')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
