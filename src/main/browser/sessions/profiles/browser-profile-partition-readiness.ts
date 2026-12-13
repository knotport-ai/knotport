import { session, type Session } from 'electron'
import type { BrowserSessionProfile } from '../../../../shared/browser/workspaces/browser-workspace-types'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'
import { installBrowserSessionPartitionPolicies } from '../partition-policies/browser-session-partition-policies'

type PartitionReadiness = {
  session: Session
  ready: Promise<void>
  admitted: boolean
}

const partitions = new Map<string, PartitionReadiness>()

export function prepareBrowserProfilePartition(profile: BrowserSessionProfile): Promise<void> {
  const partition = profile.partition
  const existing = partitions.get(partition)
  if (existing) {
    return existing.ready
  }
  const entry: PartitionReadiness = {
    session: session.fromPartition(partition),
    ready: Promise.resolve(),
    admitted: false
  }
  const restore = async (): Promise<void> => {
    await installBrowserSessionPartitionPolicies(profile)
    const { restoreBrowserSessionCookies } =
      await import('../../cookies/session-restore/browser-session-cookie-restore')
    if (partitions.get(partition) !== entry) {
      throw new Error('The browser profile was retired during preparation.')
    }
    await withTimeout(restoreBrowserSessionCookies([profile]), 3_000, undefined)
    if (partitions.get(partition) !== entry) {
      throw new Error('The browser profile was retired during preparation.')
    }
    entry.admitted = true
  }
  partitions.set(partition, entry)
  entry.ready = restore().catch((error: unknown) => {
    if (partitions.get(partition) === entry) {
      partitions.delete(partition)
    }
    throw error
  })
  return entry.ready
}

export function browserProfilePartitionReady(partition: string): boolean {
  return partitions.get(partition)?.admitted === true
}

export function materializedBrowserProfileSession(partition: string): Session | undefined {
  return partitions.get(partition)?.session
}

export function forgetBrowserProfilePartition(partition: string): void {
  partitions.delete(partition)
}
