import { afterEach, describe, expect, it } from 'vitest'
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
    expect(getKnotportCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://login.cloud.knotport.invalid', clientId: 'knotport-desktop' }
    })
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
        apiBaseUrl: 'https://login.cloud.knotport.invalid',
        authorizeEndpoint: 'https://login.cloud.knotport.invalid/v1/desktop/auth/authorize',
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
