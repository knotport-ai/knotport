import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction
} from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useMountedRef } from '@/hooks/useMountedRef'
import { unwrapRuntimeRpcResult } from '@/runtime/rpc/calls/runtime-rpc-result'
import { extractRuntimeTransportDiagnostics } from '@/runtime/hosts/connections/runtime-status-probe-diagnostics'
import { useAppStore } from '@/store/index'
import {
  isListedRemoteServer,
  isWslHostRuntimeEnvironment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { evaluateHostDetails, type RuntimeHostDetails } from './runtime-environment-host-details'

type RuntimeEnvironmentCatalog = {
  environments: PublicKnownRuntimeEnvironment[]
  isLoading: boolean
  loadFailed: boolean
  /** Whether the list is known: not from mount until a read answers, and not again after a refusal. */
  known: boolean
  /**
   * Whether "no WSL hosts" can be said: the list is known and this page's newest answer lists none either.
   * The store also takes another page's late answer, which can empty it after this page's newer one.
   */
  wslHostsKnown: boolean
  detailsByEnvironmentId: Record<string, RuntimeHostDetails>
  setDetailsByEnvironmentId: Dispatch<SetStateAction<Record<string, RuntimeHostDetails>>>
  mountedRef: MutableRefObject<boolean>
  loadEnvironments: (verified?: {
    environmentId: string
    runtimeStatus: RuntimeStatus
  }) => Promise<void>
}

// Retain failed probes across Settings remounts to avoid flashing Checking during re-probes.
const lastSettledDetails = new Map<string, RuntimeHostDetails>()

// Cache only failures; Connected must come from live store state.
function isCacheableDetails(details: RuntimeHostDetails): boolean {
  return details.status === 'error' && details.remoteControl?.state !== 'ready'
}

export function forgetCachedRuntimeHostDetails(environmentId: string): void {
  lastSettledDetails.delete(environmentId)
}

export function useRuntimeEnvironmentCatalog(): RuntimeEnvironmentCatalog {
  const savedEnvironments = useAppStore((state) => state.runtimeEnvironments)
  const environments = useMemo(
    () => savedEnvironments.filter(isListedRemoteServer),
    [savedEnvironments]
  )
  const [isLoading, setIsLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [known, setKnown] = useState(false)
  const [answeredWslHost, setAnsweredWslHost] = useState(false)
  const [detailsByEnvironmentId, setDetailsByEnvironmentId] = useState<
    Record<string, RuntimeHostDetails>
  >(() => Object.fromEntries(lastSettledDetails))
  useEffect(() => {
    for (const environmentId of lastSettledDetails.keys()) {
      if (!(environmentId in detailsByEnvironmentId)) {
        lastSettledDetails.delete(environmentId)
      }
    }
    for (const [environmentId, details] of Object.entries(detailsByEnvironmentId)) {
      if (isCacheableDetails(details)) {
        lastSettledDetails.set(environmentId, details)
      } else {
        lastSettledDetails.delete(environmentId)
      }
    }
  }, [detailsByEnvironmentId])
  const mountedRef = useMountedRef()
  const environmentsCountRef = useRef(0)
  useEffect(() => {
    environmentsCountRef.current = environments.length
  }, [environments.length])

  // Every read counts; only the newest one speaks for the screen and the log, so a slow older answer
  // or refusal can't undo a newer one. Each step after an await checks again. An older answer still
  // reaches the store in the order it lands, as the store's other readers expect; if a newer answer
  // was already there, the list on screen is now older than it, so it is no longer known.
  const latestRead = useRef(0)
  const knownRead = useRef(0)

  const load = useCallback(
    async (
      verified: { environmentId: string; runtimeStatus: RuntimeStatus } | undefined,
      force: boolean
    ): Promise<void> => {
      const read = ++latestRead.current
      const newest = (): boolean => read === latestRead.current
      const shown = (): boolean => newest() && mountedRef.current
      if (mountedRef.current) {
        setIsLoading(true)
      }
      try {
        const nextEnvironments = await window.api.runtimeEnvironments.list()
        const visibleEnvironments = nextEnvironments.filter(isListedRemoteServer)
        // Prune removed servers from store status so they cannot linger in sidebar pickers.
        useAppStore.getState().setRuntimeEnvironments(nextEnvironments)
        if (!newest()) {
          if (read < knownRead.current) {
            knownRead.current = 0
            if (mountedRef.current) {
              setKnown(false)
            }
          }
          return
        }
        knownRead.current = read
        if (mountedRef.current) {
          setLoadFailed(false)
          setKnown(true)
          setAnsweredWslHost(nextEnvironments.some(isWslHostRuntimeEnvironment))
        }
        if (verified) {
          await useAppStore.getState().readRuntimeHostStatusSnapshots()
          if (!newest()) {
            return
          }
        }
        if (mountedRef.current) {
          setDetailsByEnvironmentId((current) => {
            const next: Record<string, RuntimeHostDetails> = {}
            for (const environment of visibleEnvironments) {
              next[environment.id] =
                verified?.environmentId === environment.id
                  ? {
                      status: 'ready',
                      runtimeStatus: verified.runtimeStatus,
                      remoteControl: verified.runtimeStatus.remoteControl ?? null,
                      compatibility: evaluateHostDetails(verified.runtimeStatus),
                      error: null
                    }
                  : (current[environment.id] ?? {
                      status: 'loading',
                      runtimeStatus: null,
                      remoteControl: null,
                      compatibility: null,
                      error: null
                    })
            }
            return next
          })
        }
        await Promise.allSettled(
          visibleEnvironments
            .filter((environment) => environment.id !== verified?.environmentId)
            .map(async (environment) => {
              try {
                const response = await window.api.runtimeEnvironments.getStatus({
                  selector: environment.id,
                  timeoutMs: 10_000,
                  ...(force ? { force: true as const } : {})
                })
                const runtimeStatus = unwrapRuntimeRpcResult<RuntimeStatus>(response)
                if (!newest()) {
                  return
                }
                // Publish manual refreshes to sidebar pickers as well as Settings.
                await useAppStore.getState().readRuntimeHostStatusSnapshots()
                if (!shown()) {
                  return
                }
                setDetailsByEnvironmentId((current) => ({
                  ...current,
                  [environment.id]: {
                    status: 'ready',
                    runtimeStatus,
                    remoteControl: runtimeStatus.remoteControl ?? null,
                    compatibility: evaluateHostDetails(runtimeStatus),
                    error: null
                  }
                }))
              } catch (error) {
                // Record null status so sidebar pickers distinguish unreachable from unprobed.
                const remoteControl = extractRuntimeTransportDiagnostics(error)
                if (!newest()) {
                  return
                }
                await useAppStore.getState().readRuntimeHostStatusSnapshots()
                if (!shown()) {
                  return
                }
                setDetailsByEnvironmentId((current) => ({
                  ...current,
                  [environment.id]: {
                    status: 'error',
                    runtimeStatus: null,
                    remoteControl: remoteControl ?? null,
                    compatibility: null,
                    error: error instanceof Error ? error.message : String(error)
                  }
                }))
              }
            })
        )
      } catch (error) {
        if (!newest()) {
          return
        }
        console.error('[runtime-environments] list failed', error)
        knownRead.current = 0
        if (mountedRef.current) {
          setLoadFailed(true)
          setKnown(false)
          if (environmentsCountRef.current > 0) {
            toast.error(translate('emptyState.servers.loadFailed', 'Couldn’t load servers'))
          }
        }
      } finally {
        if (shown()) {
          setIsLoading(false)
        }
      }
    },
    [mountedRef]
  )

  // Every caller but the mount load is a user action, which probes now despite a host's failure backoff.
  const loadEnvironments = useCallback(
    (verified?: { environmentId: string; runtimeStatus: RuntimeStatus }) => load(verified, true),
    [load]
  )

  useEffect(() => {
    void load(undefined, false)
  }, [load])

  return {
    environments,
    isLoading,
    loadFailed,
    known,
    wslHostsKnown: known && !answeredWslHost,
    detailsByEnvironmentId,
    setDetailsByEnvironmentId,
    mountedRef,
    loadEnvironments
  }
}
