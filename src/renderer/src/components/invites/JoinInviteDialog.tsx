// Join with an invite: type or paste one, see what it is, then accept. Opening a link never accepts it.
import { useCallback, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  inviteKeyOf,
  parseInviteInput,
  type ParsedInviteInput
} from '../../../../shared/invites/invite-link'
import { AddPersonSearch } from '../people/AddPersonSearch'
import { usePeople } from '../people/use-people'
import { InviteJoinSteps } from './InviteJoinSteps'

export function JoinInviteDialog({
  invite,
  saved = false,
  onClose
}: {
  /** Null asks for a link or code first. */
  invite: string | null
  /** It waits on this computer until it is used or forgotten. */
  saved?: boolean
  onClose: () => void
}): React.JSX.Element {
  const [entered, setEntered] = useState<ParsedInviteInput | null>(
    invite ? { kind: 'invite', invite, key: inviteKeyOf(invite) ?? invite } : null
  )
  // Closing before anything was learned about the invite keeps it for the next start.
  const keep = useRef(false)
  const close = useCallback((): void => {
    if (entered?.kind === 'invite' && !keep.current) {
      void window.api?.invites?.clearPending({ invite: entered.invite }).catch(() => {})
    }
    onClose()
  }, [entered, onClose])
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent size="confirm" surface="raised" steadyTop data-invite-dialog="join">
        {entered === null ? (
          <EnterInvite onEntered={setEntered} />
        ) : entered.kind === 'profile' ? (
          <InviteProfile handle={entered.handle} />
        ) : (
          <InviteJoinSteps
            key={entered.key}
            invite={entered}
            saved={saved}
            keep={keep}
            onAnother={invite ? undefined : () => setEntered(null)}
            onClose={close}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function EnterInvite({
  onEntered
}: {
  onEntered: (entered: ParsedInviteInput) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [unreadable, setUnreadable] = useState(false)
  const submit = (): void => {
    const parsed = parseInviteInput(text)
    if (parsed) {
      onEntered(parsed)
    } else if (text.trim()) {
      setUnreadable(true)
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('invites.join.title', 'Join with an invite')}</DialogTitle>
        <DialogDescription>
          {t('invites.join.detail', 'Paste an invite link, or type the code from its page.')}
        </DialogDescription>
      </DialogHeader>
      <div>
        <Input
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          placeholder={t('invites.join.placeholder', 'Link or code')}
          aria-label={t('invites.join.fieldLabel', 'Invite link or code')}
          aria-invalid={unreadable || undefined}
          surface="soft"
          onChange={(event) => {
            setText(event.target.value)
            setUnreadable(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          }}
        />
        <p
          aria-live="polite"
          className={unreadable ? 'mt-2 text-xs leading-4 text-destructive' : 'sr-only'}
        >
          {unreadable ? t('invites.join.unreadable', 'That’s not an invite link or code.') : null}
        </p>
      </div>
      <DialogFooter>
        <DialogCancel />
        <Button type="button" size="sm" disabled={!text.trim()} onClick={submit}>
          {t('invites.join.continue', 'Continue')}
        </Button>
      </DialogFooter>
    </>
  )
}

/** A public profile link names a person; it can only lead to an ordinary contact request. */
function InviteProfile({ handle }: { handle: string }): React.JSX.Element {
  const t = useTranslate()
  const people = usePeople()
  return (
    <>
      <DialogHeader className="sr-only">
        <DialogTitle>{t('people.add.title', 'Add a person')}</DialogTitle>
      </DialogHeader>
      <AddPersonSearch people={people} autoFocus initialQuery={`@${handle}`} />
      <DialogFooter>
        <DialogCancel>{t('invites.done', 'Done')}</DialogCancel>
      </DialogFooter>
    </>
  )
}
