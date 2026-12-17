export type BotChatTreeWorker = {
  key: string
  title: string
  branch?: string
  /** `unreachable`: open, but its host can't say how it is (out of contact, or no status). */
  state: 'running' | 'needs-you' | 'asking-bot' | 'unreachable' | 'done' | 'failed'
  startedAt: number
  settledAt?: number
  /** `settledAt` is a stand-in (when it was created): its record has no completion time. It orders the
   *  list and pages it; it dates nothing. Absent from older hosts. */
  settledUndated?: true
  worktreeId?: string
  /** Its record couldn't be read: the workspace its Dispatch names, with no host known. It only claims
   *  that id for the fold when two hosts already share it; nothing shows it as the row's workspace. */
  placedWorktreeId?: string
  paneKey?: string
  note?: 'handed-over' | 'from-closed-chat' | 'automation-terminal'
  /** Running, but its turn is over and it waits on background tasks it started. Absent from older hosts. */
  waitsOnBackground?: true
  /** An open Dispatch whose agent finished its turn. Absent on older hosts. */
  idle?: true
  /** Stop and open go through it; absent for a handed-over agent. */
  dispatchId?: string
  /** `runtime:<id>` when the workspace runs on another paired computer. */
  hostId?: string
  /** Where its record places it, relative to the host that answered; absent from older hosts. */
  host?: 'local' | 'remote'
  agent?: string
  /** Display names only, from the worker report. */
  files?: string[]
  summary?: string
  /** What it says it is doing now (`task-update --note`), while it runs. Absent from older hosts. */
  progressNote?: string
  /** Its start failed before an agent ran, so there is no worker to open. Absent from older hosts. */
  neverStarted?: true
  /** On a `done` row: it ended without reporting a result (stopped, or its process exited). Absent
   *  from older hosts, whose stopped rows read as done. */
  stopped?: true
  /** The chat session it runs in, when it runs in one; its status says how its last turn ended.
   *  Absent for terminal workers and from older hosts. */
  sessionId?: string
  /** A terminal-only automation run, opened as a run rather than a pane. */
  run?: { automationId: string; runId: string }
  /** Whose work it is when not its chat's, by its Run's starter. Absent from older hosts. */
  whose?: BotChatWhose
}

/** A teammate the bot is shared with, by Knotport account, as their share names them (name, else email). */
export type BotChatPerson = { accountId: string; name: string }

/** Whose work a chat or worker is: one teammate's, else the owner's (whose workspace runs it). */
export type BotChatWhose = 'owner' | BotChatPerson
