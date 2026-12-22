import { useEffect, useMemo, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { CollaborationDocument } from '../../../../../shared/conversations/collaboration-wire'
import type { SharedSpacesApi } from '@/components/shared-spaces/shared-spaces-model'

export type DocumentPeer = { accountId: string; name: string | null }

const CHECK_INTERVAL_MS = 10_000
/** Each doc costs one request per check, so only the most recently edited ones are asked about. */
const CHECKED_DOCUMENTS = 5

/** The first other person inside each recent doc, by doc ID. */
export function useOpenDocumentPeers(
  api: SharedSpacesApi | null,
  documents: readonly CollaborationDocument[],
  accountId: string
): ReadonlyMap<string, DocumentPeer> {
  const [peers, setPeers] = useState<ReadonlyMap<string, DocumentPeer>>(new Map())
  const checked = useMemo(
    () =>
      [...documents]
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .slice(0, CHECKED_DOCUMENTS)
        .map(({ spaceId, documentId }) => `${spaceId}/${documentId}`)
        .sort()
        .join(' '),
    [documents]
  )

  useEffect(() => {
    if (!api || !checked) {
      setPeers(new Map())
      return
    }
    let live = true
    const targets = checked.split(' ').map((key) => {
      const [spaceId, documentId] = key.split('/')
      return { spaceId, documentId }
    })
    const check = async (): Promise<void> => {
      const found = await Promise.all(
        targets.map(async (target): Promise<[string, DocumentPeer][]> => {
          const present = await api.documentPresence(target).catch(() => [])
          const peer = present.find((entry) => entry.accountId !== accountId)
          return peer
            ? [[target.documentId, { accountId: peer.accountId, name: peer.displayName }]]
            : []
        })
      )
      if (live) {
        setPeers(new Map(found.flat()))
      }
    }
    const stop = installWindowVisibilityInterval({
      run: () => void check(),
      intervalMs: CHECK_INTERVAL_MS
    })
    return () => {
      live = false
      stop()
    }
  }, [accountId, api, checked])

  return peers
}
