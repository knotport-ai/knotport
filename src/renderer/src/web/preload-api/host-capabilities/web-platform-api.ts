import type { PreloadApi } from '../../../../../preload/api-types'
import { getTauriRuntimeGlobal } from '../tauri-transport'
import { getBrowserPlatform } from '../web-storage'

export function createWebPlatformApi(): Partial<PreloadApi> {
  return {
    platform: {
      get: () => {
        const tauri = getTauriRuntimeGlobal(globalThis)
        const vibrantSidebar = Boolean(tauri?.overlayTitlebar && !tauri.simpleChrome)
        return {
          platform: getBrowserPlatform(),
          osRelease: '',
          arch: '',
          shell: '',
          displayServer: null,
          windowMaterial: 'off',
          sidebarVibrancy: vibrantSidebar,
          ...(tauri ? { browserBackend: 'external-chromium' as const } : {})
        }
      }
    }
  }
}
