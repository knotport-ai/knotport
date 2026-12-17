import type { AcpStructuredSessionAdapterDeps } from '../acp-structured-session-adapter-deps'

type Host = Pick<AcpStructuredSessionAdapterDeps, 'logger'>
const cleanups = new WeakMap<Host, Map<Promise<void>, string>>()

/** Keep exit cleanup reachable after the live child has been removed from the adapter. */
export function trackStorageCleanup(host: Host, sessionId: string, task: Promise<void>) {
  const pending = cleanups.get(host) ?? new Map<Promise<void>, string>()
  cleanups.set(host, pending)
  const done = task
    .catch(() => {
      const message = 'ACP session storage cleanup failed'
      if (host.logger) {
        host.logger.warn(message, { scope: 'acp-storage', sessionId })
      } else {
        console.warn(message)
      }
    })
    .finally(() => pending.delete(done))
  pending.set(done, sessionId)
}

export async function drainStorageCleanup(host: Host, sessionId?: string) {
  const pending = cleanups.get(host)
  while (pending?.size) {
    const tasks = [...pending].filter(([, id]) => sessionId === undefined || id === sessionId)
    if (!tasks.length) {
      return
    }
    await Promise.all(tasks.map(([task]) => task))
  }
}
