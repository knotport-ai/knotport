import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isKnotportCloudSignInPage } from '../../../shared/knotport-account-server-sign-in'
import { KNOTPORT_CLOUD_SERVICE_ORIGIN } from '../../../shared/network/knotport-cloud-service-origin'
import {
  allowsPlaintextKnotportCloudSession,
  getKnotportCloudAuthConfig,
  getKnotportPushGatewayUrl,
  isKnotportCloudDevAuthEnabled,
  withRelayGatewayService
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  KNOTPORT_CLOUD_API_URL: 'http://127.0.0.1:8787',
  KNOTPORT_CLOUD_CLIENT_ID: 'local-client',
  KNOTPORT_CLOUD_DEV_AUTH: '1',
  KNOTPORT_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

const RELEASE_ENDPOINTS = [
  'apiBaseUrl',
  'authorizeEndpoint',
  'sessionEndpoint',
  'refreshEndpoint',
  'capabilitiesEndpoint',
  'profileEndpoint',
  'orgEndpoint',
  'logoutEndpoint',
  'relayTokenEndpoint',
  'connectorTokenEndpoint'
] as const

// A release build must reach a public HTTPS service: no placeholder, local or IP-literal host.
function expectPublicHttpsService(value: string): void {
  const url = new URL(value)
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  expect(url.protocol).toBe('https:')
  expect(url.username + url.password).toBe('')
  expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
  expect(host).not.toMatch(/^\d+(\.\d+){3}$/)
  expect(host).not.toMatch(/(^|\.)(invalid|localhost|local|test|example|internal|home\.arpa)$/)
}

function expectReleaseService(state: ReturnType<typeof getKnotportCloudAuthConfig>): void {
  if (!state.configured) {
    throw new Error(`Release build has no Knotport Cloud service: ${state.setupMessage}`)
  }
  for (const key of RELEASE_ENDPOINTS) {
    expectPublicHttpsService(state.config[key])
    expect(new URL(state.config[key]).origin).toBe(KNOTPORT_CLOUD_SERVICE_ORIGIN)
  }
  expect(state.config).toMatchObject({
    apiBaseUrl: KNOTPORT_CLOUD_SERVICE_ORIGIN,
    authorizeEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/authorize`,
    sessionEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/session`,
    refreshEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/refresh`,
    logoutEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/logout`,
    capabilitiesEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/capabilities`,
    clientId: 'knotport-desktop'
  })
}

describe('Knotport cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isKnotportCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextKnotportCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getKnotportCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'Knotport Cloud sign-in is not configured for this build.'
    })
    expect(getKnotportPushGatewayUrl({ KNOTPORT_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://push.cloud.knotport.invalid'
    )
    expectReleaseService(getKnotportCloudAuthConfig({}))
  })

  it('gives every release build the committed public HTTPS service', () => {
    expect(new URL(KNOTPORT_CLOUD_SERVICE_ORIGIN).origin).toBe(KNOTPORT_CLOUD_SERVICE_ORIGIN)
    expectPublicHttpsService(KNOTPORT_CLOUD_SERVICE_ORIGIN)
    expect(isKnotportCloudSignInPage(`${KNOTPORT_CLOUD_SERVICE_ORIGIN}/sign-in/app`)).toBe(true)
    expect(isKnotportCloudSignInPage('https://login.cloud.knotport.invalid/sign-in/app')).toBe(
      false
    )

    expectReleaseService(getKnotportCloudAuthConfig({}, true, false))
    expectReleaseService(getKnotportCloudAuthConfig({}, true, true))
    try {
      for (const channel of ['stable', 'rc']) {
        vi.stubGlobal('KNOTPORT_BUILD_IDENTITY', channel)
        vi.stubGlobal('KNOTPORT_LOCAL_REVIEW_ORIGIN', 'http://127.0.0.1:8080')
        expectReleaseService(getKnotportCloudAuthConfig({}, true, false))
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps HTTPS test overrides in an unmanaged packaged host', () => {
    expect(
      getKnotportCloudAuthConfig(
        { KNOTPORT_CLOUD_API_URL: 'https://staging.example.org' },
        true,
        false
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://staging.example.org',
        refreshEndpoint: 'https://staging.example.org/v1/desktop/auth/refresh'
      }
    })
  })

  it('keeps relayTokenEndpoint pinned to apiBaseUrl even when a relay or custom gateway URL is configured', () => {
    const none = getKnotportCloudAuthConfig({}, true, false)
    const named = getKnotportCloudAuthConfig(
      { KNOTPORT_RELAY_URL: 'https://relay.example.org' },
      true,
      false
    )
    const crossOriginTokenOverride = getKnotportCloudAuthConfig(
      {
        KNOTPORT_RELAY_URL: 'https://relay.example.org',
        KNOTPORT_CLOUD_RELAY_TOKEN_URL: 'https://tokens.example.org/v1/desktop/auth/relay-token'
      },
      true,
      false
    )
    const sameOriginTokenOverride = getKnotportCloudAuthConfig(
      {
        KNOTPORT_CLOUD_API_URL: 'https://staging.example.org',
        KNOTPORT_CLOUD_RELAY_TOKEN_URL: 'https://staging.example.org/custom/relay-token'
      },
      true,
      false
    )
    const managed = getKnotportCloudAuthConfig(
      { KNOTPORT_RELAY_URL: 'https://relay.example.org' },
      true,
      true
    )
    if (
      !none.configured ||
      !named.configured ||
      !crossOriginTokenOverride.configured ||
      !sameOriginTokenOverride.configured ||
      !managed.configured
    ) {
      throw new Error('expected configured builds')
    }
    // No gateway is built in: without a name the director stays a host that never resolves.
    expect(none.config.relayGatewayConfigured).toBe(false)
    expect(new URL(none.config.relayDirectorUrl).hostname).toMatch(/\.invalid$/)
    expect(named.config).toMatchObject({
      relayGatewayConfigured: true,
      relayGatewayMode: 'knotport',
      relayDirectorUrl: 'https://relay.example.org',
      relayTokenEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`,
      refreshEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/refresh`
    })
    // Cross-origin relayTokenEndpoint overrides are rejected so accessToken never leaves apiBaseUrl.
    expect(crossOriginTokenOverride.config.relayTokenEndpoint).toBe(
      `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`
    )
    expect(sameOriginTokenOverride.config.relayTokenEndpoint).toBe(
      'https://staging.example.org/custom/relay-token'
    )
    expect(managed.config.relayGatewayConfigured).toBe(false)

    const official = withRelayGatewayService(none.config, 'knotport', {}, true, false)
    expect(official).toMatchObject({
      relayDirectorUrl: 'https://relay.knotport.com',
      relayTokenEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`,
      relayGatewayConfigured: true,
      relayGatewayMode: 'knotport'
    })

    const custom = withRelayGatewayService(
      none.config,
      'https://custom-gateway.example.com',
      {},
      true,
      false
    )
    expect(custom).toMatchObject({
      relayDirectorUrl: 'https://custom-gateway.example.com',
      relayTokenEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`,
      relayGatewayConfigured: true,
      relayGatewayMode: 'custom'
    })
  })

  it('never opens a reserved placeholder host', () => {
    for (const host of ['login.cloud.knotport.invalid', 'INVALID', 'test.invalid.']) {
      expect(
        getKnotportCloudAuthConfig({ KNOTPORT_CLOUD_API_URL: `https://${host}` }, true, false)
          .configured
      ).toBe(false)
    }
    expect(
      getKnotportCloudAuthConfig(
        {
          KNOTPORT_CLOUD_API_URL: 'https://cloud.example.org',
          KNOTPORT_CLOUD_AUTHORIZE_URL: 'https://test.invalid'
        },
        true,
        false
      )
    ).toMatchObject({
      config: { authorizeEndpoint: 'https://cloud.example.org/v1/desktop/auth/authorize' }
    })
  })

  it('pins the local review flow to one origin and excludes release and managed builds', () => {
    const env = { ...DEV_OVERRIDES, KNOTPORT_CLOUD_AUTHORIZE_URL: 'https://other.example.org' }
    try {
      for (const bad of [
        'http://other.example.org:8080',
        'http://127.0.0.1:8080/path',
        'http://test@127.0.0.1:8080'
      ]) {
        vi.stubGlobal('KNOTPORT_LOCAL_REVIEW_ORIGIN', bad)
        expect(getKnotportCloudAuthConfig({}, true, false).configured).toBe(false)
      }
      const origin = 'http://127.0.0.1:8080'
      vi.stubGlobal('KNOTPORT_LOCAL_REVIEW_ORIGIN', origin)
      expect(getKnotportCloudAuthConfig(env, true, false)).toMatchObject({
        configured: true,
        config: {
          apiBaseUrl: origin,
          clientId: 'knotport-desktop',
          authorizeEndpoint: `${origin}/v1/desktop/auth/authorize`,
          sessionEndpoint: `${origin}/v1/desktop/auth/session`,
          refreshEndpoint: `${origin}/v1/desktop/auth/refresh`
        }
      })
      expectReleaseService(getKnotportCloudAuthConfig(env, true, true))
      for (const channel of ['stable', 'rc']) {
        vi.stubGlobal('KNOTPORT_BUILD_IDENTITY', channel)
        expectReleaseService(getKnotportCloudAuthConfig({}, true, false))
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isKnotportCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextKnotportCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getKnotportCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getKnotportCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores KNOTPORT_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getKnotportCloudAuthConfig(
        {
          KNOTPORT_CLOUD_API_URL: 'https://spoofed.example.com',
          KNOTPORT_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: KNOTPORT_CLOUD_SERVICE_ORIGIN,
        authorizeEndpoint: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/authorize`,
        clientId: 'knotport-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('knotport.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isKnotportCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getKnotportCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})
