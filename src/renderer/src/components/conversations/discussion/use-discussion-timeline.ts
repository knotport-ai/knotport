// One discussion's whole record, read again whenever the discussion, its comments or the viewer's own
// sign-off tier changes, here or on another device. The last record stays up while a new one is read.
import { useCallback, useEffect, useState } from 'react'
import type { DelegationCommentView } from '../../../../../shared/conversations/delegation-comment'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionSteeringView } from '../../../../../shared/conversations/discussion'
import type { DiscussionTimelineView } from '../../../../../shared/conversations/discussion-timeline'
import { getChatClientStore } from '../../people/chat-client-store'
import { useChatStoreSelection } from '../../people/use-chat-store-selection'

/** What people wrote about it: under the item, and in the chat to steer the bots. */
export type DiscussionRemarks = {
  comments: readonly DelegationCommentView[]
  steering: readonly DiscussionSteeringView[]
}

export type DiscussionTimelineState = {
  timeline: DiscussionTimelineView | null
  remarks: DiscussionRemarks
  failed: boolean
  refresh: () => void
}

const NO_REMARKS: DiscussionRemarks = { comments: [], steering: [] }

export function useDiscussionTimeline(delegation: DelegationView): DiscussionTimelineState {
  const { id, version, updatedAt, discussion } = delegation
  const { signoffRevision } = useChatStoreSelection((snapshot) => ({
    signoffRevision: snapshot.status === 'ready' ? (snapshot.signoffPolicyRevision ?? 0) : 0
  }))
  const [read, setRead] = useState<{
    id: string
    timeline: DiscussionTimelineView
    remarks: DiscussionRemarks
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const discussionVersion = discussion?.version

  useEffect(() => {
    const { api } = getChatClientStore()
    if (!api) {
      return
    }
    let stopped = false
    void Promise.all([
      api.discussionTimeline({ delegationId: id }).catch(() => null),
      api.getDelegation({ delegationId: id }).catch(() => null)
    ]).then(([result, request]) => {
      if (stopped) {
        return
      }
      setFailed(!result?.ok)
      if (result?.ok) {
        setRead((last) => ({
          id,
          timeline: result.value,
          remarks: request?.ok
            ? { comments: request.value.comments, steering: request.value.steering }
            : last?.id === id
              ? last.remarks
              : NO_REMARKS
        }))
      }
    })
    return () => {
      stopped = true
    }
  }, [id, version, updatedAt, discussionVersion, signoffRevision, attempt])

  return {
    timeline: read?.id === id ? read.timeline : null,
    remarks: read?.id === id ? read.remarks : NO_REMARKS,
    failed,
    refresh: useCallback(() => setAttempt((count) => count + 1), [])
  }
}
