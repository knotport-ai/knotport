// What the Projects behind a chat agreed on. The Projects come from the chat's bots and from the
// checkouts of its sub-chats; a chat with neither reads nothing.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { Bot } from '../../../../shared/bot-types'
import type {
  CollabConsensusRow,
  CollabSnapshot,
  CollabSnapshotRequest,
  CollabWriteResult
} from '../../../../shared/collab/collab-ipc'
import type { ConflictChoice } from '../../../../shared/collab/conflict-choices'

/** Proposals the owner put off. They come back with the next start, or when their words change. */
let putOffEarlier: ReadonlySet<string> = new Set()
const putOffKey = ({ id, version }: CollabConsensusRow): string => `${id}:${version}`

const NOTHING: CollabSnapshot = { consensus: [], signals: [] }

export type ConversationConsensus = CollabSnapshot & {
  agree: (row: CollabConsensusRow) => void
  later: (row: CollabConsensusRow) => void
  decide: (row: CollabConsensusRow, choice: ConflictChoice) => void
}

const distinct = (values: readonly (string | null | undefined)[]): string[] =>
  [...new Set(values.filter((value): value is string => Boolean(value)))].toSorted()

export function useConversationConsensus({
  memberBots,
  associatedTabs,
  ownSessionIds
}: {
  memberBots: readonly Pick<Bot, 'projectId'>[]
  associatedTabs: readonly Pick<ConversationAssociatedTab, 'worktreeId'>[]
  /** The chat's own sessions: it does not need to be told what it is doing itself. */
  ownSessionIds: readonly string[]
}): ConversationConsensus {
  const [snapshot, setSnapshot] = useState(NOTHING)
  // The lists are rebuilt on every render of the chat; only a changed id reads again.
  const requestKey = JSON.stringify({
    projectIds: distinct(memberBots.map((bot) => bot.projectId)),
    worktreeIds: distinct(associatedTabs.map((tab) => tab.worktreeId))
  } satisfies CollabSnapshotRequest)
  const [putOff, setPutOff] = useState(putOffEarlier)
  const [reads, setReads] = useState(0)
  const readAgain = useCallback(() => setReads((count) => count + 1), [])

  useEffect(() => window.api?.collab?.onChanged(readAgain), [readAgain])
  useEffect(() => {
    let current = true
    const request: CollabSnapshotRequest = JSON.parse(requestKey)
    const api = window.api?.collab
    const linked = request.projectIds.length > 0 || request.worktreeIds.length > 0
    const read = api && linked ? api.snapshot(request) : Promise.resolve(NOTHING)
    void read
      .catch(() => NOTHING)
      .then((next) => {
        if (current) {
          setSnapshot(next)
        }
      })
    return () => {
      current = false
    }
  }, [requestKey, reads])

  const write = useCallback(
    (result: Promise<CollabWriteResult> | undefined): void => {
      // A refused write means the row is out of date; a saved one also announces itself.
      void result?.catch(() => undefined).then(readAgain)
    },
    [readAgain]
  )
  const agree = useCallback(
    ({ projectId, id, version }: CollabConsensusRow) =>
      write(window.api?.collab?.ratify({ projectId, id, expectedVersion: version })),
    [write]
  )
  const decide = useCallback(
    ({ projectId, id, version }: CollabConsensusRow, choice: ConflictChoice) =>
      write(window.api?.collab?.resolve({ projectId, id, choice, expectedVersion: version })),
    [write]
  )

  const later = useCallback((row: CollabConsensusRow): void => {
    putOffEarlier = new Set([...putOffEarlier, putOffKey(row)])
    setPutOff(putOffEarlier)
  }, [])

  const consensus = useMemo(
    () =>
      snapshot.consensus.filter((row) => row.state !== 'proposed' || !putOff.has(putOffKey(row))),
    [putOff, snapshot.consensus]
  )
  const signals = useMemo(
    () =>
      snapshot.signals.filter(({ sessionId }) => !sessionId || !ownSessionIds.includes(sessionId)),
    [ownSessionIds, snapshot.signals]
  )
  return { consensus, signals, agree, later, decide }
}
