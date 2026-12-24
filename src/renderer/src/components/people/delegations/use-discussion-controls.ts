// Pause, continue, approve and end for one discussion, and who last did so.
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import type { ChatResult } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import { AccountIdSchema, type AccountId } from '../../../../../shared/conversations/people'
import { chatErrorSentence, getChatClientStore } from '../chat-client-store'

export type DiscussionActions = {
  onPause: () => void
  onContinue: () => void
  onApprove: () => void
  onEnd: () => void
  /** Starts a message to the viewer's own bot; absent where nothing can be written. */
  onRequestChanges?: () => void
}

export function useDiscussionControls(
  delegation: DelegationView,
  viewerName: string
): { busy: boolean; actions: DiscussionActions } {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const { id: delegationId, discussion } = delegation
  const expectedVersion = discussion?.version
  const draft = discussion?.finalDraft
  // Nothing new came of continuing a discussion paused at its budget but more turns.
  const addsTurns = discussion?.pauseReason === 'budget'

  const run = useCallback(
    async (call: (api: ChatApi) => Promise<ChatResult<DelegationView>>): Promise<void> => {
      const { api } = getChatClientStore()
      if (!api) {
        return
      }
      setBusy(true)
      try {
        const result = await call(api)
        // Someone else moved first: the service has already read the discussion again.
        const conflict =
          !result.ok &&
          result.error.kind === 'refused' &&
          (result.error.discussionCode === 'DISCUSSION_STATE_CONFLICT' ||
            result.error.discussionCode === 'DISCUSSION_DRAFT_CHANGED')
        if (!result.ok && !conflict) {
          const code = result.error.kind === 'refused' ? result.error.discussionCode : undefined
          toast.error(
            code === 'DISCUSSION_PEER_UNAVAILABLE'
              ? t(
                  'people.discussion.peerUnavailable',
                  "The other Bot can't reply right now. Try again when it's online."
                )
              : code
                ? t('people.discussion.failed', "Couldn't change the discussion. Try again.")
                : chatErrorSentence(result.error)
          )
        }
      } catch {
        toast.error(t('people.discussion.failed', "Couldn't change the discussion. Try again."))
      } finally {
        setBusy(false)
      }
    },
    [t]
  )
  const target = { delegationId, ...(expectedVersion ? { expectedVersion } : {}) }
  return {
    busy,
    actions: {
      onPause: () => void run((api) => api.pauseDiscussion(target)),
      onContinue: () =>
        void run((api) =>
          addsTurns ? api.extendDiscussion(target) : api.resumeDiscussion(target)
        ),
      onApprove: () =>
        void run((api) =>
          api.approveDiscussion({
            ...target,
            ...(draft ? { finalDraftSha256: draft.sha256, finalDraftVersion: draft.version } : {})
          })
        ),
      onEnd: () =>
        void run((api) =>
          api.closeDiscussion({
            ...target,
            outcome: 'stopped',
            // Shared data that every client reads, so it is not translated.
            resultText: `Ended by ${viewerName}.`
          })
        )
    }
  }
}

/** The person behind an owner's pause or an end, which the snapshot itself does not name. */
export function useDiscussionActor(delegation: DelegationView): AccountId | null {
  const { id: delegationId, discussion } = delegation
  const kind =
    discussion?.phase === 'paused' && discussion.pauseReason === 'owner'
      ? 'paused'
      : discussion?.phase === 'closed' && discussion.outcome === 'stopped'
        ? 'closed'
        : null
  const key = kind ? `${delegationId}:${discussion?.version}` : null
  const [found, setFound] = useState<{ key: string; accountId: AccountId | null } | null>(null)
  useEffect(() => {
    const { api } = getChatClientStore()
    if (!key || !api) {
      return
    }
    let stopped = false
    void api.listDiscussionEvents({ delegationId }).then(
      (result) => {
        if (stopped || !result.ok) {
          return
        }
        const last = result.value.findLast((event) => event.kind === kind)
        const account = AccountIdSchema.safeParse(last?.actorAccountId)
        setFound({ key, accountId: account.success ? account.data : null })
      },
      () => undefined
    )
    return () => {
      stopped = true
    }
  }, [delegationId, key, kind])
  return key !== null && found?.key === key ? found.accountId : null
}
