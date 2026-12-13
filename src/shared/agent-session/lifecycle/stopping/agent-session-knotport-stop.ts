// The host records quit/update/crash/reboot on the cut-turn row for Continue. Unknown wire causes retain the row's words without a named cause.

/** `reboot`: the computer restarted, which ends even agents the terminal host keeps. */
export const AGENT_SESSION_KNOTPORT_STOP_CAUSES = ['update', 'quit', 'crash', 'reboot'] as const
/** The row's presentation, so a client that re-words host rows it can't name passes it through. */
export const AGENT_SESSION_KNOTPORT_STOP_PRESENTATION = 'knotport-stop'
export type AgentSessionKnotportStopCause = (typeof AGENT_SESSION_KNOTPORT_STOP_CAUSES)[number]
export type AgentSessionKnotportStop = { cause: AgentSessionKnotportStopCause }

export function isAgentSessionKnotportStopCause(
  value: unknown
): value is AgentSessionKnotportStopCause {
  return AGENT_SESSION_KNOTPORT_STOP_CAUSES.some((cause) => cause === value)
}

/** Nobody chose this stop, so no offer was recorded before it: startup records the cut itself. */
export function isUnplannedAgentSessionKnotportStop(
  cause: AgentSessionKnotportStopCause | null | undefined
): boolean {
  return cause === 'crash' || cause === 'reboot'
}

/** The stop a row states, when this build knows its cause. */
export function readAgentSessionKnotportStop(value: unknown): AgentSessionKnotportStop | undefined {
  const cause =
    typeof value === 'object' && value !== null && 'cause' in value ? value.cause : undefined
  return isAgentSessionKnotportStopCause(cause) ? { cause } : undefined
}
