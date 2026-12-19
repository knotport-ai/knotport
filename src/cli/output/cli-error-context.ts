import type { CliCallerRole } from '../discovery/command-spec'
import type { RemoteServerSelection } from '../hosts/remote-server-selection'

export type CliErrorContext = {
  commandPath?: readonly string[]
  /** The `--worktree` value this invocation sent; the runtime's error never echoes it. */
  worktreeSelector?: string
  /** The runtime error omits the original --repo selector. */
  repoSelector?: string
  /** True when --environment, --pairing-code, --host runtime:, or their env vars chose a server. */
  remoteServerSelected?: boolean
  /** How --environment, --pairing-code, --host runtime: or their env vars named that server. */
  remoteServer?: RemoteServerSelection
  /** Concise orchestration failures: compact JSON plus one `error: <code>: <message>` stderr line. */
  conciseOrchestration?: boolean
  /** The discovery role of this process; bots and workers get a friction-report step. */
  callerRole?: CliCallerRole
  /** The failing command's usage line, offered when an argument was wrong. */
  usage?: string
  /** Sibling commands nearest the failing verb, offered when the host lacks it. */
  relatedCommands?: readonly string[]
}
