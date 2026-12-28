import { useEffect } from 'react'
import App from '../App'
import { I18nProvider } from '../i18n/I18nProvider'
import { WebPairingSecurityNotice } from './pairing/WebPairingSecurityNotice'
import { installWebPreloadApi } from './web-preload-api'
import { applyDocumentAppIcon } from '../app-shell/appearance/document-theme'
import { readCachedAppIcon } from '../app-shell/appearance/theme-preference-cache'
import { applyWindowMaterialToDocument } from '../app-shell/appearance/window-material-runtime'

let preloadInstalled = false

function ensureWebPreloadInstalled(): void {
  if (preloadInstalled) {
    return
  }
  preloadInstalled = true
  installWebPreloadApi()
  // As the desktop renderer does: settings wait for the host, so the first paint takes the last chosen icon.
  applyDocumentAppIcon(readCachedAppIcon())
  // As the desktop renderer does: a shell with native sidebar vibrancy clears the opaque paint over it.
  applyWindowMaterialToDocument()
}

export default function WebAppShell(): React.JSX.Element {
  ensureWebPreloadInstalled()

  useEffect(() => {
    void import('../lib/pane-manager/terminal-rendering/pane-webgl-renderer')
      .then(() => import('../lib/pane-manager/terminal-rendering/terminal-webgl-addon-loader'))
      .then(({ primeTerminalWebglAddon }) => primeTerminalWebglAddon())
      .catch(() => undefined)
  }, [])

  return (
    <I18nProvider>
      <App />
      <WebPairingSecurityNotice />
    </I18nProvider>
  )
}
