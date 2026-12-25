import { LocalPtyProvider } from '../../../providers/local-pty/local-pty-provider'
import { inspectLocalPtyForegroundNow } from '../../../providers/local-pty/local-pty-foreground-inspection'
import {
  pendingLocalPtySpawns,
  ptyProcesses
} from '../../../providers/local-pty/local-pty-provider-state'
import { localProvider } from './registry'

export function hasInProcessTerminalSessions(): boolean {
  return ptyProcesses.size > 0 || pendingLocalPtySpawns.size > 0
}

/** Terminals whose shell lives in this process, so a quit ends them; daemon terminals outlive it. */
export function inProcessTerminalPtyIds(): string[] {
  // Quit also cancels spawns still in flight (killAllLocalPtys).
  return [...new Set([...ptyProcesses.keys(), ...pendingLocalPtySpawns.keys()])]
}

/** In-process terminals running a command. A shell idle at its prompt holds no work a quit would cut off. */
export function busyInProcessTerminalPtyIds(): string[] {
  // A terminal still opening may be about to run its startup command.
  return inProcessTerminalPtyIds().filter(
    (id) => !ptyProcesses.has(id) || inspectLocalPtyForegroundNow(id) !== 'no-children'
  )
}

/** Kill in-process PTYs while daemon-backed sessions survive disconnect. */
export function killAllPty(): void {
  if (localProvider instanceof LocalPtyProvider) {
    localProvider.killAll()
  }
}
