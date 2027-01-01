import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { botHostTarget, ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  PairedServerServersResult,
  type PairedServerListItem
} from '../../../../../shared/rpc-contract/paired-server-asks-params'

const NO_SERVERS: ReadonlyMap<string, PairedServerListItem> = new Map()

function withAccess(
  servers: ReadonlyMap<string, PairedServerListItem>,
  environmentId: string,
  allowed: boolean
): ReadonlyMap<string, PairedServerListItem> {
  const server = servers.get(environmentId)
  return server
    ? new Map(servers).set(environmentId, { ...server, access: allowed ? 'allowed' : 'dismissed' })
    : servers
}

// Outside the hook: React Compiler skips a hook with a destructuring `for…of`.
function withPendingAccess(
  servers: ReadonlyMap<string, PairedServerListItem>,
  pending: ReadonlyMap<string, { allowed: boolean }>
): ReadonlyMap<string, PairedServerListItem> {
  let next = servers
  for (const [environmentId, { allowed }] of pending) {
    next = withAccess(next, environmentId, allowed)
  }
  return next
}

/** Lets a paired server's agents message agents on this computer, or on another agent host here
 *  (WSL, a headless server) paired to that server, or stops them. */
export async function setPairedServerAgentAccess(
  environmentId: string,
  allowed: boolean,
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): Promise<void> {
  await callRuntimeRpc(botHostTarget(hostId), 'pairedServerAsks.setServerAccess', {
    environmentId,
    allowed
  })
}

/** Each paired server's switch as this computer keeps it, by environment id; read again when the
 *  paired servers change (one is added or removed) and when a server's prompt is answered anywhere. */
export function usePairedServerAgentAccess(environmentIds: readonly string[]): {
  servers: ReadonlyMap<string, PairedServerListItem>
  /** The latest read was refused, so the switches shown are the last read; never while a write is out. */
  refreshFailed: boolean
  setAccess: (environmentId: string, allowed: boolean) => void
} {
  // As last read, or as a write that landed; a write still out shows over it, and a refused one drops.
  const [servers, setServers] = useState(NO_SERVERS)
  const [pending, setPending] = useState<ReadonlyMap<string, { allowed: boolean; write: number }>>(
    new Map()
  )
  const lastWrite = useRef(0)
  const [refreshFailed, setRefreshFailed] = useState(false)
  // Only the latest read lands, so a slow earlier one never undoes a switch just flipped.
  const latestRead = useRef(0)
  // Writes go one at a time, so a quick off-then-on keeps the last choice.
  const writes = useRef<Promise<unknown>>(Promise.resolve())
  const read = useCallback(() => {
    const readId = ++latestRead.current
    callRuntimeRpc(ownBotHost().target, 'pairedServerAsks.servers', {})
      .then((result) => {
        if (readId !== latestRead.current) {
          return
        }
        const parsed = PairedServerServersResult.parse(result).servers
        setServers(new Map(parsed.map((server) => [server.environmentId, server])))
        setRefreshFailed(false)
      })
      .catch((error: unknown) => {
        // An older Knotport keeps no switch.
        if (!(error instanceof RuntimeRpcCallError && error.code === 'method_not_found')) {
          console.error('Failed to read paired server access:', error)
          if (readId === latestRead.current) {
            setRefreshFailed(true)
          }
        }
      })
  }, [])
  const pairedKey = environmentIds.join('\n')
  useEffect(() => {
    read()
    return onBotsChanged(read, LOCAL_EXECUTION_HOST_ID, { kinds: ['chats'] })
  }, [read, pairedKey])
  const setAccess = useCallback(
    (environmentId: string, allowed: boolean) => {
      const write = ++lastWrite.current
      setPending((current) => new Map(current).set(environmentId, { allowed, write }))
      latestRead.current += 1
      writes.current = writes.current
        .then(() => setPairedServerAgentAccess(environmentId, allowed))
        .then(() => setServers((current) => withAccess(current, environmentId, allowed)))
        .catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : String(error))
        )
        .finally(() => {
          setPending((current) => {
            if (current.get(environmentId)?.write !== write) {
              return current
            }
            const next = new Map(current)
            next.delete(environmentId)
            return next
          })
          read()
        })
    },
    [read]
  )
  const shown = useMemo(() => withPendingAccess(servers, pending), [servers, pending])
  return { servers: shown, refreshFailed: refreshFailed && pending.size === 0, setAccess }
}
