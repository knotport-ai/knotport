import { useId, useMemo, useState } from 'react'
import { Check, Copy, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItemSlot } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { PersonAvatar } from '../people/PersonAvatar'
import type { PersonView } from '../people/people-view-model'
import type { SharedSpacesApi, SpaceInvite, SpaceSummary } from './shared-spaces-model'
import { MAX_INVITE_DAYS } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { expiryLabel, roleAccessLabel, roleLabel } from './shared-spaces-labels'
import { SpaceChoiceRow, SpaceRow } from './space-rows'

const EXPIRY_CHOICES = [1, 3, MAX_INVITE_DAYS] as const

export function InviteToSpaceDialog({
  open,
  onOpenChange,
  api,
  space,
  candidates,
  excludedAccountIds,
  initialRole = 'member',
  onInvited
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: SharedSpacesApi
  space: SpaceSummary
  candidates: readonly PersonView[]
  excludedAccountIds: ReadonlySet<string>
  initialRole?: 'member' | 'guest'
  onInvited: (invite: SpaceInvite) => void
}): React.JSX.Element {
  const t = useTranslate()
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [recipient, setRecipient] = useState<PersonView | null>(null)
  const [role, setRole] = useState<'member' | 'guest'>(initialRole)
  const [days, setDays] = useState<number>(MAX_INVITE_DAYS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<SpaceInvite | null>(null)

  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return candidates
      .filter((person) => !excludedAccountIds.has(person.id))
      .filter(
        (person) =>
          needle === '' ||
          person.name.toLocaleLowerCase().includes(needle) ||
          person.handle?.toLocaleLowerCase().includes(needle)
      )
  }, [candidates, excludedAccountIds, query])

  const close = (next: boolean): void => {
    if (busy) {
      return
    }
    if (!next) {
      setRecipient(null)
      setSent(null)
      setError(null)
      setQuery('')
    }
    onOpenChange(next)
  }

  const submit = async (): Promise<void> => {
    if (!recipient || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      const invite = await api.createInvite(space.spaceId, {
        recipientAccountId: recipient.id,
        role,
        expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
      })
      setSent(invite)
      onInvited(invite)
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'members'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {t('sharedSpaces.inviteDialog.title', 'Invite to {{group}}', { group: space.title })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.inviteDialog.description',
              'They review the access before joining. Only the account you choose can accept.'
            )}
          </DialogDescription>
        </DialogHeader>
        {sent && recipient ? (
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-sm text-foreground">
              <Check aria-hidden className="size-4 text-muted-foreground" />
              {t('sharedSpaces.inviteDialog.sent', 'Invitation sent to {{name}}.', {
                name: recipient.name
              })}
            </p>
            <p className="text-settings-detail text-muted-foreground">
              {`${roleLabel(sent.role, t)} · ${expiryLabel(sent.expiresAt, t)}`}
            </p>
            <DialogFooter>
              {sent.link ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(sent.link ?? '')
                      .then(() =>
                        toast.success(
                          t('sharedSpaces.inviteDialog.copied', 'Invitation link copied')
                        )
                      )
                  }}
                >
                  <Copy aria-hidden />
                  {t('sharedSpaces.inviteDialog.copy', 'Copy link')}
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => close(false)}>
                {t('sharedSpaces.done', 'Done')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={searchId} variant="dialog-field">
                {t('sharedSpaces.inviteDialog.person', 'Person')}
              </Label>
              <div className="relative">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id={searchId}
                  density="compact"
                  inset="leadingIcon"
                  autoFocus
                  value={query}
                  placeholder={t('sharedSpaces.inviteDialog.search', 'Search your contacts')}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div
                role="listbox"
                aria-label={t('sharedSpaces.inviteDialog.contacts', 'Contacts')}
                className="flex max-h-44 flex-col overflow-y-auto scrollbar-sleek"
              >
                {shown.map((person) => (
                  <SpaceRow
                    key={person.id}
                    selected={recipient?.id === person.id}
                    className="min-h-10 py-1"
                    leading={
                      <PersonAvatar className="size-7" name={person.name} face={person.face} />
                    }
                    title={person.name}
                    detail={person.handle}
                    onSelect={() => setRecipient(person)}
                  />
                ))}
                {shown.length === 0 ? (
                  <p className="px-2 py-2 text-settings-detail text-muted-foreground">
                    {t(
                      'sharedSpaces.inviteDialog.noContacts',
                      'Add the person in People first, then invite them here.'
                    )}
                  </p>
                ) : null}
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-[13px]">
                {t('sharedSpaces.inviteDialog.access', 'Access')}
              </legend>
              <RadioGroup
                layout="rows"
                value={role}
                onValueChange={(value) => setRole(value === 'guest' ? 'guest' : 'member')}
              >
                {(['member', 'guest'] as const).map((value) => (
                  <RadioGroupItemSlot key={value} value={value}>
                    <SpaceChoiceRow
                      title={roleLabel(value, t)}
                      detail={roleAccessLabel(value, t)}
                    />
                  </RadioGroupItemSlot>
                ))}
              </RadioGroup>
            </fieldset>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px]">
                {t('sharedSpaces.inviteDialog.expiry', 'Invitation ends in')}
              </span>
              <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
                <SelectTrigger
                  size="sm"
                  aria-label={t('sharedSpaces.inviteDialog.expiry', 'Invitation ends in')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {EXPIRY_CHOICES.map((choice) => (
                    <SelectItem key={choice} value={String(choice)}>
                      {choice === 1
                        ? t('sharedSpaces.inviteDialog.oneDay', '1 day')
                        : t('sharedSpaces.inviteDialog.days', '{{count}} days', { count: choice })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <p className="text-settings-detail text-muted-foreground">
              {t(
                'sharedSpaces.inviteDialog.history',
                'Members can read the conversation and files shared before they joined.'
              )}
            </p>

            {error ? <DialogError>{error}</DialogError> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => close(false)}
              >
                {t('sharedSpaces.cancel', 'Cancel')}
              </Button>
              <Button type="submit" size="sm" disabled={busy || !recipient}>
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                {t('sharedSpaces.inviteDialog.send', 'Send invite')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
