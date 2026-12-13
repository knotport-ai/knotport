import type { KnotportSessionId } from '../../agent-session/identity/knotport-session-address'

/** PTY parties use terminal handle/pane, structured parties use Knotport session identity (knotport_session_id:<id>).
 * Structured workers also have handles/panes; ordinary chats do not. Build identity at lookup boundaries and pass it whole. */
export type OrchestrationPartyIdentity = Readonly<{
  /** Mailbox address the party sends from and reads: its terminal handle, else its session address. */
  address: string
  terminalHandle: string | null
  paneKey: string | null
  /** The bare Knotport session id the party is addressed by; mail spells it `knotport_session_id:<id>`. */
  knotportSessionId: KnotportSessionId | null
}>
