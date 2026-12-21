import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KnotportRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import { installRelayHost } from './relay-host-install'
import { scopeCustomRelayNetwork } from './relay-network-routes'

const OFFICIAL_RELAY = 'https://official.example.test'
const SELF_HOSTED_RELAY = 'https://self-hosted.example.test'
const { startDial, stop } = vi.hoisted(() => ({ startDial: vi.fn(), stop: vi.fn() }))

vi.mock('../../knotport-profiles/cloud-auth/profile-cloud-auth-config', () => ({
  getKnotportCloudAuthConfig: () => ({
    configured: true,
    config: { relayDirectorUrl: OFFICIAL_RELAY }
  })
}))

vi.mock('../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  onTeamFeatureBlockChanged: () => () => {}
}))

vi.mock('./desktop-relay-service', () => ({
  DesktopRelayService: class {
    constructor(private readonly options: { authConfig: { relayDirectorUrl: string } }) {}
    start(): void {
      startDial(this.options.authConfig.relayDirectorUrl)
    }
    stop = stop
  }
}))

function startHost(relayPreference: Parameters<typeof installRelayHost>[0]['relayPreference']) {
  const setMobileRelayPairingProviderInstaller =
    vi.fn<(ensure: (() => Promise<boolean>) | null) => void>()
  const setMobileRelayPairingProvider = vi.fn()
  const runtimeRpc = {
    setMobileRelayPairingProviderInstaller,
    setMobileRelayPairingProvider
  } as unknown as KnotportRuntimeRpcServer
  const host = installRelayHost({
    runtimeRpc,
    userDataPath: '',
    appVersion: '0.0.0',
    whenNetworkReady: Promise.resolve(),
    isFenced: () => false,
    onStatus: vi.fn(),
    relayPreference
  })
  return {
    host,
    setMobileRelayPairingProvider,
    ensure: setMobileRelayPairingProviderInstaller.mock.calls[0]![0]!
  }
}

describe('desktop relay selection', () => {
  afterEach(() => vi.clearAllMocks())

  it('never installs or dials the official relay when disabled without a custom origin', async () => {
    const runtime = startHost({ disableOfficialMobileRelay: true })
    expect(await runtime.ensure()).toBe(false)
    expect(runtime.setMobileRelayPairingProvider).not.toHaveBeenCalled()
    expect(startDial).not.toHaveBeenCalled()
    runtime.host.stop()
  })

  it('uses the custom HTTPS origin when official relay is disabled', async () => {
    const runtime = startHost({
      disableOfficialMobileRelay: true,
      customMobileRelayUrl: `${SELF_HOSTED_RELAY}/`
    })
    expect(await runtime.ensure()).toBe(true)
    expect(startDial).toHaveBeenCalledExactlyOnceWith(SELF_HOSTED_RELAY)
    runtime.host.stop()
  })

  it('fences a superseded start before it can dial', async () => {
    const runtime = startHost({})
    runtime.host.stop()
    expect(await runtime.ensure()).toBe(false)
    expect(startDial).not.toHaveBeenCalled()
  })

  it('refuses redirects and cross-origin data and control assignments for a custom director', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('{}'))
    const createControlSocket = vi.fn()
    const createDataSocket = vi.fn()
    const token = 'https://auth.example.test/v1/desktop/auth/relay-token'
    const routes = scopeCustomRelayNetwork(
      SELF_HOSTED_RELAY,
      token,
      { createControlSocket, createDataSocket },
      fetch
    )
    await routes.fetch(`${SELF_HOSTED_RELAY}/v1/assign`)
    await routes.fetch(token)
    await expect(routes.fetch(`${OFFICIAL_RELAY}/v1/assign`)).rejects.toThrow('configured origin')
    expect(fetch.mock.calls).toEqual([
      [`${SELF_HOSTED_RELAY}/v1/assign`, { redirect: 'error' }],
      [token, { redirect: 'error' }]
    ])
    expect(() =>
      routes.createControlSocket('wss://official.example.test/control', 'test')
    ).toThrow()
    expect(() => routes.createDataSocket('wss://official.example.test/data')).toThrow()
    expect(createControlSocket).not.toHaveBeenCalled()
    expect(createDataSocket).not.toHaveBeenCalled()
    routes.createDataSocket('wss://self-hosted.example.test/data')
    expect(createDataSocket).toHaveBeenCalledOnce()
  })
})
