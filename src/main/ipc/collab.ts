// Window handlers for a Project's consensus. Every write here is the owner's own click.
import { ipcMain } from 'electron'
import {
  COLLAB_CHANGED_CHANNEL,
  COLLAB_IPC_CHANNELS,
  CollabEntryArgs,
  CollabResolveArgs,
  CollabSnapshotArgs,
  type CollabConsensusRow,
  type CollabSnapshot,
  type CollabSnapshotRequest,
  type CollabWriteResult
} from '../../shared/collab/collab-ipc'
import { conflictSideNames } from '../../shared/collab/conflict-choices'
import type { ConsensusEntry } from '../../shared/collab/consensus-ledger'
import { currentConsensus } from '../../shared/collab/consensus-render'
import type { CollabService } from '../collab/collab-service'
import { ConsensusError } from '../collab/consensus-store'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { sendToTrustedUIRenderer } from './ui'

const NOTHING: CollabSnapshot = { consensus: [], signals: [] }

function consensusRow(
  projectId: string,
  entry: ConsensusEntry,
  state: CollabConsensusRow['state']
): CollabConsensusRow {
  const { id, number, version, claim, challenge, needsYou } = entry
  const disputed = state === 'conflicting' ? challenge : null
  return {
    projectId,
    id,
    number,
    state,
    version,
    text: disputed?.question ?? claim,
    updatedAt: Date.parse(entry.updatedAt),
    conflict: disputed && {
      sides: conflictSideNames(disputed),
      hasProposal: disputed.proposal !== null,
      needsYou
    }
  }
}

export function collabSnapshot(
  service: CollabService,
  { projectIds, worktreeIds }: CollabSnapshotRequest
): CollabSnapshot {
  const projects = new Set([
    ...projectIds.filter((projectId) => service.hasProject(projectId)),
    ...worktreeIds.flatMap((worktreeId) => service.projectOf(worktreeId)?.id ?? [])
  ])
  const nowMs = Date.now()
  const current = [...projects].map((projectId) => ({
    projectId,
    entries: currentConsensus(service.consensus.read(projectId), nowMs)
  }))
  return {
    consensus: (['conflicting', 'active', 'proposed'] as const).flatMap((state) =>
      current.flatMap(({ projectId, entries }) =>
        entries[state].map((entry) => consensusRow(projectId, entry, state))
      )
    ),
    signals: [...projects].flatMap((projectId) =>
      service.signals.list(projectId).map(({ id, label, intent, state, sessionId, updatedAt }) => ({
        id,
        label,
        intent,
        state,
        sessionId,
        updatedAt
      }))
    )
  }
}

function written(write: () => unknown): CollabWriteResult {
  try {
    write()
    return { ok: true }
  } catch (error) {
    if (error instanceof ConsensusError) {
      return { ok: false, reason: error.code === 'version_conflict' ? 'stale' : 'refused' }
    }
    throw error
  }
}

/** Returns how to stop telling the window about changes. */
export function registerCollabHandlers(
  service: () => CollabService | null,
  ipc: IpcHandleRegistrar = ipcMain
): () => void {
  const withService = (write: (service: CollabService) => unknown): CollabWriteResult => {
    const current = service()
    return current ? written(() => write(current)) : { ok: false, reason: 'refused' }
  }
  ipc.handle(COLLAB_IPC_CHANNELS.snapshot, (_event, raw: unknown) => {
    const current = service()
    return current ? collabSnapshot(current, CollabSnapshotArgs.parse(raw)) : NOTHING
  })
  ipc.handle(COLLAB_IPC_CHANNELS.ratify, (_event, raw: unknown) => {
    const { projectId, id, expectedVersion } = CollabEntryArgs.parse(raw)
    return withService((current) => current.ratify(projectId, id, expectedVersion))
  })
  ipc.handle(COLLAB_IPC_CHANNELS.resolve, (_event, raw: unknown) => {
    const { projectId, id, choice, expectedVersion } = CollabResolveArgs.parse(raw)
    return withService((current) => current.resolve(projectId, id, choice, expectedVersion))
  })
  ipc.handle(COLLAB_IPC_CHANNELS.withdraw, (_event, raw: unknown) => {
    const { projectId, id, expectedVersion } = CollabEntryArgs.parse(raw)
    return withService((current) => current.withdraw(projectId, id, expectedVersion))
  })
  ipc.handle(COLLAB_IPC_CHANNELS.downgrade, (_event, raw: unknown) => {
    const { projectId, id, expectedVersion } = CollabEntryArgs.parse(raw)
    return withService((current) => current.downgrade(projectId, id, expectedVersion))
  })
  return (
    service()?.onChanged(() => sendToTrustedUIRenderer(COLLAB_CHANGED_CHANNEL, null)) ?? (() => {})
  )
}
