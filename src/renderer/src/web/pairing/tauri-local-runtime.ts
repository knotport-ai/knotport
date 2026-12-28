import { translate } from '@/i18n/i18n'
import {
  getTauriRuntimeGlobal,
  type TauriLocalRuntimeBootstrap
} from '../preload-api/tauri-transport'
import { parseWebPairingInput, type WebPairingOffer } from './web-pairing'
import {
  createStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment,
  type StoredWebRuntimeEnvironment
} from './web-runtime-environment'
import {
  closeActiveRuntimeClients,
  manuallyDisconnectedEnvironmentIds,
  webRuntimeState
} from '../runtime/client/web-runtime-session'
import { setTauriLocalEnvironmentId } from '../preload-api/tauri-native-shell'

type TauriInvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>

type TauriInvokeWindow = {
  __TAURI__?: {
    core?: {
      invoke?: TauriInvokeFn
    }
  }
}

export type TauriLocalRuntimeErrorCode =
  | 'bridge-unavailable'
  | 'bridge-timeout'
  | 'invalid-loopback'

export type TauriLocalRuntimeBootstrapResult =
  | {
      kind: 'ready'
      environment: StoredWebRuntimeEnvironment
      bootstrap: TauriLocalRuntimeBootstrap
    }
  | { kind: 'disabled' }
  | { kind: 'error'; code?: TauriLocalRuntimeErrorCode; message: string }

function normalizeLoopbackWsEndpoint(endpoint: string): string {
  if (endpoint.startsWith('http://')) {
    return `ws://${endpoint.slice('http://'.length)}`
  }
  if (endpoint.startsWith('https://')) {
    return `wss://${endpoint.slice('https://'.length)}`
  }
  return endpoint
}

function readTauriInvoke(candidate?: unknown): TauriInvokeFn | null {
  const target =
    candidate !== null && typeof candidate === 'object'
      ? (candidate as TauriInvokeWindow)
      : typeof window !== 'undefined'
        ? (window as unknown as TauriInvokeWindow)
        : null
  const invoke = target?.__TAURI__?.core?.invoke
  return typeof invoke === 'function' ? invoke : null
}

async function waitForTauriInvoke(
  candidate?: unknown,
  timeoutMs = 5_000
): Promise<TauriInvokeFn | null> {
  const immediate = readTauriInvoke(candidate)
  if (immediate) {
    return immediate
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 15))
    const next = readTauriInvoke(candidate)
    if (next) {
      return next
    }
  }
  return null
}

function resolveOfferFromBootstrap(bootstrap: TauriLocalRuntimeBootstrap): WebPairingOffer | null {
  if (bootstrap.pairingUrl) {
    const parsed = parseWebPairingInput(bootstrap.pairingUrl)
    if (parsed) {
      return {
        ...parsed,
        endpoint: bootstrap.wsUrl ? normalizeLoopbackWsEndpoint(bootstrap.wsUrl) : parsed.endpoint,
        scope: 'runtime'
      }
    }
  }
  if (bootstrap.wsUrl && bootstrap.authToken && bootstrap.publicKeyB64) {
    return {
      v: 2,
      endpoint: normalizeLoopbackWsEndpoint(bootstrap.wsUrl),
      deviceToken: bootstrap.authToken,
      publicKeyB64: bootstrap.publicKeyB64,
      ...(bootstrap.pairedDeviceId ? { pairedDeviceId: bootstrap.pairedDeviceId } : {}),
      scope: 'runtime'
    }
  }
  return null
}

export function createLocalDesktopEnvironmentFromBootstrap(
  bootstrap: TauriLocalRuntimeBootstrap
): StoredWebRuntimeEnvironment | null {
  const offer = resolveOfferFromBootstrap(bootstrap)
  if (!offer) {
    return null
  }
  const created = createStoredWebRuntimeEnvironment({
    name: bootstrap.hostName?.trim() || 'Local Mac',
    offer,
    previousEnvironment: null
  })
  return {
    ...created,
    // Keep per-launch ephemeral loopback credentials strictly in memory, never in localStorage.
    sessionOnly: true,
    runtimeId: bootstrap.runtimeId ?? created.runtimeId
  }
}

export function isTauriLocalRuntimeDisabled(candidate?: unknown): boolean {
  const runtime = getTauriRuntimeGlobal(candidate)
  return runtime?.localRuntime?.enabled === false
}

export async function bootstrapTauriLocalDesktopEnvironment(
  options: {
    restart?: boolean
    candidate?: unknown
  } = {}
): Promise<TauriLocalRuntimeBootstrapResult> {
  const runtime = getTauriRuntimeGlobal(options.candidate)
  if (!runtime) {
    return {
      kind: 'error',
      code: 'bridge-unavailable',
      message: translate('desktop.bridgeUnavailable', 'Tauri runtime bridge is unavailable.')
    }
  }

  if (runtime.localRuntime?.enabled === false) {
    return { kind: 'disabled' }
  }

  // Allow direct pre-injected localRuntime credentials (e.g. tests or custom hosts).
  if (
    !options.restart &&
    runtime.localRuntime &&
    (runtime.localRuntime.pairingUrl ||
      (runtime.localRuntime.wsUrl &&
        runtime.localRuntime.authToken &&
        runtime.localRuntime.publicKeyB64))
  ) {
    const injected: TauriLocalRuntimeBootstrap = {
      status: 'ready',
      mode: 'local-desktop',
      hostName: runtime.localRuntime.hostName ?? 'Local Mac',
      wsUrl: runtime.localRuntime.wsUrl ?? null,
      httpUrl: runtime.localRuntime.httpUrl ?? null,
      authToken: runtime.localRuntime.authToken ?? null,
      pairingUrl: runtime.localRuntime.pairingUrl ?? null,
      publicKeyB64: runtime.localRuntime.publicKeyB64 ?? null,
      pairedDeviceId: runtime.localRuntime.pairedDeviceId ?? null,
      runtimeId: runtime.localRuntime.runtimeId ?? null,
      userDataPath: runtime.localRuntime.userDataPath ?? null,
      pid: runtime.localRuntime.pid ?? null,
      error: null
    }
    const environment = createLocalDesktopEnvironmentFromBootstrap(injected)
    if (environment) {
      activateLocalDesktopEnvironment(environment)
      return { kind: 'ready', environment, bootstrap: injected }
    }
  }

  const invoke = await waitForTauriInvoke(options.candidate)
  if (!invoke) {
    return {
      kind: 'error',
      code: 'bridge-timeout',
      message: translate(
        'desktop.bridgeTimeout',
        'Tauri IPC bridge (__TAURI__.core) did not initialize in time.'
      )
    }
  }

  let bootstrap: TauriLocalRuntimeBootstrap
  try {
    const command = options.restart ? 'local_runtime_restart' : 'local_runtime_bootstrap'
    bootstrap = await invoke<TauriLocalRuntimeBootstrap>(command)
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : String(err)
    }
  }

  if (bootstrap.status === 'disabled') {
    return { kind: 'disabled' }
  }

  if (bootstrap.status !== 'ready') {
    return {
      kind: 'error',
      message: bootstrap.error || 'Could not start the local Knotport runtime.'
    }
  }

  const environment = createLocalDesktopEnvironmentFromBootstrap(bootstrap)
  if (!environment) {
    return {
      kind: 'error',
      code: 'invalid-loopback',
      message: translate(
        'desktop.invalidLoopback',
        'Local Knotport runtime reported ready without valid loopback credentials.'
      )
    }
  }

  activateLocalDesktopEnvironment(environment)
  return { kind: 'ready', environment, bootstrap }
}

function activateLocalDesktopEnvironment(environment: StoredWebRuntimeEnvironment): void {
  closeActiveRuntimeClients()
  manuallyDisconnectedEnvironmentIds.clear()
  saveStoredWebRuntimeEnvironment(environment)
  webRuntimeState.activeEnvironment = environment
  setTauriLocalEnvironmentId(environment.id)
}
