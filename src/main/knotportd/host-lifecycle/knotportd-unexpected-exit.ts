import { uptime } from 'node:os'
import type { KnotportdUnexpectedExit } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-unexpected-exit'
import type { KnotportdLockRecord } from '../instance-lock/knotportd-instance-lock-record'

/** A reclaimed knotportd lock from this boot means that run died; without boot evidence a reboot cannot be ruled out. */
export function reclaimedUnexpectedExit(
  holder: KnotportdLockRecord,
  self: Pick<KnotportdLockRecord, 'bootId'>,
  // Linux reads the kernel boot time; elsewhere the OS uptime gives it.
  bootStartedAtMs: number = Date.now() - uptime() * 1000
): KnotportdUnexpectedExit | null {
  const sameBoot =
    holder.bootId && self.bootId
      ? holder.bootId === self.bootId
      : Date.parse(holder.acquiredAt) >= bootStartedAtMs
  return holder.role !== 'desktop' && sameBoot
    ? { pid: holder.pid, version: holder.version, acquiredAt: holder.acquiredAt }
    : null
}

let previousUnexpectedExit: KnotportdUnexpectedExit | null = null
let runFailed = false

/** A fatal stop keeps the instance lock, so the next start reports this run as unexpected. */
export function markKnotportdRunFailed(): void {
  runFailed = true
}

export function knotportdRunFailed(): boolean {
  return runFailed
}

/** Set once from the startup lock acquisition, before readiness publishes health. */
export function recordKnotportdPreviousUnexpectedExit(exit: KnotportdUnexpectedExit | null): void {
  previousUnexpectedExit = exit
}

export function knotportdPreviousUnexpectedExit(): KnotportdUnexpectedExit | null {
  return previousUnexpectedExit
}
