import type { RuntimePtyWorktreeRecord } from '../records/runtime-terminal-state-records'

/** What a caller already knows about a terminal when it records the terminal's worktree. */
export type RecordedPtyWorktreeState = Partial<
  Pick<
    RuntimePtyWorktreeRecord,
    | 'connected'
    | 'lastOutputAt'
    | 'tabId'
    | 'paneKey'
    | 'spawnPaneKey'
    | 'surfaceRecordedAtGraphSequence'
    | 'title'
    | 'connectionId'
    | 'runtimeSessionOwned'
    | 'isWsl'
    | 'wslDistro'
    | 'incarnationId'
    | 'agentSessionOwners'
    | 'worktreeInferredFromCwd'
  > & { preview: string }
>
