import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextKnotportCloudSession,
  getKnotportCloudAuthConfig,
  getKnotportPushGatewayUrl,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  KNOTPORT_CLOUD_API_URL: 'http://127.0.0.1:8787',
  KNOTPORT_CLOUD_CLIENT_ID: 'local-client',
  KNOTPORT_CLOUD_DEV_AUTH: '1',
  KNOTPORT_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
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
    expect(getKnotportCloudAuthConfig({})).toMatchObject({ configured: false })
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
      expect(getKnotportCloudAuthConfig(env, true, true).configured).toBe(false)
      for (const channel of ['stable', 'rc']) {
        vi.stubGlobal('KNOTPORT_BUILD_IDENTITY', channel)
        expect(getKnotportCloudAuthConfig({}, true, false).configured).toBe(false)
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
    ).toMatchObject({ configured: false })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('knotport.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isKnotportCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getKnotportCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})
