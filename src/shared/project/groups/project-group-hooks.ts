import type {
  KnotportHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/knotport-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/knotport-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: KnotportHooks | null
  mayNeedUpdate: boolean
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}
