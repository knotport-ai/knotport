import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type {
  GroupConversationView,
  BotMentionableByView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { chatErrorSentence, getChatClientStore } from '../people/chat-client-store'
import type { UnifiedGroupMentionCandidate } from './unified-group-mentions'

type BotCandidate = Extract<UnifiedGroupMentionCandidate, { kind: 'bot' }>

export function GroupMentionInviteDialog({
  group,
  accountId,
  candidate,
  eligible,
  onDismiss,
  onConfirmed
}: {
  group: GroupConversationView
  accountId: AccountId
  candidate: BotCandidate
  eligible: boolean
  onDismiss: () => void
  onConfirmed: (bot: BotCandidate) => void
}) {
  const t = useTranslate()
  const [phase, setPhase] = useState<'choose' | 'sending' | 'waiting'>('choose')
  const [error, setError] = useState<string | null>(null)
  const busy = phase !== 'choose'
  const unavailable = t(
    'people.chat.botNotRegistered',
    'This bot hasn’t synced yet. Try again after it connects.'
  )
  const member = group.botMembers.find(
    (bot) =>
      bot.botId === candidate.botId &&
      bot.ownerAccountId === accountId &&
      bot.membershipState === 'active'
  )

  // The RPC response and the renderer's change event can arrive in either order.
  // The send resolver must already see the new member when the draft changes.
  useEffect(() => {
    if (phase === 'waiting' && member) {
      onDismiss()
      onConfirmed({ ...candidate, needsInvite: false, name: member.displayName })
    }
  }, [phase, member, candidate, onDismiss, onConfirmed])

  useEffect(() => {
    if (phase !== 'waiting') {
      return
    }
    const timer = setTimeout(() => {
      setError(chatErrorSentence({ kind: 'unreachable' }))
      setPhase('choose')
    }, 10000)
    return () => clearTimeout(timer)
  }, [phase])

  async function invite(mentionableBy: BotMentionableByView) {
    const store = getChatClientStore()
    const snapshot = store.getSnapshot()
    if (
      !eligible ||
      busy ||
      !store.api ||
      snapshot.status !== 'ready' ||
      snapshot.accountId !== accountId ||
      candidate.ownerAccountId !== accountId
    ) {
      return
    }
    setPhase('sending')
    setError(null)
    try {
      const result = await store.api.inviteGroupBot({
        conversationId: group.id,
        botId: candidate.botId,
        mentionableBy
      })
      if (
        result.ok &&
        result.value.id === group.id &&
        result.value.botMembers.some(
          (bot) =>
            bot.botId === candidate.botId &&
            bot.ownerAccountId === accountId &&
            bot.membershipState === 'active'
        )
      ) {
        setPhase('waiting')
        return
      }
      setError(result.ok ? unavailable : chatErrorSentence(result.error))
    } catch {
      setError(chatErrorSentence({ kind: 'unreachable' }))
    }
    setPhase('choose')
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onDismiss()
        }
      }}
    >
      <DialogContent steadyTop>
        <DialogHeader>
          <DialogTitle>{t('bots.groups.inviteMention', 'Invite & mention')}</DialogTitle>
          <DialogDescription>
            {t(
              'bots.groups.inviteMentionScope',
              'Invite {{bot}} to {{group}}? Everyone can see its replies. Choose who can mention it.',
              { bot: candidate.name, group: group.title }
            )}
          </DialogDescription>
        </DialogHeader>
        {error || (!busy && !eligible) ? (
          <p role="alert" className="text-sm text-destructive">
            {error ?? unavailable}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || !eligible}
            onClick={() => void invite('members')}
          >
            {t('bots.groups.allowEveryone', 'All members')}
          </Button>
          <Button disabled={busy || !eligible} onClick={() => void invite('owner')}>
            {t('bots.groups.onlyICanMention', 'Only I can mention it')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
