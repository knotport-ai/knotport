// The app window's side of a Project's consensus. Deciding exists only here: it is the owner's.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { CONFLICT_CHOICES, type ConflictChoice } from './conflict-choices'
import type { ConsensusNeedsYou, ConsensusState } from './consensus-types'
import type { WorkSignalState } from './work-signal'

export const COLLAB_IPC_CHANNELS = {
  snapshot: 'collab:snapshot',
  ratify: 'collab:ratify',
  resolve: 'collab:resolve',
  withdraw: 'collab:withdraw',
  downgrade: 'collab:downgrade'
} as const
export const COLLAB_CHANGED_CHANNEL = 'collab:changed'

const Id = z.string().min(1).max(400)

export const CollabSnapshotArgs = lazyZodSchema(() =>
  z.object({
    projectIds: z.array(Id).max(50),
    worktreeIds: z.array(z.string().max(4_096)).max(200)
  })
)
export const CollabEntryArgs = lazyZodSchema(() =>
  z.object({ projectId: Id, id: Id, expectedVersion: z.number().int().optional() })
)
export const CollabResolveArgs = lazyZodSchema(() =>
  z.object({
    projectId: Id,
    id: Id,
    expectedVersion: z.number().int().optional(),
    choice: z.enum(CONFLICT_CHOICES)
  })
)

export type CollabSnapshotRequest = { projectIds: string[]; worktreeIds: string[] }
export type CollabEntryRequest = { projectId: string; id: string; expectedVersion?: number }
export type CollabResolveRequest = CollabEntryRequest & { choice: ConflictChoice }

/** One consensus line in the sidebar. */
export type CollabConsensusRow = {
  projectId: string
  id: string
  number: number
  state: Extract<ConsensusState, 'proposed' | 'active' | 'conflicting'>
  version: number
  /** The open question while it is disputed, the claim otherwise. */
  text: string
  updatedAt: number
  /** What the owner decides in an open conflict; the item is null when no local bot holds it. */
  conflict: {
    sides: [string, string]
    hasProposal: boolean
    needsYou: ConsensusNeedsYou | null
  } | null
}

export type CollabActiveSignal = {
  id: string
  label: string
  intent: string
  state: WorkSignalState
  sessionId: string | null
  updatedAt: number
}

export type CollabSnapshot = { consensus: CollabConsensusRow[]; signals: CollabActiveSignal[] }
/** `stale`: the entry changed since the window read it, so nothing was written. */
export type CollabWriteResult = { ok: true } | { ok: false; reason: 'stale' | 'refused' }
