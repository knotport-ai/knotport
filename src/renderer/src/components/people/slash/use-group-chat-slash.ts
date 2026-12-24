// The `/` palette in a group chat: its members, its Bots and its draft.
import { useCallback, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  GroupConversationView,
  MessageView
} from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { DelegateTargetOption } from '../../conversations/DelegateDialog'
import { peopleSlashSummaryMessages } from './people-slash-summary-messages'
import { peopleSlashDiscussPairs, usePeopleSlashCommands } from './use-people-slash-commands'

export function useGroupChatSlash({
  group,
  accountId,
  localBots,
  messages,
  draft,
  caret,
  mentionOpen,
  isClosed,
  inputRef,
  onDraftChange,
  onManageMembers,
  onSend
}: {
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
  messages: readonly MessageView[]
  draft: string
  caret: number
  mentionOpen: boolean
  isClosed: boolean
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onDraftChange: (text: string, caret: number) => void
  onManageMembers?: () => void
  onSend: (text: string) => void
}) {
  const t = useTranslate()
  const origin = useMemo(
    () => ({ kind: 'group' as const, accountId, originId: group.id, conversationId: group.id }),
    [accountId, group.id]
  )
  const write = useCallback(
    (text: string, at: number) => {
      onDraftChange(text, at)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.setSelectionRange(at, at)
      })
    },
    [inputRef, onDraftChange]
  )

  const roster = useMemo(() => {
    const active = group.botMembers.filter((member) => member.membershipState === 'active')
    const nameOf = (id: string) =>
      group.members.find((member) => member.accountId === id)?.displayName ?? null
    const own = active.flatMap((member) => {
      const bot = localBots.find((entry) => entry.id === member.botId)
      return member.ownerAccountId === accountId && bot
        ? [{ botId: bot.id, name: member.displayName, hostId: bot.hostId }]
        : []
    })
    // Only Bots their owners let the group's members reach can be asked into a discussion.
    const peers = active
      .filter(
        (member) =>
          member.ownerAccountId !== accountId &&
          member.mentionableBy === 'members' &&
          member.accessScope === 'participant_conversations'
      )
      .map((member) => ({
        botId: member.botId,
        name: member.displayName,
        ownerName: nameOf(member.ownerAccountId) ?? member.displayName
      }))
    return {
      active,
      nameOf,
      pairs: peopleSlashDiscussPairs(own, peers),
      bots: {
        mentionableBots: new Set([...active.map((m) => m.botId), ...localBots.map((b) => b.id)])
          .size,
        ownBotsHere: own.length,
        peerBotsHere: peers.length,
        localBots: localBots.filter((bot) => !bot.paused).length
      }
    }
  }, [accountId, group.botMembers, group.members, localBots])

  const delegateTargets = useCallback((): DelegateTargetOption[] => {
    const bots: DelegateTargetOption[] = roster.active.map((member) => ({
      kind: 'bot',
      botId: member.botId,
      ownerAccountId: member.ownerAccountId,
      ownerName:
        member.ownerAccountId === accountId ? '' : (roster.nameOf(member.ownerAccountId) ?? ''),
      name: member.displayName,
      canPassToOwner: member.ownerAccountId !== accountId
    }))
    const people: DelegateTargetOption[] = group.members
      .filter((member) => member.membershipState === 'active' && member.accountId !== accountId)
      .map((member) => ({ kind: 'person', accountId: member.accountId, name: member.displayName }))
    return [...bots, ...people]
  }, [accountId, group.members, roster])

  const summaryMessages = useCallback(
    () =>
      peopleSlashSummaryMessages(messages, {
        self: accountId,
        you: t('people.chat.slash.summaryYou', 'You'),
        person: roster.nameOf,
        bot: (botId) =>
          group.botMembers.find((member) => member.botId === botId)?.displayName ?? null
      }),
    [accountId, group.botMembers, messages, roster.nameOf, t]
  )

  return usePeopleSlashCommands({
    kind: 'group',
    accountId,
    origin,
    bots: roster.bots,
    closed: isClosed,
    pairs: roster.pairs,
    delegateTargets,
    text: draft,
    caret,
    disabled: mentionOpen,
    write,
    summaryMessages,
    onAsk: (rest) => write(`@${rest}`, 1),
    onInvite: onManageMembers,
    onPost: onSend
  })
}
