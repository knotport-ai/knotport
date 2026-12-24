// The `/` palette in a 1:1 People chat: its Bots, its draft and Private mode.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../../shared/bot-types'
import { BotIdSchema, type MessageView } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { DelegateTargetOption } from '../../conversations/DelegateDialog'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../../native-chat/composer/editor/native-chat-composer-input'
import {
  mentionableDirectBotMembers,
  resolveLocalDirectMentionOwnBots
} from '../direct-chat-bot-mention-resolve'
import type { DirectChatState } from '../use-direct-chat'
import { peopleSlashSummaryMessages } from './people-slash-summary-messages'
import { peopleSlashDiscussPairs, usePeopleSlashCommands } from './use-people-slash-commands'

type Draft = { text: string; caret: number }

export function useDirectChatSlash({
  accountId,
  personName,
  origin,
  chat,
  localBots,
  messages,
  privateMode,
  inputRef,
  chatKey,
  drafts,
  setHasDraftText,
  botMentions
}: {
  accountId: AccountId
  personName: string
  origin: ConversationOrigin
  chat: DirectChatState
  localBots: readonly Bot[]
  messages: readonly MessageView[]
  privateMode: { enabled: boolean; switchToPrivate: () => void }
  inputRef: React.RefObject<NativeChatComposerInput | null>
  chatKey: string
  drafts: Map<string, string>
  setHasDraftText: (has: boolean) => void
  botMentions: { mentionOpen: boolean; syncTrigger: (input: NativeChatComposerInput) => void }
}) {
  const t = useTranslate()
  const { conversation } = chat
  const [draft, setDraft] = useState<Draft>(() => {
    const text = drafts.get(chatKey) ?? ''
    return { text, caret: text.length }
  })
  useEffect(() => {
    const text = drafts.get(chatKey) ?? ''
    setDraft({ text, caret: text.length })
  }, [chatKey, drafts])

  // Only drafts that start with `/` matter here, so ordinary typing never re-renders the chat.
  const sync = useCallback((input: NativeChatComposerInput) => {
    const text = input.value
    const caret = input.selectionStart ?? text.length
    setDraft((previous) =>
      (previous.text.startsWith('/') || text.startsWith('/')) &&
      (previous.text !== text || previous.caret !== caret)
        ? { text, caret }
        : previous
    )
  }, [])

  const { syncTrigger } = botMentions
  const write = useCallback(
    (text: string, caret: number) => {
      const input = inputRef.current
      if (!input) {
        return
      }
      writeNativeChatComposerText(input, text, caret)
      if (text) {
        drafts.set(chatKey, text)
      } else {
        drafts.delete(chatKey)
      }
      setHasDraftText(text.trim().length > 0)
      setDraft({ text, caret })
      syncTrigger(input)
      input.focus()
    },
    [chatKey, drafts, inputRef, setHasDraftText, syncTrigger]
  )

  const accountHostedBots = chat.previewEnrollment?.inspection?.accountHostedBots
  const roster = useMemo(() => {
    const mentionable = resolveLocalDirectMentionOwnBots({
      bots: localBots,
      conversation,
      accountId,
      registeredIds: chat.registeredLocalBotIds,
      accountHostedBots,
      off: chat.botDirectoryOff
    })
    const members = mentionableDirectBotMembers(conversation, accountId)
    const own = members.flatMap((member) => {
      const bot = localBots.find((entry) => entry.id === member.botId)
      return member.ownerAccountId === accountId && bot
        ? [{ botId: bot.id, name: member.displayName, hostId: bot.hostId }]
        : []
    })
    const peers = members
      .filter((member) => member.ownerAccountId !== accountId)
      .map((member) => ({ botId: member.botId, name: member.displayName, ownerName: personName }))
    return {
      members,
      pairs: peopleSlashDiscussPairs(own, peers),
      bots: {
        mentionableBots: new Set([
          ...mentionable.map((bot) => bot.id),
          ...members.map((member) => member.botId)
        ]).size,
        ownBotsHere: own.length,
        peerBotsHere: peers.length,
        localBots: localBots.filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.paused)
          .length
      }
    }
  }, [
    accountHostedBots,
    accountId,
    chat.botDirectoryOff,
    chat.registeredLocalBotIds,
    conversation,
    localBots,
    personName
  ])

  const delegateTargets = useCallback((): DelegateTargetOption[] => {
    const targets: DelegateTargetOption[] = roster.members.map((member) => ({
      kind: 'bot',
      botId: BotIdSchema.parse(member.botId),
      ownerAccountId: member.ownerAccountId,
      ownerName: member.ownerAccountId === accountId ? '' : personName,
      name: member.displayName,
      canPassToOwner: member.ownerAccountId !== accountId
    }))
    if (conversation) {
      targets.push({ kind: 'person', accountId: conversation.peerAccountId, name: personName })
    }
    return targets
  }, [accountId, conversation, personName, roster.members])

  const summaryMessages = useCallback(
    () =>
      peopleSlashSummaryMessages(messages, {
        self: accountId,
        you: t('people.chat.slash.summaryYou', 'You'),
        person: () => personName,
        bot: (botId) =>
          conversation?.botMembers?.find((member) => member.botId === botId)?.displayName ?? null
      }),
    [accountId, conversation?.botMembers, messages, personName, t]
  )

  const onAsk = useCallback((rest: string) => write(`@${rest}`, 1), [write])
  const { send } = chat
  const onPost = useCallback((text: string) => void send(text), [send])

  const slash = usePeopleSlashCommands({
    kind: 'direct',
    accountId,
    origin,
    bots: roster.bots,
    privateMode: privateMode.enabled,
    closed: conversation !== null && !conversation.peerActive,
    pairs: roster.pairs,
    delegateTargets,
    text: draft.text,
    caret: draft.caret,
    disabled: botMentions.mentionOpen,
    write,
    summaryMessages,
    onAsk,
    onPrivate: privateMode.switchToPrivate,
    onPost
  })
  return { ...slash, sync }
}
