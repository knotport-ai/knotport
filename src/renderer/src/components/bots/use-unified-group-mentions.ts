// Hook managing tracked-range `@` mention state for UnifiedGroupChat.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  GroupConversationView,
  MessageMentionView
} from '../../../../shared/conversations/chat-view'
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
  const trackedMentionsRef = useRef<TrackedMention<MessageMentionView>[]>([])
  const lastDraftRef = useRef<string>(initialDraft)
  const [mentionIndex, setMentionIndex] = useState(0)

  useEffect(() => {
    trackedMentionsRef.current = []
    lastDraftRef.current = initialDraft
    setMentionIndex(0)
  }, [group.id, initialDraft])

  const mentionTrigger: MentionTrigger | null = isClosed ? null : extractMentionQuery(draft, caret)
  const mentionCandidates = useMemo(
    () =>
      mentionTrigger
        ? buildUnifiedGroupMentionCandidates(group, accountId, mentionTrigger.query)
        : [],
    [group, accountId, mentionTrigger]
  )
  const activeMentionIndex =
    mentionCandidates.length > 0 ? Math.min(mentionIndex, mentionCandidates.length - 1) : 0

  const handleDraftChange = useCallback(
    (nextValue: string, nextCaret: number) => {
      trackedMentionsRef.current = reconcileTrackedMentionsOnEdit(
        lastDraftRef.current,
        nextValue,
        trackedMentionsRef.current
      )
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
      const prevText = draft
      const next = applyMentionReplacement(prevText, mentionTrigger, candidate.name)
      setDraft(next.text)
      setCaret(next.caret)
      setMentionIndex(0)
      const added = mentionsForGroupCandidate(candidate, group, accountId)
      trackedMentionsRef.current = recordTrackedMentionsOnPick({
        prevText,
        nextText: next.text,
        triggerStart: mentionTrigger.start,
        insertedName: candidate.name,
        added,
        existing: trackedMentionsRef.current
      })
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
      const reconciled = reconcileTrackedMentionsOnEdit(
        lastDraftRef.current,
        draft,
        trackedMentionsRef.current
      )
      const mentions = resolveGroupMentionsForSend({
        trimmed,
        pendingMentions: reconciled.map((entry) => entry.mention),
        trackedMentions: reconciled,
        rawDraft: draft,
        group,
        selfAccountId: accountId
      })
      trackedMentionsRef.current = []
      lastDraftRef.current = ''
      return mentions
    },
    [accountId, draft, group]
  )

  return {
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
