// Hook managing 1:1 DM `@` Bot autocomplete (both own bots and peer-shared bots) and first-bring permission prompt.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  type BotId,
  type BotMentionableByView,
  type DirectConversationView,
  type MessageMentionView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { PreviewBotDirectoryInspection } from '../../../../shared/conversations/bot-host-wire'
import {
  applyMentionReplacement,
  extractMentionQuery,
  type MentionTrigger
} from '../bots/unified-group-mentions'
import {
  prependBotMention,
  reconcileTrackedMentionsOnEdit,
  recordTrackedMentionsOnPick,
  type TrackedMention
} from '../bots/tracked-mentions'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../native-chat/composer/editor/native-chat-composer-input'
import type { ComposerBotMention } from '../conversations/composer-bot-mention'
import { usePreviewBotEnrollment } from '../bots/PreviewBotPeopleAccess'
import {
  buildDirectMentionCandidates,
  handleBareMention,
  resolveDirectMentionsForSend,
  resolveLocalDirectMentionOwnBots,
  type DirectMentionCandidate
} from './direct-chat-bot-mention-resolve'

export type { DirectMentionCandidate }

export function useDirectChatBotMentions({
  chatKey,
  accountId,
  personName,
  conversation,
  registeredLocalBotIds,
  accountHostedBots,
  botDirectoryOff = false,
  peerUnavailable,
  inputRef,
  drafts,
  setHasDraftText
}: {
  chatKey: string
  accountId: AccountId
  personName: string
  conversation: DirectConversationView | null
  registeredLocalBotIds: readonly BotId[]
  accountHostedBots?: PreviewBotDirectoryInspection['accountHostedBots']
  botDirectoryOff?: boolean
  peerUnavailable: boolean
  inputRef: React.RefObject<NativeChatComposerInput | null>
  drafts: Map<string, string>
  setHasDraftText: (has: boolean) => void
}) {
  const listedBots = useBots()
  const previewEnrollment = usePreviewBotEnrollment()
  const ownBots = useMemo(
    () =>
      resolveLocalDirectMentionOwnBots({
        bots: listedBots,
        conversation,
        accountId,
        registeredIds: registeredLocalBotIds,
        accountHostedBots: accountHostedBots ?? previewEnrollment?.inspection?.accountHostedBots,
        off: botDirectoryOff
      }),
    [
      accountHostedBots,
      accountId,
      botDirectoryOff,
      conversation,
      listedBots,
      previewEnrollment,
      registeredLocalBotIds
    ]
  )
  const [mentionTrigger, setMentionTrigger] = useState<MentionTrigger | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [firstBringBot, setFirstBringBot] = useState<Bot | null>(null)
  const pendingInvitePermissionsRef = useRef<Map<string, BotMentionableByView>>(new Map())
  const trackedMentionsRef = useRef<TrackedMention<MessageMentionView>[]>([])
  const lastDraftRef = useRef<string>(drafts.get(chatKey) ?? '')

  useEffect(() => {
    trackedMentionsRef.current = []
    lastDraftRef.current = drafts.get(chatKey) ?? ''
    setMentionTrigger(null)
    setMentionIndex(0)
  }, [chatKey, drafts])

  const invitedBotIds = useMemo(() => {
    const ids = new Set<string>()
    for (const bm of conversation?.botMembers ?? []) {
      if (bm.membershipState === 'active') {
        ids.add(bm.botId)
      }
    }
    return ids
  }, [conversation?.botMembers])

  const matchingBots = useMemo<DirectMentionCandidate[]>(
    () =>
      !mentionTrigger || peerUnavailable
        ? []
        : buildDirectMentionCandidates({
            query: mentionTrigger.query,
            ownBots,
            invitedBotIds,
            accountHostedBots,
            conversation,
            accountId,
            personName
          }),
    [
      accountHostedBots,
      accountId,
      conversation,
      invitedBotIds,
      mentionTrigger,
      ownBots,
      peerUnavailable,
      personName
    ]
  )

  const trackText = useCallback((text: string, caret: number) => {
    trackedMentionsRef.current = reconcileTrackedMentionsOnEdit(
      lastDraftRef.current,
      text,
      trackedMentionsRef.current
    )
    lastDraftRef.current = text
    setMentionTrigger(extractMentionQuery(text, caret, trackedMentionsRef.current))
    setMentionIndex(0)
  }, [])
  const syncTrigger = useCallback(
    (input: NativeChatComposerInput) =>
      trackText(input.value, input.selectionStart ?? input.value.length),
    [trackText]
  )
  const openTriggerForText = useCallback(
    (text: string) => trackText(text, text.length),
    [trackText]
  )

  const pickBot = useCallback(
    (candidate: DirectMentionCandidate) => {
      const input = inputRef.current
      if (!input || !mentionTrigger || peerUnavailable) {
        return
      }
      const prevText = input.value
      const next = applyMentionReplacement(prevText, mentionTrigger, candidate.name)
      writeNativeChatComposerText(input, next.text, next.caret)
      drafts.set(chatKey, next.text)
      setHasDraftText(next.text.trim().length > 0)
      setMentionTrigger(null)
      setMentionIndex(0)
      const botId = BotIdSchema.parse(candidate.botId)
      trackedMentionsRef.current = recordTrackedMentionsOnPick({
        prevText,
        nextText: next.text,
        triggerStart: mentionTrigger.start,
        insertedName: candidate.name,
        added: [{ kind: 'bot', botId, label: candidate.name }],
        existing: trackedMentionsRef.current
      })
      lastDraftRef.current = next.text
      if (candidate.isOwn && candidate.localBot && !invitedBotIds.has(candidate.botId)) {
        setFirstBringBot(candidate.localBot)
      }
      input.focus()
    },
    [chatKey, drafts, inputRef, invitedBotIds, mentionTrigger, peerUnavailable, setHasDraftText]
  )

  /** Starts the draft with this bot's mention, before anything already written. */
  const mentionBot = useCallback<ComposerBotMention>(
    (bot) => {
      const input = inputRef.current
      if (!input) {
        return
      }
      const { text, tracked } = prependBotMention(bot, input.value, trackedMentionsRef.current)
      writeNativeChatComposerText(input, text, text.length)
      drafts.set(chatKey, text)
      setHasDraftText(true)
      setMentionTrigger(null)
      trackedMentionsRef.current = tracked
      lastDraftRef.current = text
      input.focus()
    },
    [chatKey, drafts, inputRef, setHasDraftText]
  )

  const handlePermissionChoice = useCallback(
    (mentionableBy: BotMentionableByView) => {
      if (!firstBringBot) {
        return
      }
      // Defer the actual bot invite until the user sends their @Bot message so the server emits
      // `user message (seq N)` -> `invited notice (seq N+1)` -> `Bot working / reply (seq N+2)`.
      pendingInvitePermissionsRef.current.set(firstBringBot.id, mentionableBy)
      setFirstBringBot(null)
    },
    [firstBringBot]
  )

  const consumeMentionsForSend = useCallback(
    (trimmed: string): { mentions?: MessageMentionView[]; metadata?: Record<string, unknown> } => {
      const rawDraft = inputRef.current?.value ?? lastDraftRef.current
      const reconciledTracked = reconcileTrackedMentionsOnEdit(
        lastDraftRef.current,
        rawDraft,
        trackedMentionsRef.current
      )
      const mentions = resolveDirectMentionsForSend({
        trimmed,
        pendingMentions: reconciledTracked.map((entry) => entry.mention),
        trackedMentions: reconciledTracked,
        rawDraft,
        conversation,
        ownBots,
        accountId
      })
      let autoInvitePermissions: Record<string, BotMentionableByView> | undefined
      if (mentions && mentions.length > 0) {
        const ownBotIds = new Set(ownBots.map((b) => b.id))
        for (const m of mentions) {
          if (m.kind === 'bot' && ownBotIds.has(m.botId) && !invitedBotIds.has(m.botId)) {
            const chosen = pendingInvitePermissionsRef.current.get(m.botId) ?? 'owner'
            pendingInvitePermissionsRef.current.delete(m.botId)
            autoInvitePermissions = { ...autoInvitePermissions, [m.botId]: chosen }
            setFirstBringBot((cur) => (cur?.id === m.botId ? null : cur))
          }
        }
      }
      setMentionTrigger(null)
      trackedMentionsRef.current = []
      lastDraftRef.current = ''
      return {
        ...(mentions ? { mentions } : {}),
        ...(autoInvitePermissions
          ? { metadata: { auto_invite_permissions: autoInvitePermissions } }
          : {})
      }
    },
    [accountId, conversation, inputRef, invitedBotIds, ownBots]
  )

  const handleMentionKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
      if (event.nativeEvent.isComposing || !mentionTrigger) {
        return false
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionTrigger(null)
        return true
      }
      if (matchingBots.length === 0) {
        return handleBareMention(event, inputRef.current?.value ?? '')
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((i) => (i + 1) % matchingBots.length)
        return true
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex((i) => (i - 1 + matchingBots.length) % matchingBots.length)
        return true
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
        const chosen = matchingBots[Math.min(mentionIndex, matchingBots.length - 1)]
        if (chosen) {
          event.preventDefault()
          pickBot(chosen)
          return true
        }
      }
      return false
    },
    [inputRef, matchingBots, mentionIndex, mentionTrigger, pickBot]
  )

  return {
    mentionOpen: Boolean(mentionTrigger) && !peerUnavailable,
    mentionTrigger,
    mentionIndex,
    setMentionIndex,
    matchingBots,
    invitedBotIds,
    firstBringBot,
    dismissFirstBring: () => setFirstBringBot(null),
    syncTrigger,
    openTriggerForText,
    pickBot,
    /** Null where nothing can be written. */
    mentionBot: peerUnavailable ? null : mentionBot,
    handlePermissionChoice,
    consumeMentionsForSend,
    handleMentionKeyDown
  }
}
