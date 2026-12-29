// The picked host's MCP servers for Settings: its list and the servers found in its agents, re-read
// whenever any client changes them, plus one problems check per page visit.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { BotToolProblem } from '../../../../../shared/bot-tools'
import type { DiscoveredMcpServer } from '../../../../../shared/mcp-servers/mcp-servers'
import { newMcpProblemsRequestId } from '../../../../../shared/agent-session/view/agent-session-mcp-server-presentation'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { onMcpServersChanged } from '@/lib/mcp-servers-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  cancelMcpServerProblems,
  discoverMcpServers,
  readMcpServerList,
  readMcpServerProblems,
  type McpServerList
} from '@/runtime/mcp-servers/mcp-servers-client'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'

export type McpServersState = {
  /** The host's last known list while it is read again. */
  list: McpServerList | null
  /** The host has answered since this opened, so a server missing from `list` is gone. */
  upToDate: boolean
  discovered: DiscoveredMcpServer[]
  problems: Record<string, BotToolProblem>
  error: string | null
  refreshing: boolean
  checkingProblems: boolean
  reload: () => void
  refresh: () => void
  checkProblems: (ids?: readonly string[]) => Promise<Record<string, BotToolProblem> | null>
}

type HostScopedState = {
  list: McpServerList | null
  discovered: DiscoveredMcpServer[]
  problems: Record<string, BotToolProblem>
  error: string | null
}

const EMPTY_STATE: HostScopedState = { list: null, discovered: [], problems: {}, error: null }

/** One read of the list, and of the agents' servers with checks, as it settled before `error` words it. */
export type McpReadOutcome = {
  listed: PromiseSettledResult<McpServerList>
  looked: PromiseSettledResult<DiscoveredMcpServer[] | null>
  /** It was the newest read, so its answer is the one the state now holds. */
  landed: boolean
}

// Each host's servers stay known while the page is away, so it reopens on what it last showed.
export const hostStates = createAsyncCache<HostScopedState>()

function pruneStaleProblems(
  previousList: McpServerList | null,
  nextList: McpServerList,
  problems: Record<string, BotToolProblem>
): Record<string, BotToolProblem> {
  const keys = Object.keys(problems)
  if (keys.length === 0) {
    return problems
  }
  const previousDetailById = new Map(
    (previousList?.servers ?? []).map((server) => [server.id, server.detail])
  )
  const nextById = new Map(nextList.servers.map((server) => [server.id, server]))
  let changed = false
  const kept: Record<string, BotToolProblem> = {}
  for (const id of keys) {
    const server = nextById.get(id)
    const previousDetail = previousDetailById.get(id)
    if (server && (previousDetail === undefined || previousDetail === server.detail)) {
      kept[id] = problems[id]!
    } else {
      changed = true
    }
  }
  return changed ? kept : problems
}

/**
 * `withChecks`: also the servers found in the host's agents and one problems check, which starts the
 * servers; only the list page shows them. `onRead` hears each read as it settles, while this is mounted;
 * it changes nothing the hook keeps.
 */
export function useMcpServers(
  target: RuntimeClientTarget,
  withChecks = false,
  onRead?: (outcome: McpReadOutcome) => void
): McpServersState {
  const host = useStableMcpTarget(target)
  const hostId = getRuntimeTargetHostId(host)
  const [state, setState] = useCachedState(hostStates, { host: hostId }, EMPTY_STATE)
  const [readHostId, setReadHostId] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [checkingProblems, setCheckingProblems] = useState(false)
  // Only the newest read lands: a slow one must not overwrite a later change.
  const generation = useRef(0)
  const problemsRequestRef = useRef<{ host: RuntimeClientTarget; requestId: string } | null>(null)
  const mountedRef = useRef(true)
  const onReadRef = useRef(onRead)

  useEffect(() => {
    onReadRef.current = onRead
  })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const cancelActiveProblemsCheck = useCallback(() => {
    const active = problemsRequestRef.current
    if (active) {
      problemsRequestRef.current = null
      cancelMcpServerProblems(active.host, active.requestId)
    }
  }, [])

  const readList = useCallback((): Promise<boolean> => {
    const current = ++generation.current
    return Promise.allSettled([
      readMcpServerList(host),
      withChecks ? discoverMcpServers(host) : null
    ]).then(([listed, looked]) => {
      const failure =
        listed.status === 'rejected' ? listed : looked.status === 'rejected' ? looked : null
      const landed = mountedRef.current && generation.current === current
      if (landed) {
        if (listed.status === 'fulfilled') {
          setReadHostId(hostId)
        }
        // The half that failed keeps the rows it last had, beside the reason.
        setState((prev) => ({
          list: listed.status === 'fulfilled' ? listed.value : prev.list,
          discovered:
            looked.status === 'fulfilled' ? (looked.value ?? prev.discovered) : prev.discovered,
          problems:
            listed.status === 'fulfilled'
              ? pruneStaleProblems(prev.list, listed.value, prev.problems)
              : prev.problems,
          error: failure ? botToolErrorMessage(failure.reason) : null
        }))
      }
      if (mountedRef.current) {
        onReadRef.current?.({ listed, looked, landed })
      }
      return failure === null
    })
  }, [host, hostId, setState, withChecks])

  const reload = useCallback(() => {
    void readList()
  }, [readList])

  const checkProblems = useCallback(
    async (ids?: readonly string[]): Promise<Record<string, BotToolProblem> | null> => {
      cancelActiveProblemsCheck()
      const requestId = newMcpProblemsRequestId()
      problemsRequestRef.current = { host, requestId }
      setCheckingProblems(true)
      return readMcpServerProblems(host, {
        ...(ids ? { ids } : {}),
        requestId
      })
        .then((found) => {
          if (mountedRef.current && problemsRequestRef.current?.requestId === requestId) {
            problemsRequestRef.current = null
            setState((prev) => {
              if (!ids) {
                return { ...prev, problems: found }
              }
              const nextProblems = { ...prev.problems }
              for (const id of ids) {
                if (found[id]) {
                  nextProblems[id] = found[id]
                } else {
                  delete nextProblems[id]
                }
              }
              return { ...prev, problems: nextProblems }
            })
            return found
          }
          return null
        })
        .catch(() => {
          // A check that can't run leaves the rows as the list says them.
          return null
        })
        .finally(() => {
          if (mountedRef.current && problemsRequestRef.current?.requestId === requestId) {
            problemsRequestRef.current = null
          }
          if (mountedRef.current && problemsRequestRef.current === null) {
            setCheckingProblems(false)
          }
        })
    },
    [cancelActiveProblemsCheck, host, setState]
  )

  const refresh = useCallback(() => {
    setRefreshing(true)
    const tasks: Promise<unknown>[] = [readList()]
    if (withChecks) {
      tasks.push(checkProblems())
    }
    void Promise.all(tasks).finally(() => {
      if (mountedRef.current) {
        setRefreshing(false)
      }
    })
  }, [checkProblems, readList, withChecks])

  useEffect(() => {
    reload()
    return onMcpServersChanged(reload, hostId)
  }, [hostId, reload])

  useEffect(() => {
    if (!withChecks) {
      return
    }
    void checkProblems()
    return () => {
      cancelActiveProblemsCheck()
      setCheckingProblems(false)
    }
  }, [cancelActiveProblemsCheck, checkProblems, withChecks])

  return {
    ...state,
    upToDate: readHostId === hostId,
    refreshing,
    checkingProblems,
    reload,
    refresh,
    checkProblems
  }
}

/** One target object per host, so effects keyed by it run once per host, not once per render. */
export function useStableMcpTarget(target: RuntimeClientTarget): RuntimeClientTarget {
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  return useMemo(
    () => (environmentId === null ? { kind: 'local' } : { kind: 'environment', environmentId }),
    [environmentId]
  )
}
