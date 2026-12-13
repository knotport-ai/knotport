/** Plans an update past an incumbent knotportd proven not running (#52171): only daemons can hold terminals then. */
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import {
  describeDaemonProtocols,
  knotportdBuildCanAttachDaemon,
  type KnotportdDaemonProtocolFacts
} from './knotportd-daemon-protocol-crossing'
import type { KnotportdUpdateDecision, KnotportdUpdateForce } from './knotportd-update-plan'

export function planPastStoppedIncumbent(input: {
  census: KnotportdTerminalCensus
  candidateVersion: string
  candidateDaemonProtocol: KnotportdDaemonProtocolFacts
  hostDaemonProtocols?: readonly number[]
  force?: KnotportdUpdateForce
}): KnotportdUpdateDecision {
  const because = input.census.unansweredBecause ?? 'The current knotportd is not running.'
  const daemons = input.hostDaemonProtocols
  if (daemons === undefined) {
    return {
      action: 'defer',
      code: 'knotportd_update_terminal_census_unavailable',
      reason:
        `${because} Knotport could not check whether a terminal daemon is still running, so this ` +
        'update cannot tell whether work is running on the host. Retry.'
    }
  }
  if (daemons.length === 0) {
    return {
      action: 'proceed',
      preservesLiveDaemon: false,
      notes: [
        'The current knotportd is not running and no terminal daemon is running, so the update ' +
          'ends nothing.'
      ]
    }
  }
  const unattachable = daemons.filter(
    (protocol) => !knotportdBuildCanAttachDaemon(input.candidateDaemonProtocol, protocol)
  )
  if (unattachable.length > 0) {
    return {
      action: 'defer',
      code: 'knotportd_update_strands_live_terminals',
      reason:
        `${because} A terminal daemon on this host speaks ${describeDaemonProtocols(unattachable)}, ` +
        `which knotportd ${input.candidateVersion} cannot attach to. Updating now would leave any ` +
        'terminals or kept chats it runs unreachable. Update when they have finished.'
    }
  }
  // Either force passes: with knotportd stopped nothing runs in-process, and the kept daemon's terminals survive.
  if (!input.force) {
    return {
      action: 'defer',
      code: 'knotportd_update_terminal_census_unavailable',
      forceable: true,
      reason:
        `${because} A terminal daemon is still running, and with knotportd stopped nothing can ` +
        'count its terminals. Retry, or force the update: the daemon and its terminals are kept.'
    }
  }
  return {
    action: 'proceed',
    // The candidate can attach the daemon, so its uncounted terminals stay alive across the start.
    preservesLiveDaemon: true,
    notes: [
      'Forced while the current knotportd is not running and a terminal daemon is. The daemon is ' +
        'kept, and the outgoing version directory stays pinned against GC.'
    ]
  }
}
