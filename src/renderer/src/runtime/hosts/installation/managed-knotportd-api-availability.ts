import type { ManagedKnotportdPreloadApi } from '../../../../../preload/api/runtime/managed-knotportd-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Web fallback stubs cannot manage SSH hosts. */
export function getManagedKnotportdApi(): ManagedKnotportdPreloadApi | undefined {
  return isWebClientLocation() ? undefined : window.api.runtimeEnvironments.managedKnotportd
}
