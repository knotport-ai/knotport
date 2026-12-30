import {
  isKnotportSessionId,
  type KnotportSessionId
} from '../../../../../shared/agent-session/identity/knotport-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalKnotportSessionId(
  knotportSessionId: KnotportSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): KnotportSessionId {
  return createCanonicalKnotportSessionResolver(store)(knotportSessionId)
}

/** A chat row's Knotport session ID: its conversation's /clear root, from one lineage index. */
export function createChatKnotportSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalKnotportSessionResolver(store)
  return (sessionId) => (isKnotportSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalKnotportSessionResolver(
  store: ClearLineageReader | null
): (id: KnotportSessionId) => KnotportSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalKnotportSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalKnotportSessionFromPredecessor(id, (session) =>
        store.listClearedFrom!(session).at(-1)
      )
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalKnotportSessionFromEdges(id, edges)
}

export function canonicalKnotportSessionFromEdges(
  knotportSessionId: KnotportSessionId,
  clearedFrom: ReadonlyMap<string, string>
): KnotportSessionId {
  return canonicalKnotportSessionFromPredecessor(knotportSessionId, (id) => clearedFrom.get(id))
}

function canonicalKnotportSessionFromPredecessor(
  knotportSessionId: KnotportSessionId,
  predecessor: (id: string) => string | undefined
): KnotportSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = knotportSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as Knotport session ids; one that is not cannot name the conversation.
  return isKnotportSessionId(root) ? root : knotportSessionId
}

/** Whether two ids name one agent session, however each is spelled. */
export const sameSession = (a: string, b: string): boolean =>
  (isKnotportSessionId(a) ? canonicalKnotportSessionId(a) : a) ===
  (isKnotportSessionId(b) ? canonicalKnotportSessionId(b) : b)
