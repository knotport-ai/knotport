import type { StructuredAgentSessionEventSink } from '../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { ClaudeStreamJsonConnection } from '../claude-stream-json-connection'
import type { claudeKeptLaunchOutgrown } from './claude-relay-kept-mode'

/** Present on a connection to an agent that kept running while Knotport was closed. */
export type ClaudeKeptAgentRelay = {
  /** Lets the kept output through once the chat can route it. */
  releaseOutput: () => void
  /** Background tasks open when the last app let go, and those that ended since: this app never
   *  saw them start, so each is restated and the replayed end settles one that ended. */
  taskIds: readonly string[]
  /** False when no app handed the daemon its open work (a crash): the saved rows are the record. */
  workCarried: boolean
  /** Claude's last reported mode as the daemon kept it, when it kept one. */
  confirmedMode: string | null | undefined
  /** It runs the user's own Claude settings, as launched: only then does that choice keep it. */
  ownSettings: boolean
  /** Reattached for a launch whose tools it lacks: a fresh agent is due once its replay is acked. */
  launchOutgrown: Awaited<ReturnType<typeof claudeKeptLaunchOutgrown>>
}

export type ClaudeKeptAgentConnection = ClaudeStreamJsonConnection & {
  readonly kept: ClaudeKeptAgentRelay
}

/** The kept-agent side of a connection, when it is one. */
export function keptClaudeAgentRelay(
  connection: ClaudeStreamJsonConnection
): ClaudeKeptAgentRelay | null {
  return isKeptConnection(connection) ? connection.kept : null
}

/** The one note a chat shows when its kept agent couldn't take a message and a new one did; every
 *  message that agent turned away shares it. */
export function noteKeptClaudeAgentReplaced(session: {
  events: StructuredAgentSessionEventSink | undefined
  acquisitionGeneration: string
}): void {
  session.events?.appendItem(
    {
      provider: 'knotport',
      clientMessageId: `kept-agent-replaced:${session.acquisitionGeneration}`
    },
    {
      kind: 'status',
      tone: 'neutral',
      text: 'Knotport restarted this chat\u2019s agent to send your message.'
    },
    { turnScope: { kind: 'thread' } }
  )
  session.events?.publish()
}

function isKeptConnection(
  connection: ClaudeStreamJsonConnection
): connection is ClaudeKeptAgentConnection {
  return 'kept' in connection
}
