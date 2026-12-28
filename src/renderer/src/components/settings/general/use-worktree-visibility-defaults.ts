import { useEffect } from 'react'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useAppStore } from '@/store'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import {
  getRuntimeTargetHostId,
  runtimeTargetEnvironmentId,
  runtimeTargetForOwnerEnvironment
} from '@/runtime/rpc/targets/runtime-client-target'
import { isConnectedRuntimeHostState } from '../../../../../shared/remote-runtime/host-status/runtime-host-connection-state'
import type { WorktreeVisibilityDefaults } from '../../../../../shared/repository/repo-types'
import type { WorktreeVisibilitySnapshot } from '@/store/slices/settings/worktree-visibility-owner-settings'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'

const snapshots = createAsyncCache<WorktreeVisibilitySnapshot | null>()

export function useWorktreeVisibilityDefaults(scope: SettingsHostScope): {
  loading: boolean
  /** The host never answered; distinct from null defaults, which mean an older host. */
  unavailable: boolean
  defaults: WorktreeVisibilityDefaults | undefined
  sourceDefaultsSupported: boolean
} {
  const ownerHostId = getRuntimeTargetHostId(scope.target)
  const environmentId = runtimeTargetEnvironmentId(scope.target)
  const load = useAppStore((state) => state.loadWorktreeVisibilityDefaults)
  const defaults = useAppStore((state) => state.worktreeVisibilityDefaultsByHost[ownerHostId])
  const connected = useRuntimeHostStatusSelector(environmentId, (entry) =>
    isConnectedRuntimeHostState(runtimeHostConnectionStateForEntry(entry))
  )
  const [loaded, setLoaded] = useCachedState(snapshots, { host: ownerHostId }, null)
  const { available } = scope
  useEffect(() => {
    if (!available) {
      return
    }
    let current = true
    void load(runtimeTargetForOwnerEnvironment(environmentId)).then((snapshot) => {
      if (current) {
        // A failed reload (e.g. a reconnect flap) keeps the controls that already loaded.
        setLoaded((prev) => (snapshot.defaults === undefined && prev ? prev : snapshot))
      }
    })
    return () => {
      current = false
    }
  }, [available, connected, environmentId, load, setLoaded])

  const snapshot = available ? loaded : null
  return {
    loading: available && !snapshot,
    unavailable: snapshot?.defaults === undefined,
    defaults: snapshot?.defaults ? (defaults ?? snapshot.defaults) : undefined,
    sourceDefaultsSupported: snapshot?.sourceDefaultsSupported ?? false
  }
}
