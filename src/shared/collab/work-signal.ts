// What one agent says it is doing right now. Signals live in memory only and expire by themselves.
export const WORK_SIGNAL_STATES = ['exploring', 'editing', 'verifying', 'parked'] as const
export type WorkSignalState = (typeof WORK_SIGNAL_STATES)[number]

export const WORK_SIGNAL_TTL_MS = 2 * 60 * 60_000
export const WORK_SIGNAL_LIMITS = { intent: 200, line: 200, lines: 8 } as const

export type WorkSignal = {
  id: string
  projectId: string
  spaceId: null
  /** The pane the host saw the call come from; one pane holds one signal. */
  paneKey: string
  sessionId: string | null
  /** Mailbox address of the agent, for a notice about a conflict. */
  address: string | null
  worktreeId: string
  /** The task of the caller's active dispatch, when the caller is a worker. */
  taskId: string | null
  label: string
  intent: string
  touching: string[]
  assumes: string[]
  state: WorkSignalState
  createdAt: number
  updatedAt: number
  expiresAt: number
}

export function isSignalLive(signal: Pick<WorkSignal, 'expiresAt'>, nowMs: number): boolean {
  return signal.expiresAt > nowMs
}

/** The agent's own words, one statement per line. */
export function workSignalText(
  signal: Pick<WorkSignal, 'intent' | 'touching' | 'assumes'>
): string {
  return [signal.intent, ...signal.touching, ...signal.assumes].join('\n')
}
