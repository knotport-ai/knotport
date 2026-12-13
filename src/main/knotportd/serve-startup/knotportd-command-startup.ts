import { startKnotportd } from '../host-runtime/knotportd-entry'
import process from 'node:process'
import { resolveKnotportdInstallRoot } from '../host-runtime/knotportd-app-paths'
import { KNOTPORTD_USAGE, parseArgs } from './knotportd-command-arguments'
import {
  installKnotportdShutdownSignals,
  type KnotportdShutdownTrigger
} from '../host-lifecycle/knotportd-lifecycle'
import { installKnotportdProcessErrorGuards } from '../host-lifecycle/knotportd-process-error-guards'
import { installKnotportdStopRequestListeners } from '../host-lifecycle/managed-stop/knotportd-stop-request-listener'
import { prepareKnotportdManagedStop } from '../host-lifecycle/managed-stop/knotportd-managed-stop-admission'
import { KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/knotportd-stop-deadlines'
import {
  abortKnotportdCandidateCommit,
  takeKnotportdSupervisorChannel
} from '../host-lifecycle/knotportd-supervisor-channel'
import { bindKnotportdIdleShutdown } from '../host-lifecycle/idle-exit/knotportd-managed-idle-exit-host'

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(KNOTPORTD_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeKnotportdSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('knotportd: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`knotportd: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  let shutdownTrigger: KnotportdShutdownTrigger | null = null
  // Fire-and-forget startup work can reject before its first await completes.
  installKnotportdProcessErrorGuards(() => shutdownTrigger)
  const startup = startKnotportd(options)
  const requestShutdown = installKnotportdShutdownSignals(async () => {
    // An uncommitted candidate would otherwise hold startup, and so this stop, until the deadline.
    abortKnotportdCandidateCommit('stop requested')
    return (await startup).stop()
  })
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installKnotportdStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareKnotportdManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot: resolveKnotportdInstallRoot(),
      managedStop: handle.managedStop
    }
  )
  bindKnotportdIdleShutdown(requestShutdown)
}
