import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import {
  assessKnotportdLiveDaemonCrossing,
  describeDaemonProtocols,
  type KnotportdDaemonProtocolFacts
} from '../../managed-server/activation/knotportd-daemon-protocol-crossing'
import { collectKnotportdTerminalCensus } from '../diagnostics/knotportd-terminal-census'

/** Refuse an update that would end a terminal: one running in-process, or one whose daemon the candidate cannot attach. */
export async function assertKnotportdTerminalRestartSafe(options: {
  targetVersion: string
  candidateDaemonProtocol: KnotportdDaemonProtocolFacts | null
  hostDaemonProtocols?: readonly number[] | null
  collectTerminalCensus?: () => Promise<KnotportdTerminalCensus>
}): Promise<void> {
  const collectCensus = options.collectTerminalCensus ?? (() => collectKnotportdTerminalCensus(0))
  const census = await collectCensus()
  const inProcess = census.inProcessSessions ?? 0
  if (inProcess > 0) {
    throw new Error(
      `${inProcess} terminal${inProcess === 1 ? ' runs' : 's run'} inside the knotportd process ` +
        'itself because its terminal daemon is degraded or not running. Any restart ends ' +
        `${inProcess === 1 ? 'it' : 'them'}. Close ${inProcess === 1 ? 'it' : 'them'}, then update.`
    )
  }
  const noDaemonStarted =
    census.liveSessions === null &&
    census.inProcessSessions === 0 &&
    Array.isArray(options.hostDaemonProtocols) &&
    options.hostDaemonProtocols.length === 0
  if (noDaemonStarted || census.liveSessions === 0) {
    return
  }
  const unverifiable = `Cannot verify whether active terminal sessions would survive updating to ${options.targetVersion}. Retry once the terminal daemon is healthy or after closing active terminals.`
  if (!options.candidateDaemonProtocol) {
    throw new Error(unverifiable)
  }
  const crossing = assessKnotportdLiveDaemonCrossing(
    census,
    options.candidateDaemonProtocol,
    options.hostDaemonProtocols ?? undefined
  )
  if (crossing.state === 'strands-live-terminals') {
    throw new Error(
      `Update ${options.targetVersion} cannot attach live terminal daemon (${describeDaemonProtocols(crossing.unattachable)}). Close active terminals and retry.`
    )
  }
  if (crossing.state === 'unverifiable') {
    throw new Error(unverifiable)
  }
}
