import type { readWorkerOccupancy } from '../worker-occupancy'
import type { readShadowDispatches } from '../shadow-dispatches'
import type { readScanBatch } from '../schedule-scans'
import type { ScheduleSource } from '../schedule-source'
// Electron-free: shared by the orchestration reader thread and its client.
import type { ConnectorWorkerCandidates } from '../connector-workers/connector-worker-candidates'
import type {
  WorkerTerminalListPageReadArgs,
  WorkerTerminalListPageReadResult,
  WorkerTerminalListRow
} from '../worker-terminal/worker-terminal-list-page-read'
import type { WorkerCreatedWorktree } from '../worker-dispatch/worker-created-worktrees'
import type { BatchedDispatchWorkerRows } from '../dispatch-context/batch-worker-lineage'
import type {
  DispatchWorkerListing,
  WorkerLineageRows
} from '../dispatch-context/dispatch-worker-reads'
import type { WorkerAttentionInput } from '../worker-terminal/worker-terminal-attention-query'
import type { BotOrchestrationRawRows } from '../../../../workspaces/cleanup/workspace-cleanup-bot-orchestration-queries'

/** Each read the thread runs, by name, with its arguments and answer. */
export type OrchestrationReads = {
  shadowDispatches: { args: null; value: ReturnType<typeof readShadowDispatches> }
  workerOccupancy: {
    args: Parameters<typeof readWorkerOccupancy>[1]
    value: ReturnType<typeof readWorkerOccupancy>
  }
  scanBatch: { args: number; value: ReturnType<typeof readScanBatch> }
  schedule: { args: string[] | null; value: ScheduleSource }
  connectorWorkerCandidates: {
    args: { sessionIds: readonly string[]; now: number }
    value: ConnectorWorkerCandidates
  }
  workerTerminalListPage: {
    args: WorkerTerminalListPageReadArgs
    value: WorkerTerminalListPageReadResult
  }
  workerReportWaitRows: {
    args: { runId: string }
    value: WorkerTerminalListRow[][]
  }
  workerCreatedWorktrees: {
    args: { worktreeIds?: readonly string[] }
    value: Map<string, WorkerCreatedWorktree>
  }
  botOrchestrationRows: {
    args: { worktreeIds: readonly string[] }
    value: BotOrchestrationRawRows | null
  }
  dispatchWorkerListing: {
    args: { dispatchIds: readonly string[] }
    value: DispatchWorkerListing
  }
  dispatchWorkerRows: {
    args: { dispatchIds: readonly string[]; structuredHandles?: readonly string[] }
    value: BatchedDispatchWorkerRows
  }
  workerLineageRows: {
    args: { dispatchIds: readonly string[] }
    value: WorkerLineageRows
  }
  workerAttentionInputs: {
    args: { dispatchIds: readonly string[] }
    value: Map<string, WorkerAttentionInput>
  }
}

export type OrchestrationReadName = keyof OrchestrationReads

export type OrchestrationReaderRequest = {
  [K in OrchestrationReadName]: {
    id: number
    /** The orchestration database file; main opens and migrates it first. */
    path: string
    read: K
    args: OrchestrationReads[K]['args']
  }
}[OrchestrationReadName]

export type OrchestrationReaderResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
