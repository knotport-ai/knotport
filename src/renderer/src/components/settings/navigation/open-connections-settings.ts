import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

/** Opens Settings › Connections on `hostScope`: every shared account and server, and who uses each. */
export function openConnectionsSettings(hostScope: RuntimeClientTarget): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({ pane: 'integrations', repoId: null, hostScope })
  openSettingsPage()
}
