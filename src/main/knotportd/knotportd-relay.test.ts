import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { LAZY_MOBILE_CHANNELS } from '../ipc/register-lazy-mobile-handlers'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { saveGatewayServiceKey } from '../runtime/gateway/gateway-service-key-store'
import type { RelayHost, RelayHostOptions } from '../runtime/mobile-cloud-relay/relay-host-install'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { MAX_RELAY_MESSAGE_BYTES } from '../runtime/rpc/transports/relay-transport'
import { DesktopIpcHost } from './desktop-host/desktop-ipc-host'
import {
  MOBILE_CHANNELS,
  registerKnotportdDesktopMobileChannels
} from './desktop-host/knotportd-desktop-mobile'
import { createKnotportdRelay } from './knotportd-relay'

describe('knotportd relay and desktop mobile channel parity', () => {
  const dirs: string[] = []

  afterEach(() => {
    installFakeAppEnvironment()
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aligns MAX_RELAY_MESSAGE_BYTES with knotport-gateway 1 MiB + 64 KiB E2EE frame cap', () => {
    expect(MAX_RELAY_MESSAGE_BYTES).toBe(1024 * 1024 + 64 * 1024)
  })

  it('wires gatewayServiceUrl and settings/key change notifications into createKnotportdRelay', () => {
    const userData = mkdtempSync(join(tmpdir(), 'knotportd-relay-test-'))
    dirs.push(userData)
    installFakeAppEnvironment({ getPath: () => userData, getVersion: () => '0.1.7' })

    let currentUrl: string | null | undefined = 'knotport'
    const listeners = new Set<(updates: Partial<GlobalSettings>) => void>()
    const store = {
      getSettings: () => ({ mobileGatewayServiceUrl: currentUrl }),
      onSettingsChanged: (listener: (updates: Partial<GlobalSettings>) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }
    }

    let capturedOptions: RelayHostOptions | null = null
    const gatewayServiceChanged = vi.fn()
    const fence = vi.fn()
    const stop = vi.fn()
    const fakeHost: RelayHost = {
      accountChanged: vi.fn(),
      signOutStarted: vi.fn(),
      fence,
      ensureLive: vi.fn(),
      gatewayServiceChanged,
      stop
    }

    const cleanups: BackendServiceCleanup[] = []
    const relay = createKnotportdRelay((cleanup) => cleanups.push(cleanup), {
      store,
      install: (options) => {
        capturedOptions = options
        return fakeHost
      }
    })

    const rpc = new KnotportRuntimeRpcServer({
      runtime: new KnotportRuntimeService(),
      userDataPath: userData,
      enableWebSocket: false
    })
    relay.start(rpc)
    expect(capturedOptions).not.toBeNull()
    expect(capturedOptions!.gatewayServiceUrl?.()).toBe('knotport')
    expect(relay.gatewayServiceUrl?.()).toBe('knotport')

    currentUrl = 'https://custom-gateway.example.com'
    for (const listener of listeners) {
      listener({ mobileGatewayServiceUrl: currentUrl })
    }
    expect(gatewayServiceChanged).toHaveBeenCalledTimes(1)
    expect(capturedOptions!.gatewayServiceUrl?.()).toBe('https://custom-gateway.example.com')

    // Unrelated setting changes do not restart the relay.
    for (const listener of listeners) {
      listener({ machineName: 'dev-box' })
    }
    expect(gatewayServiceChanged).toHaveBeenCalledTimes(1)

    // Updating the operator gateway key notifies the relay host to reconnect.
    saveGatewayServiceKey(userData, 'kgk_operator_key_abc123')
    expect(gatewayServiceChanged).toHaveBeenCalledTimes(2)

    for (const cleanup of cleanups) {
      void cleanup({ failed: false })
    }
    expect(fence).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(listeners.size).toBe(0)
  })

  it('serves mobile:gatewayServiceAccount and gateway key channels on knotportd DesktopIpcHost', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'knotportd-mobile-ipc-'))
    dirs.push(userData)
    installFakeAppEnvironment({ getPath: () => userData, isPackaged: () => false })

    for (const channel of [
      'mobile:gatewayServiceAccount',
      'mobile:requestGatewayAllowance',
      'mobile:gatewayServiceAvailability',
      'mobile:setGatewayServiceKey',
      'mobile:hasGatewayServiceKey'
    ] as const) {
      expect(LAZY_MOBILE_CHANNELS).toContain(channel)
      expect(MOBILE_CHANNELS).toContain(channel)
    }

    const host = new DesktopIpcHost()
    let configuredUrl: string | null = null
    const rpc = new KnotportRuntimeRpcServer({
      runtime: new KnotportRuntimeService(),
      userDataPath: userData,
      enableWebSocket: false
    })
    registerKnotportdDesktopMobileChannels(host, rpc, {
      status: () => ({ status: 'standby' }),
      gatewayServiceUrl: () => configuredUrl
    })

    expect(await host.invoke('mobile:gatewayServiceAccount', [])).toEqual({
      ok: false,
      reason: 'off'
    })

    expect(await host.invoke('mobile:requestGatewayAllowance', [])).toEqual({
      ok: false,
      reason: 'off'
    })
    expect(await host.invoke('mobile:gatewayServiceAvailability', [])).toBe('not-available')

    configuredUrl = 'https://custom-gateway.example.com'
    expect(await host.invoke('mobile:gatewayServiceAccount', [])).toEqual({
      ok: false,
      reason: 'gateway-unauthorized'
    })

    expect(
      await host.invoke('mobile:setGatewayServiceKey', [{ key: 'kgk_tauri_host_key_1' }])
    ).toEqual({ saved: true, hasKey: true })
    expect(await host.invoke('mobile:hasGatewayServiceKey', [])).toEqual({ hasKey: true })
  })
})
