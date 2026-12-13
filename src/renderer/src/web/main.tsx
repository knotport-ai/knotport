import '../assets/main.css'

import { Suspense, useMemo, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import ReactDOM from 'react-dom/client'
import WebConnect from './pairing/WebConnect'
import { TauriLocalDesktopRoot } from './pairing/TauriLocalDesktopRoot'
import { isTauriShellRuntime } from './preload-api/tauri-transport'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import {
  clearPairingInputFromAddressBar,
  decideWebPairingStartup,
  readPairingInputFromLocation
} from './pairing/web-pairing'
import {
  createStoredWebRuntimeEnvironment,
  readStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment
} from './pairing/web-runtime-environment'
import { initWebDeviceKeySupport } from './runtime/security/web-device-key-support'
import { TranslationScopeProvider } from '../i18n/translation-scope-provider'
import { useTranslate } from '@/i18n/use-translate'
import { installOsFileDropCancellationGuard } from '../lib/files/drop/os-file-drop-cancellation-guard'
import { installBodyOverlayAttributes } from '../lib/overlay-interaction/body-overlay-attributes'
import { installAppKeyboardRouter } from '../lib/keyboard/app-keyboard-router'

const disposeOsFileDropGuard = installOsFileDropCancellationGuard()
import.meta.hot?.dispose(disposeOsFileDropGuard)
const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)
installAppKeyboardRouter()
const WebAppShell = lazy(() => import('./WebAppShell'))

export function WebRoot({
  shellComponent = WebAppShell
}: {
  shellComponent?: React.ComponentType
} = {}): React.JSX.Element {
  const isTauri = isTauriShellRuntime()
  const initialPairingInput = useMemo(() => readPairingInputFromLocation(window.location), [])
  // Why: current runtime links carry scope metadata. Runtime-scope offers keep
  // the instant save path; mobile/legacy-unknown offers must be shown/probed.
  const startupDecision = useMemo(() => {
    if (isTauri) {
      return { kind: 'use-stored-environment' as const }
    }
    const decision = decideWebPairingStartup({
      initialPairingInput,
      storedEnvironment: readStoredWebRuntimeEnvironment()
    })
    if (
      decision.kind === 'auto-save-runtime-offer' ||
      decision.kind === 'confirm-replace-saved-server' ||
      (decision.kind === 'show-connect' && decision.initialPairingInput !== null)
    ) {
      clearPairingInputFromAddressBar()
    }
    return decision
  }, [initialPairingInput, isTauri])
  const [hasEnvironment, setHasEnvironment] = useState(() => {
    if (isTauri) {
      return false
    }
    if (startupDecision.kind === 'auto-save-runtime-offer') {
      saveStoredWebRuntimeEnvironment(
        createStoredWebRuntimeEnvironment({
          name: 'Knotport Server',
          offer: startupDecision.offer,
          previousEnvironment: readStoredWebRuntimeEnvironment()
        })
      )
      return true
    }
    return startupDecision.kind === 'use-stored-environment'
  })

  if (isTauri) {
    return <TauriLocalDesktopRoot shell={shellComponent} />
  }

  if (!hasEnvironment) {
    return (
      <WebConnect
        initialPairingInput={
          startupDecision.kind === 'show-connect' ||
          startupDecision.kind === 'confirm-replace-saved-server'
            ? startupDecision.initialPairingInput
            : null
        }
        confirmReplacingSavedServer={startupDecision.kind === 'confirm-replace-saved-server'}
        onConnected={() => setHasEnvironment(true)}
      />
    )
  }

  const Shell = shellComponent
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <Shell />
    </Suspense>
  )
}

function WebRootBoundary(): React.JSX.Element {
  const t = useTranslate()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="web.root"
      surface="web-root"
      title={t('app.recoverableError.webTitle', 'Knotport web hit a renderer error.')}
      description={t(
        'app.recoverableError.webDescription',
        'Retry the web client or reconnect to the paired runtime.'
      )}
    >
      <WebRoot />
    </RecoverableRenderErrorBoundary>
  )
}

// Why await: where a new pairing may be stored depends on what this browser can keep secret.
const rootElement = typeof document !== 'undefined' ? document.getElementById('root') : null
if (rootElement) {
  void initWebDeviceKeySupport()
    .catch((error: unknown) => console.warn('[web] Device key probe failed', error))
    .finally(() => {
      ReactDOM.createRoot(rootElement).render(
        <TranslationScopeProvider>
          <WebRootBoundary />
        </TranslationScopeProvider>
      )
    })
}
