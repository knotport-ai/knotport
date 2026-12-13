import { DesktopIpcHost } from '../knotportd/desktop-host/desktop-ipc-host'
import type { PeopleService } from '../people/people-service'
import { withDesktopSocialSession } from '../people/desktop-social-session-fence'

type AccountSessionSource = Pick<PeopleService, 'currentAccountSession'>
type LocalDesktopHost = {
  ipc: DesktopIpcHost
  people: AccountSessionSource
  revision: number
  listeners: Set<() => void>
}
let canonicalDesktopHost: LocalDesktopHost | null = null

export function createCanonicalDesktopHost(people: AccountSessionSource): DesktopIpcHost {
  const ipc = new DesktopIpcHost()
  canonicalDesktopHost = { ipc, people, revision: 0, listeners: new Set() }
  return ipc
}

export function closeCanonicalDesktopHost(people: AccountSessionSource): void {
  if (canonicalDesktopHost?.people === people) {
    invalidateCanonicalDesktopHost(people)
    canonicalDesktopHost = null
  }
}

export function invalidateCanonicalDesktopHost(people: AccountSessionSource): void {
  const host = canonicalDesktopHost
  if (host?.people === people) {
    host.revision++
    for (const listener of host.listeners) {
      listener()
    }
  }
}

export async function waitForCanonicalDesktopChange(
  after: number,
  accountId: string,
  signal: AbortSignal | undefined
): Promise<{ revision: number }> {
  const host = canonicalDesktopHost
  if (!host) {
    throw new Error('The original local runtime is unavailable.')
  }
  if (host.people.currentAccountSession()?.account !== accountId) {
    throw new Error('The People account changed. Open the conversation again.')
  }
  return withDesktopSocialSession(
    host.people.currentAccountSession,
    () => canonicalDesktopHost === host,
    async () => {
      if (host.revision === after && !signal?.aborted) {
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer)
            host.listeners.delete(finish)
            signal?.removeEventListener('abort', finish)
            resolve()
          }
          const timer = setTimeout(finish, 15_000)
          timer.unref?.()
          host.listeners.add(finish)
          signal?.addEventListener('abort', finish, { once: true })
        })
      }
      return { revision: host.revision }
    }
  )
}

export async function invokeCanonicalDesktopHost(
  channel: string,
  args: readonly unknown[],
  accountId?: string
): Promise<unknown> {
  const host = canonicalDesktopHost
  if (!host) {
    throw new Error('The original local runtime is unavailable.')
  }
  if (channel.startsWith('knotportProfiles:')) {
    return host.ipc.invoke(channel, args)
  }
  const session = host.people.currentAccountSession()
  if (!session || session.account !== accountId) {
    throw new Error('The People account changed. Open the conversation again.')
  }
  return withDesktopSocialSession(
    host.people.currentAccountSession,
    () => canonicalDesktopHost === host,
    () => host.ipc.invoke(channel, args)
  )
}
