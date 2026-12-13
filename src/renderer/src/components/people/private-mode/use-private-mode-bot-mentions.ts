// Hook managing `@` Bot autocomplete, peer-allowed bots, and encrypted first-bring permissions in Private Mode.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { botFaceSeed } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  BotMentionableByView,
  DirectConversationView
} from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import {
  applyMentionReplacement,
  extractMentionQuery,
  type MentionTrigger
} from '../../bots/unified-group-mentions'
import {
  reconcileTrackedMentionsOnEdit,
  recordTrackedMentionsOnPick,
  type TrackedMention
} from '../../bots/tracked-mentions'
import type { MentionLabelHint } from '../message-mention-segments'
import type { ContactView } from '../people-view-model'
import type { DirectMentionCandidate } from '../use-direct-chat-bot-mentions'
import {
  buildPeerAllowedPrivateBots,
  buildPrivateMentionCandidates,
  buildPrivateMentionHints,
  resolvePrivateMentionsForSend
} from './private-mode-bot-mention-helpers'
import { PrivateModeRpcError, type PrivateModeClient } from './private-mode-rpc'
import type {
  PrivateBotPermissionRecord,
  PrivateMessageMention,
  PrivatePeerStatus
} from './private-mode-types'

export function usePrivateModeBotMentions({
  person,
  accountId,
  conversation,
  peerEndpointId,
  status,
  client,
  ownBots,
  privateBots,
  setPrivateBots,
  draft,
  setDraft,
  textareaRef,
  keyChanged,
  onStatusChange,
  onError
}: {
  person: Pick<ContactView, 'id' | 'name'>
  accountId?: AccountId
  conversation: DirectConversationView | null
  peerEndpointId: string
  status: PrivatePeerStatus
  client: PrivateModeClient
  ownBots: readonly Bot[]
  privateBots: readonly PrivateBotPermissionRecord[]
  setPrivateBots: React.Dispatch<React.SetStateAction<PrivateBotPermissionRecord[]>>
  draft: string
  setDraft: React.Dispatch<React.SetStateAction<string>>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  keyChanged: boolean
  onStatusChange?: (next: PrivatePeerStatus) => void
  onError: (message: string) => void
}) {
  const [mentionTrigger, setMentionTrigger] = useState<MentionTrigger | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [firstBringBot, setFirstBringBot] = useState<Bot | null>(null)
  const [bringingBot, setBringingBot] = useState(false)
  const [confirmedBotIds, setConfirmedBotIds] = useState<ReadonlySet<string>>(() => new Set())
  const trackedMentionsRef = useRef<TrackedMention<PrivateMessageMention>[]>([])
  const lastDraftRef = useRef<string>(draft)

  useEffect(() => {
    trackedMentionsRef.current = []
    lastDraftRef.current = ''
    setMentionTrigger(null)
    setMentionIndex(0)
  }, [peerEndpointId])

  const configuredBotIds = useMemo(() => {
    const ids = new Set<string>(confirmedBotIds)
    for (const bot of privateBots) {
      ids.add(bot.botId)
    }
    for (const bm of conversation?.botMembers ?? []) {
      if (bm.membershipState === 'active') {
        ids.add(bm.botId)
      }
    }
    return ids
  }, [confirmedBotIds, conversation?.botMembers, privateBots])

  const peerAllowedBots = useMemo(
    () =>
      buildPeerAllowedPrivateBots({
        accountId,
        personId: person.id,
        peerEndpointId,
        conversation,
        privateBots
      }),
    [accountId, conversation, peerEndpointId, person.id, privateBots]
  )

  const matchingBots = useMemo<DirectMentionCandidate[]>(
    () =>
      !mentionTrigger || keyChanged
        ? []
        : buildPrivateMentionCandidates({
            query: mentionTrigger.query,
            ownBots,
            peerAllowedBots,
            configuredBotIds,
            personName: person.name
          }),
    [configuredBotIds, keyChanged, mentionTrigger, ownBots, peerAllowedBots, person.name]
  )

  const mentionHints = useMemo<MentionLabelHint[]>(
    () => buildPrivateMentionHints({ personName: person.name, peerAllowedBots, ownBots }),
    [ownBots, peerAllowedBots, person.name]
  )

  const saveOwnBotPermission = useCallback(
    async (bot: Bot, mentionableBy: BotMentionableByView): Promise<void> => {
      setConfirmedBotIds((prev) => new Set(prev).add(bot.id))
      if (!client.setPrivateBotPermission) {
        return
      }
      const res = await client.setPrivateBotPermission({
        peerEndpointId,
        botId: bot.id,
        botName: bot.name,
        mentionableBy,
        avatar: { source: 'generated', seed: botFaceSeed(bot) }
      })
      setPrivateBots((prev) => [...prev.filter((b) => b.botId !== res.bot.botId), res.bot])
    },
    [client, peerEndpointId, setPrivateBots]
  )

  const handlePermissionChoice = useCallback(
    (choice: BotMentionableByView) => {
      if (!firstBringBot || bringingBot) {
        return
      }
      const chosenBot = firstBringBot
      setBringingBot(true)
      void saveOwnBotPermission(chosenBot, choice)
        .then(() => setFirstBringBot(null))
        .catch((err: unknown) => {
          if (err instanceof PrivateModeRpcError && err.code === 'KEY_CHANGED') {
            onStatusChange?.({ ...status, trustState: 'KEY_CHANGED' })
          } else {
            onError(err instanceof Error ? err.message : String(err))
          }
        })
        .finally(() => setBringingBot(false))
    },
    [bringingBot, firstBringBot, onError, onStatusChange, saveOwnBotPermission, status]
  )

  const syncTrigger = useCallback((value: string, caret: number) => {
    trackedMentionsRef.current = reconcileTrackedMentionsOnEdit(
      lastDraftRef.current,
      value,
      trackedMentionsRef.current
    )
    lastDraftRef.current = value
    setMentionTrigger(extractMentionQuery(value, caret))
    setMentionIndex(0)
  }, [])

  const focusAtCaret = useCallback(
    (caret: number) => {
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(caret, caret)
        }
      })
    },
    [textareaRef]
  )

  const pickBot = useCallback(
    (candidate: DirectMentionCandidate) => {
      if (!mentionTrigger || keyChanged) {
        return
      }
      const prevText = draft
      const next = applyMentionReplacement(prevText, mentionTrigger, candidate.name)
      setDraft(next.text)
      setMentionTrigger(null)
      setMentionIndex(0)
      trackedMentionsRef.current = recordTrackedMentionsOnPick({
        prevText,
        nextText: next.text,
        triggerStart: mentionTrigger.start,
        insertedName: candidate.name,
        added: [{ kind: 'bot', botId: candidate.botId, label: candidate.name }],
        existing: trackedMentionsRef.current
      })
      lastDraftRef.current = next.text
      if (candidate.isOwn && candidate.localBot && !configuredBotIds.has(candidate.botId)) {
        setFirstBringBot(candidate.localBot)
      }
      focusAtCaret(next.caret)
    },
    [configuredBotIds, draft, focusAtCaret, keyChanged, mentionTrigger, setDraft]
  )

  const insertAtMention = useCallback(() => {
    if (keyChanged) {
      return
    }
    const next = draft && !draft.endsWith(' ') ? `${draft} @` : `${draft}@`
    syncTrigger(next, next.length)
    setDraft(next)
    focusAtCaret(next.length)
  }, [draft, focusAtCaret, keyChanged, setDraft, syncTrigger])

  const handleMentionKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!mentionTrigger || matchingBots.length === 0) {
        return false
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
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionTrigger(null)
        return true
      }
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        !event.nativeEvent.isComposing
      ) {
        const chosen = matchingBots[Math.min(mentionIndex, matchingBots.length - 1)]
        if (chosen) {
          event.preventDefault()
          pickBot(chosen)
          return true
        }
      }
      return false
    },
    [matchingBots, mentionIndex, mentionTrigger, pickBot]
  )

  const consumeAndEnsureMentionsForSend = useCallback(
    async (trimmed: string): Promise<PrivateMessageMention[] | undefined> => {
      const rawDraft = textareaRef.current?.value ?? draft
      const reconciledTracked = reconcileTrackedMentionsOnEdit(
        lastDraftRef.current,
        rawDraft,
        trackedMentionsRef.current
      )
      const mentions = resolvePrivateMentionsForSend({
        trimmed,
        pendingMentions: reconciledTracked.map((entry) => entry.mention),
        trackedMentions: reconciledTracked,
        rawDraft,
        ownBots,
        peerAllowedBots
      })
      setMentionTrigger(null)
      trackedMentionsRef.current = []
      lastDraftRef.current = ''
      if (mentions?.length) {
        for (const m of mentions) {
          if (m.kind === 'bot' && m.botId && !configuredBotIds.has(m.botId)) {
            const ownBot = ownBots.find((b) => b.id === m.botId)
            if (ownBot) {
              await saveOwnBotPermission(ownBot, 'owner')
              setFirstBringBot((cur) => (cur?.id === ownBot.id ? null : cur))
            }
          }
        }
      }
      return mentions
    },
    [configuredBotIds, draft, ownBots, peerAllowedBots, saveOwnBotPermission, textareaRef]
  )

  return {
    mentionTrigger,
    mentionIndex,
    setMentionIndex,
    matchingBots,
    mentionHints,
    firstBringBot,
    bringingBot,
    dismissFirstBring: () => setFirstBringBot(null),
    syncTrigger,
    pickBot,
    insertAtMention,
    handlePermissionChoice,
    handleMentionKeyDown,
    consumeAndEnsureMentionsForSend
  }
}
