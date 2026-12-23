import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type {
  CollaborationDocumentAnchor,
  CollaborationDocumentPresence,
  CollaborationDocumentTarget
} from '../../../../../shared/conversations/collaboration-document-wire'

export function useDocumentPresence(
  api: CollaborationApi['documents'],
  target: CollaborationDocumentTarget,
  account: string,
  enabled: boolean,
  cursor: CollaborationDocumentAnchor | null
): CollaborationDocumentPresence[] | null {
  // One session for as long as the doc is open, so reconnecting never lists this person twice.
  const [sessionId] = useState(createNonSecureContextUuid)
  const latest = useRef(cursor)
  const [peers, setPeers] = useState<CollaborationDocumentPresence[] | null>(null)
  useEffect(() => {
    latest.current = cursor
  }, [cursor])

  useEffect(() => {
    if (!enabled) {
      return
    }
    let alive = true
    let working = false
    let lastPublished = 0
    let previous: CollaborationDocumentAnchor | null = null
    const publish = (active: boolean) =>
      api.publishPresence(
        {
          ...target,
          operationId: createNonSecureContextUuid(),
          sessionId,
          cursor: active ? latest.current : null,
          active
        },
        account
      )
    const poll = async (): Promise<void> => {
      if (working) {
        return
      }
      working = true
      try {
        const cursor = latest.current
        const now = Date.now()
        const changed = previous?.start !== cursor?.start || previous?.end !== cursor?.end
        const result =
          changed || now - lastPublished >= 12_000
            ? await publish(true)
            : await api.listPresence(target, account)
        if (result.ok) {
          if (changed || now - lastPublished >= 12_000) {
            previous = cursor
            lastPublished = now
          }
          if (alive) {
            setPeers(result.value.items.filter((peer) => peer.sessionId !== sessionId))
          }
        } else if (alive) {
          setPeers(null)
        }
      } catch {
        if (alive) {
          setPeers(null)
        }
      }
      working = false
      if (!alive) {
        void publish(false).catch(() => undefined)
      }
    }
    const stop = installWindowVisibilityInterval({ run: () => void poll(), intervalMs: 1_200 })
    return () => {
      alive = false
      stop()
      if (!working) {
        void publish(false).catch(() => undefined)
      }
    }
  }, [api, account, enabled, sessionId, target])

  return enabled ? peers : null
}
