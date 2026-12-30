import { useCallback, useState } from 'react'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type {
  CollaborationDocumentAnchor,
  CollaborationDocumentComment
} from '../../../../../shared/conversations/collaboration-document-wire'
import type { DocumentReviewContext } from './document-review'
import { useDocumentReviewRefresh } from './use-document-review-refresh'

export type DocumentCommentsState = {
  items: readonly CollaborationDocumentComment[]
  loaded: boolean
  failed: boolean
  postFailed: boolean
  hasMore: boolean
  loadMore: () => Promise<void>
  retry: () => Promise<void>
  clearPostError: () => void
  post: (body: string, anchor: CollaborationDocumentAnchor | undefined) => Promise<boolean>
}

function mergeComments(
  first: readonly CollaborationDocumentComment[],
  rest: readonly CollaborationDocumentComment[]
): CollaborationDocumentComment[] {
  return [...new Map([...first, ...rest].map((item) => [item.commentId, item])).values()]
}

/** Read for the whole time the doc is open, so commented text is marked before anyone looks. */
export function useDocumentComments({
  api,
  account,
  target
}: DocumentReviewContext): DocumentCommentsState {
  const [items, setItems] = useState<CollaborationDocumentComment[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [postFailed, setPostFailed] = useState(false)

  const refresh = useCallback(
    async (current: () => boolean): Promise<void> => {
      try {
        const result = await api.comments(target, account)
        if (!current()) {
          return
        }
        setLoaded(true)
        setFailed(!result.ok)
        if (result.ok) {
          const page = result.value
          setItems((known) => mergeComments(page.items, known))
          setNext((cursor) => cursor ?? page.nextCursor)
        }
      } catch (err) {
        console.error('[document-comments] list failed', err)
        if (!current()) {
          return
        }
        setLoaded(true)
        setFailed(true)
      }
    },
    [account, api, target]
  )
  useDocumentReviewRefresh(api, account, refresh)

  const loadMore = useCallback(async (): Promise<void> => {
    if (!next) {
      return
    }
    try {
      const result = await api.comments({ ...target, cursor: next }, account)
      if (result.ok) {
        setItems((known) => mergeComments(known, result.value.items))
        setNext(result.value.nextCursor)
      }
    } catch (err) {
      console.error('[document-comments] loadMore failed', err)
    }
  }, [account, api, next, target])

  const post = useCallback(
    async (body: string, anchor: CollaborationDocumentAnchor | undefined): Promise<boolean> => {
      setPostFailed(false)
      try {
        const result = await api.addComment(
          {
            ...target,
            body,
            operationId: createNonSecureContextUuid(),
            ...(anchor ? { anchor } : {})
          },
          account
        )
        setPostFailed(!result.ok)
        if (result.ok) {
          setItems((known) => mergeComments([result.value], known))
        }
        return result.ok
      } catch (err) {
        console.error('[document-comments] addComment failed', err)
        setPostFailed(true)
        return false
      }
    },
    [account, api, target]
  )

  const clearPostError = useCallback(() => {
    setPostFailed(false)
  }, [])

  const retry = useCallback(async (): Promise<void> => {
    setLoaded(false)
    setFailed(false)
    await refresh(() => true)
  }, [refresh])

  return {
    items,
    loaded,
    failed,
    postFailed,
    hasMore: next !== null,
    loadMore,
    retry,
    clearPostError,
    post
  }
}
