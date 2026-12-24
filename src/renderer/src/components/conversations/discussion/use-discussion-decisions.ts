// Everything an owner decides about a discussion from its timeline. A refusal because someone moved first
// reads the record again instead of raising an error.
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import type { ChatError, ChatResult } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionFinalDraftView } from '../../../../../shared/conversations/discussion-records'
import { chatErrorSentence, getChatClientStore } from '../../people/chat-client-store'

/** Null when the record alone, read again, says what happened. */
export function discussionRefusal(error: ChatError, t: Translate): string | null {
  const code = error.kind === 'refused' ? error.discussionCode : undefined
  switch (code) {
    case undefined:
      return chatErrorSentence(error)
    case 'DISCUSSION_STATE_CONFLICT':
    case 'DISCUSSION_QUESTION_ANSWERED':
    case 'DISCUSSION_NOT_TAKEN_OVER':
    case 'SIGNOFF_POLICY_CONFLICT':
      return null
    case 'DISCUSSION_DRAFT_CHANGED':
      return t(
        'people.discussion.draftChanged',
        'The draft changed while you were reading. Check the new one before you approve.'
      )
    case 'DISCUSSION_OPEN_QUESTIONS':
      return t('people.discussion.answerFirst', 'Answer the open questions first.')
    case 'DISCUSSION_PEER_UNAVAILABLE':
      return t(
        'people.discussion.peerUnavailable',
        "The other Bot can't reply right now. Try again when it's online."
      )
    case 'DISCUSSION_TURN_NOT_ALLOWED':
      return t('people.discussion.notYourTurn', "It isn't your turn to write yet.")
    case 'DISCUSSION_TURN_LIMIT':
      return t('people.discussion.noMoreRounds', 'This discussion has no more rounds to add.')
    case 'SIGNOFF_TIER_REQUIRES_ISOLATED_HOST':
      return t(
        'people.discussion.signoff.needsUpdate',
        'Update Knotport on the computer that runs this Bot, then choose Full access.'
      )
    // No control offered here can cause these, so they need no words of their own.
    case 'DISCUSSION_ALREADY_OPEN':
    case 'DISCUSSION_LIMIT':
    case 'DISCUSSION_NESTING':
    case 'DISCUSSION_NOT_A_TRIGGER':
    case 'DISCUSSION_NOT_FOUND':
    case 'DISCUSSION_NOT_STARTED':
    case 'DISCUSSION_PEER_UNSUPPORTED':
    case 'DISCUSSION_PURPOSE':
    case 'DISCUSSION_QUESTION_NOT_FOUND':
    case 'DISCUSSION_REQUIRES_BOTS':
    case 'DISCUSSION_SAME_OWNER':
    case 'DISCUSSION_UNSUPPORTED_ENCRYPTION':
    case 'DISCUSSION_UNSUPPORTED_TRANSITION':
    case 'SIGNOFF_POLICY_BOT_NOT_OWNED':
    case 'SIGNOFF_POLICY_INVALID':
      return t('people.discussion.failed', "Couldn't change the discussion. Try again.")
  }
}

export type DiscussionControl =
  | 'pause'
  | 'continue'
  | 'extend'
  | 'take_over'
  | 'hand_back'
  | 'decline'
  | 'stop'

export type DiscussionDecisions = {
  busy: boolean
  approve: (draft: DiscussionFinalDraftView) => Promise<boolean>
  requestChanges: (note: string) => Promise<boolean>
  control: (action: DiscussionControl) => Promise<boolean>
  answer: (questionId: string, answer: string) => Promise<boolean>
  writeTurn: (text: string) => Promise<boolean>
}

export function useDiscussionDecisions(
  delegation: DelegationView,
  refresh: () => void
): DiscussionDecisions {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const run = useCallback(
    async (call: (api: ChatApi) => Promise<ChatResult<unknown>>): Promise<boolean> => {
      const { api } = getChatClientStore()
      if (!api) {
        return false
      }
      setBusy(true)
      try {
        const result = await call(api)
        if (!result.ok) {
          const message = discussionRefusal(result.error, t)
          if (message) {
            toast(message)
          }
        }
        refresh()
        return result.ok
      } catch {
        toast(t('people.discussion.failed', "Couldn't change the discussion. Try again."))
        return false
      } finally {
        setBusy(false)
      }
    },
    [refresh, t]
  )
  const { id: delegationId, conversationId, discussion } = delegation
  const target = {
    delegationId,
    ...(discussion ? { expectedVersion: discussion.version } : {})
  }
  return {
    busy,
    // The words on screen are the ones signed: a newer draft is refused and shown instead.
    approve: ({ sha256, version }) =>
      run((api) =>
        api.approveDiscussion({ ...target, finalDraftSha256: sha256, finalDraftVersion: version })
      ),
    requestChanges: (note) =>
      run((api) =>
        api.decideDiscussion({
          ...target,
          action: 'request-changes',
          ...(note.trim() ? { note: note.trim() } : {})
        })
      ),
    control: (action) =>
      run((api) => {
        switch (action) {
          case 'pause':
            return api.pauseDiscussion(target)
          case 'continue':
            return api.continueDiscussion(target)
          case 'extend':
            return api.extendDiscussion(target)
          case 'take_over':
            return api.takeOverDiscussion(target)
          case 'hand_back':
            return api.handBackDiscussion(target)
          case 'decline':
          case 'stop':
            return api.decideDiscussion({ ...target, action })
        }
      }),
    answer: (questionId, answer) =>
      run((api) => api.answerDiscussionQuestion({ delegationId, questionId, answer })),
    writeTurn: async (text) =>
      discussion
        ? run((api) =>
            api.writeDiscussionTurn({
              delegationId,
              conversationId,
              threadId: discussion.threadId,
              text
            })
          )
        : false
  }
}
