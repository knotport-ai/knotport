// Hook managing tracked-range `@` mention state for UnifiedGroupChat.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  GroupConversationView,
  MessageMentionView
} from '../../../../shared/conversations/chat-view'
import type { Bot } from '../../../../shared/bot-types'
import { localFirstDirectChatBots } from '../people/direct-chat-bot-mention-resolve'
import { useChatStoreSelection } from '../people/use-chat-store-selection'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  reconcileTrackedMentionsOnEdit,
  recordTrackedMentionsOnPick,
  type TrackedMention
} from './tracked-mentions'
import {
  applyMentionReplacement,
  buildUnifiedGroupMentionCandidates,
  extractMentionQuery,
  mentionsForGroupCandidate,
  resolveGroupMentionsForSend,
  type MentionTrigger,
  type UnifiedGroupMentionCandidate
} from './unified-group-mentions'

export function useUnifiedGroupMentions(args: {
  localBots: readonly Bot[]
  group: GroupConversationView
  accountId: AccountId
  draft: string
  setDraft: (draft: string) => void
  caret: number
  setCaret: React.Dispatch<React.SetStateAction<number>>
  isClosed: boolean
  initialDraft: string
  inputRef: React.RefObject<HTMLTextAreaElement | null>
}) {
  const { group, accountId, draft, setDraft, caret, setCaret, isClosed, initialDraft, inputRef } =
    args
  const [tracked, setTracked] = useState<TrackedMention<MessageMentionView>[]>([])
  const lastDraftRef = useRef<string>(initialDraft)
  const [mentionIndex, setMentionIndex] = useState(0)

  useEffect(() => {
    setTracked([])
    lastDraftRef.current = initialDraft
    setMentionIndex(0)
  }, [group.id, initialDraft])

  const mentionTrigger: MentionTrigger | null = isClosed
    ? null
    : extractMentionQuery(draft, caret, tracked)
  const { directory } = useChatStoreSelection((snapshot) => ({
    directory:
      mentionTrigger && snapshot.status === 'ready' && snapshot.accountId === accountId
        ? snapshot.botDirectory
        : undefined
  }))
  const peerOwnedBotIds = useMemo(() => {
    const ids = new Set<string>()
    for (const bot of group.botMembers) {
      if (bot.membershipState === 'active' && bot.ownerAccountId !== accountId) {
        ids.add(bot.botId)
      }
    }
    return ids
  }, [accountId, group.botMembers])
  const available = useMemo(
    () =>
      localFirstDirectChatBots(args.localBots, {
        registeredIds: directory?.registeredLocalIds ?? [],
        accountHostedBots: directory?.previewEnrollment?.inspection?.accountHostedBots,
        previewEnrollment: Boolean(directory?.previewEnrollment),
        off: directory?.off,
        peerOwnedBotIds
      }),
    [args.localBots, directory, peerOwnedBotIds]
  )
  const inviteEligibleIds = useMemo(
    () =>
      group.syncState === 'synced' && directory && !directory.off
        ? new Set<string>(directory.registeredLocalIds)
        : undefined,
    [directory, group.syncState]
  )
  const [invitation, setInvitation] = useState<Extract<
    UnifiedGroupMentionCandidate,
    { kind: 'bot' }
  > | null>(null)
  const mentionCandidates = useMemo(
    () =>
      mentionTrigger
        ? buildUnifiedGroupMentionCandidates(
            group,
            accountId,
            mentionTrigger.query,
            available,
            inviteEligibleIds
          )
        : [],
    [group, accountId, mentionTrigger, available, inviteEligibleIds]
  )
  const activeMentionIndex =
    mentionCandidates.length > 0 ? Math.min(mentionIndex, mentionCandidates.length - 1) : 0

  const handleDraftChange = useCallback(
    (nextValue: string, nextCaret: number) => {
      const previous = lastDraftRef.current
      setTracked((current) => reconcileTrackedMentionsOnEdit(previous, nextValue, current))
      lastDraftRef.current = nextValue
      setDraft(nextValue)
      setCaret(nextCaret)
      setMentionIndex(0)
    },
    [setCaret, setDraft]
  )

  const pickMention = useCallback(
    (candidate: UnifiedGroupMentionCandidate) => {
      if (!mentionTrigger || candidate.disabled) {
        return
      }
      if (candidate.kind === 'bot' && candidate.needsInvite) {
        setInvitation(candidate)
        return
      }
      const prevText = draft
      const next = applyMentionReplacement(prevText, mentionTrigger, candidate.name)
      setDraft(next.text)
      setCaret(next.caret)
      setMentionIndex(0)
      const added = mentionsForGroupCandidate(candidate, group, accountId)
      setTracked((current) =>
        recordTrackedMentionsOnPick({
          prevText,
          nextText: next.text,
          triggerStart: mentionTrigger.start,
          insertedName: candidate.name,
          added,
          existing: current
        })
      )
      lastDraftRef.current = next.text
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(next.caret, next.caret)
        }
      })
    },
    [accountId, draft, group, inputRef, mentionTrigger, setCaret, setDraft]
  )

  const insertAtMention = useCallback(() => {
    if (isClosed) {
      return
    }
    const next = draft && !draft.endsWith(' ') ? `${draft} @` : `${draft}@`
    handleDraftChange(next, next.length)
    inputRef.current?.focus()
  }, [draft, handleDraftChange, inputRef, isClosed])

  const consumeMentionsForSend = useCallback(
    (trimmed: string): MessageMentionView[] | undefined => {
      const reconciled = reconcileTrackedMentionsOnEdit(lastDraftRef.current, draft, tracked)
      const mentions = resolveGroupMentionsForSend({
        trimmed,
        pendingMentions: reconciled.map((entry) => entry.mention),
        trackedMentions: reconciled,
        rawDraft: draft,
        group,
        selfAccountId: accountId,
        ownLocalBots: available
      })
      setTracked([])
      lastDraftRef.current = ''
      return mentions
    },
    [accountId, available, draft, group, tracked]
  )

  return {
    invitation,
    setInvitation,
    directory,
    mentionTrigger,
    mentionCandidates,
    activeMentionIndex,
    setMentionIndex,
    handleDraftChange,
    pickMention,
    insertAtMention,
    consumeMentionsForSend
  }
}
