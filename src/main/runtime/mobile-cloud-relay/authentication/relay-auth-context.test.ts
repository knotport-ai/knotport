import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getKnotportCloudAuthConfig,
  withRelayGatewayService
} from '../../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { cacheMemoryKnotportCloudSession } from '../../../knotport-profiles/cloud-session/profile-cloud-session-store'
import {
  ensureActiveKnotportProfile,
  writeProfileIndex
} from '../../../knotport-profiles/profile-index-store'
import { getKnotportProfileIndexPath } from '../../../knotport-profiles/profile-storage-paths'
import { saveGatewayServiceKey } from '../../gateway/gateway-service-key-store'
import { readRelayAuthContext } from './relay-auth-context'

describe('readRelayAuthContext', () => {
  const dirs: string[] = []

  function tempUserData(): string {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-relay-auth-context-'))
    dirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enforces server relay.use capability on managed Knotport Gateway without local bypass', async () => {
    const userDataPath = tempUserData()
    const active = ensureActiveKnotportProfile(userDataPath)
    writeProfileIndex(getKnotportProfileIndexPath(userDataPath), {
      ...active.index,
      profiles: active.index.profiles.map((profile) =>
        profile.id === active.profile.id
          ? {
              ...profile,
              kind: 'cloud-linked' as const,
              cloud: {
                userId: 'user-1',
                cloudProfileId: 'profile-1',
                email: 'user@example.com',
                activeOrgId: 'org-42',
                linkedAt: Date.now()
              }
            }
          : profile
      )
    })
    const base = getKnotportCloudAuthConfig({}, true, false)
    if (!base.configured) {
      throw new Error('expected configured auth')
    }
    const authConfig = withRelayGatewayService(base.config, 'knotport', {}, true, false)

    cacheMemoryKnotportCloudSession(
      active.profile.id,
      userDataPath,
      {
        accessToken: 'cloud-secret-access-token',
        refreshToken: 'cloud-secret-refresh-token',
        expiresAt: Date.now() + 30 * 60_000,
        capabilities: { flags: { 'relay.use': false }, refreshedAt: Date.now() },
        identity: { userId: 'user-1', cloudProfileId: 'profile-1' }
      },
      'memory-only'
    )
    const unentitled = await readRelayAuthContext(authConfig, userDataPath)
    expect(unentitled?.relayEntitled).toBe(false)

    cacheMemoryKnotportCloudSession(
      active.profile.id,
      userDataPath,
      {
        accessToken: 'cloud-secret-access-token',
        refreshToken: 'cloud-secret-refresh-token',
        expiresAt: Date.now() + 30 * 60_000,
        capabilities: { flags: { 'relay.use': true }, refreshedAt: Date.now() },
        identity: { userId: 'user-1', cloudProfileId: 'profile-1' }
      },
      'memory-only'
    )
    const entitled = await readRelayAuthContext(authConfig, userDataPath)
    expect(entitled).toEqual({
      identity: { userId: 'user-1', profileId: 'profile-1', organizationId: 'org-42' },
      accessToken: 'cloud-secret-access-token',
      relayEntitled: true
    })
  })

  it('never reads or forwards KnotportCloudSession.accessToken for a custom gateway URL', async () => {
    const userDataPath = tempUserData()
    const active = ensureActiveKnotportProfile(userDataPath)
    writeProfileIndex(getKnotportProfileIndexPath(userDataPath), {
      ...active.index,
      profiles: active.index.profiles.map((profile) =>
        profile.id === active.profile.id
          ? {
              ...profile,
              kind: 'cloud-linked' as const,
              cloud: {
                userId: 'user-1',
                cloudProfileId: 'profile-1',
                email: 'user@example.com',
                linkedAt: Date.now()
              }
            }
          : profile
      )
    })
    cacheMemoryKnotportCloudSession(
      active.profile.id,
      userDataPath,
      {
        accessToken: 'PRIMARY_CLOUD_ACCESS_TOKEN_DO_NOT_LEAK',
        refreshToken: 'PRIMARY_CLOUD_REFRESH_TOKEN_DO_NOT_LEAK',
        expiresAt: Date.now() + 30 * 60_000,
        capabilities: { flags: { 'relay.use': true }, refreshedAt: Date.now() },
        identity: { userId: 'user-1', cloudProfileId: 'profile-1' }
      },
      'memory-only'
    )
    const base = getKnotportCloudAuthConfig({}, true, false)
    if (!base.configured) {
      throw new Error('expected configured auth')
    }
    const customConfig = withRelayGatewayService(
      base.config,
      'https://custom-gateway.example.com',
      {},
      true,
      false
    )

    // Without an operator kgk_ key, custom gateway stays unauthenticated despite active Cloud sign-in.
    expect(await readRelayAuthContext(customConfig, userDataPath)).toBeNull()

    // With an operator kgk_ key saved, only the kgk_ key is returned.
    saveGatewayServiceKey(userDataPath, 'kgk_operator_test_secret_1')
    const customContext = await readRelayAuthContext(customConfig, userDataPath)
    expect(customContext).toEqual({
      identity: {
        userId: 'custom-gateway:https://custom-gateway.example.com',
        profileId: 'custom-gateway:https://custom-gateway.example.com',
        organizationId: ''
      },
      accessToken: 'kgk_operator_test_secret_1',
      relayEntitled: true
    })
  })
})
