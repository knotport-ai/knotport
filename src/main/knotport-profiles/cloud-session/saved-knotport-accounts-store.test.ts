import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import type { Bot } from '../../../shared/bot-types'
import { botHome } from '../../../shared/bots/bot-home-of'
import { botAccountSwitchBlocker } from '../../bots/bot-account-switch-blocker'
import { runAccountProfileUpdate } from '../../people/people-account-ops'
import { peopleSyncClient } from '../../people/people-sync-client'
import { closeTestStores, createStore, testState } from '../../persistence/persistence-test-harness'
import { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type * as ProfileCloudClient from '../cloud-auth/profile-cloud-client'
import { KnotportCloudRequestError } from '../cloud-auth/profile-cloud-client'
import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { beginCloudConnectAttempt } from '../cloud-auth/profile-cloud-connect-attempts'
import { beginKnotportCloudPkceFlow } from '../cloud-auth/profile-cloud-pkce'
import { KnotportAccountService } from '../knotport-account-service'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import { commitExchangedCloudSession } from './profile-cloud-session-commit'
import type { KnotportCloudSessionExchangeResponse } from './profile-cloud-session-exchange'
import { readCloudSession } from './profile-cloud-session-owner'
import { runWithFreshKnotportCloudSession } from './profile-cloud-session-refresh'
import {
  getSavedKnotportAccountSessionPath,
  getSavedKnotportAccountsIndexPath,
  listSavedKnotportAccounts,
  readSavedKnotportAccountSession,
  updateSavedKnotportAccountProfileMetadata
} from './saved-knotport-accounts-store'

const { client } = vi.hoisted(() => ({
  client: {
    revokeKnotportCloudSession: vi.fn(
      async (_config: unknown, _session: { refreshToken: string }) => {}
    )
  }
}))

vi.mock('../cloud-auth/profile-cloud-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfileCloudClient>()),
  revokeKnotportCloudSession: client.revokeKnotportCloudSession
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: revoke is mocked; endpoint URLs are only read where explicitly set.
const stubConfig = {
  apiBaseUrl: 'https://cloud.knotport.test',
  authorizeEndpoint: 'https://cloud.knotport.test/v1/desktop/auth/authorize',
  clientId: 'knotport-desktop',
  scope: 'openid profile email offline_access'
} as KnotportCloudAuthConfig

function exchangeFor(
  userId: string,
  refreshToken: string,
  displayName: string,
  linkedAt: number
): KnotportCloudSessionExchangeResponse {
  return {
    accessToken: `access-${refreshToken}`,
    refreshToken,
    expiresAt: 4_000_000_000_000,
    organizations: [],
    capabilities: { flags: {}, refreshedAt: linkedAt },
    cloud: {
      userId,
      cloudProfileId: `cp-${userId}`,
      email: `${userId}@knotport.test`,
      displayName,
      linkedAt
    }
  }
}

function makeLocalBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-local-1',
    name: 'Local helper',
    hostId: 'local',
    folder: 'local-helper',
    folderWorkspaceId: 'fw-local-helper',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: { appId: 'A1', teamId: 'T1', ownerUserId: 'user-a' },
    linear: null,
    github: { ownerUserId: 'user-a' },
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('saved-knotport-accounts-store and zero-restart account switching', () => {
  let userDataPath = ''
  let profileId = ''
  const prevEnv = {
    apiUrl: process.env.KNOTPORT_CLOUD_API_URL,
    clientId: process.env.KNOTPORT_CLOUD_CLIENT_ID
  }

  beforeEach(() => {
    userDataPath = mkdtempSync(join(tmpdir(), 'knotport-saved-accounts-'))
    process.env.KNOTPORT_CLOUD_API_URL = 'https://cloud.knotport.test'
    process.env.KNOTPORT_CLOUD_CLIENT_ID = 'knotport-desktop'
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`sealed:${value}`),
      decryptString: (cipher) => cipher.toString().slice('sealed:'.length),
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' })
    })
    client.revokeKnotportCloudSession.mockReset()
    client.revokeKnotportCloudSession.mockResolvedValue(undefined)
    profileId = ensureActiveKnotportProfile(userDataPath).profile.id
  })

  afterEach(() => {
    if (prevEnv.apiUrl === undefined) {
      delete process.env.KNOTPORT_CLOUD_API_URL
    } else {
      process.env.KNOTPORT_CLOUD_API_URL = prevEnv.apiUrl
    }
    if (prevEnv.clientId === undefined) {
      delete process.env.KNOTPORT_CLOUD_CLIENT_ID
    } else {
      process.env.KNOTPORT_CLOUD_CLIENT_ID = prevEnv.clientId
    }
    rmSync(userDataPath, { recursive: true, force: true })
  })

  it('never retries an outgoing request using the incoming account session', async () => {
    for (const account of ['b', 'a']) {
      await commitExchangedCloudSession({
        config: stubConfig,
        profileId,
        userDataPath,
        attempt: beginCloudConnectAttempt(),
        exchange: exchangeFor(`user-${account}`, `token-${account}`, account, 100)
      })
    }
    const service = new KnotportAccountService({
      openBrowser: async () => {},
      userDataPath: () => userDataPath
    })
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const usedTokens: string[] = []
    const request = runWithFreshKnotportCloudSession(
      stubConfig,
      ensureActiveKnotportProfile(userDataPath),
      userDataPath,
      async (session) => {
        usedTokens.push(session.accessToken)
        if (usedTokens.length === 1) {
          entered.resolve()
          await release.promise
          throw new KnotportCloudRequestError(401)
        }
      }
    )
    await entered.promise
    const switched = await service.switchKnotportAccount('user-b')
    release.resolve()
    expect(switched.status).toBe('switched')
    await expect(request).resolves.toEqual({ status: 'reconnect-required' })
    expect(usedTokens).toEqual(['access-token-a'])
  })

  it('keeps the same local Bot records and Home Chat through A to B to A and a Store reopen', async () => {
    testState.dir = userDataPath
    const store = createStore()
    try {
      const runtime = new KnotportRuntimeService(store)
      runtime.serveKnotportProfile(profileId)
      const runtimeId = runtime.getRuntimeId()
      const names = ['Scout', 'Ledger', 'Compass', 'Scribe', 'Relay']
      const bots = names.map((name) =>
        makeLocalBot({
          name,
          id: `bot-${name.toLowerCase()}`,
          folder: name.toLowerCase(),
          folderWorkspaceId: `folder-${name.toLowerCase()}`,
          chatSessionId: `home-${name.toLowerCase()}`,
          launch: { model: 'fixture-local-model' }
        })
      )
      for (const bot of bots) {
        store.saveBot(bot)
      }
      for (const account of ['b', 'a']) {
        await commitExchangedCloudSession({
          config: stubConfig,
          profileId,
          userDataPath,
          attempt: beginCloudConnectAttempt(),
          exchange: exchangeFor(`user-${account}`, `token-${account}`, account, 100)
        })
      }
      const service = new KnotportAccountService({
        openBrowser: async () => {},
        userDataPath: () => userDataPath
      })
      const assertRoster = (rows: Bot[]) => {
        expect(rows.map(({ id }) => id)).toEqual([
          'bot-scout',
          'bot-ledger',
          'bot-compass',
          'bot-scribe',
          'bot-relay'
        ])
        const scout = rows.find(({ id }) => id === 'bot-scout')!
        expect(botHome(scout, 'owner')).toBe('home-scout')
        expect(scout.launch?.model).toBe('fixture-local-model')
      }
      expect((await service.switchKnotportAccount('user-b')).status).toBe('switched')
      assertRoster(runtime.bots.list())
      await runtime.bots.update('bot-ledger', { name: 'Ledger edited by B' })
      expect((await service.switchKnotportAccount('user-a')).status).toBe('switched')
      expect(runtime.getRuntimeId()).toBe(runtimeId)
      expect(runtime.bots.list().find(({ id }) => id === 'bot-ledger')?.name).toBe(
        'Ledger edited by B'
      )
      await store.flushPendingOrThrowAsync()
      await closeTestStores()
      const reopened = createStore()
      assertRoster(reopened.getBots())
      expect(reopened.getBots().find(({ id }) => id === 'bot-ledger')?.name).toBe(
        'Ledger edited by B'
      )
    } finally {
      await closeTestStores()
    }
  })

  it('saves multiple accounts in sealed per-account slots and hot-switches in place without revoking either token', async () => {
    await commitExchangedCloudSession({
      config: stubConfig,
      profileId,
      userDataPath,
      attempt: beginCloudConnectAttempt(),
      exchange: exchangeFor('user-a', 'token-a', 'Ada Moss', 100)
    })
    await updateSavedKnotportAccountProfileMetadata(profileId, userDataPath, 'user-a', {
      knotportId: 'adamoss',
      avatar: { source: 'generated', style: 'glass', seed: 'seed-ada', version: 4 }
    })

    await commitExchangedCloudSession({
      config: stubConfig,
      profileId,
      userDataPath,
      attempt: beginCloudConnectAttempt(),
      exchange: exchangeFor('user-b', 'token-b', 'Lin Varga', 200)
    })

    expect(existsSync(getSavedKnotportAccountsIndexPath(profileId, userDataPath))).toBe(true)
    expect(existsSync(getSavedKnotportAccountSessionPath(profileId, userDataPath, 'user-a'))).toBe(
      true
    )
    expect(existsSync(getSavedKnotportAccountSessionPath(profileId, userDataPath, 'user-b'))).toBe(
      true
    )
    expect(client.revokeKnotportCloudSession).not.toHaveBeenCalled()

    const events: string[] = []
    const localBots = [makeLocalBot()]
    const service = new KnotportAccountService({
      openBrowser: async () => {},
      userDataPath: () => userDataPath,
      accountBoundLinks: botAccountSwitchBlocker({
        bots: () => ({ list: () => localBots }),
        profileId: () => profileId
      }),
      hooks: {
        onBeforeSignOut: async () => {
          events.push('beforeSignOut')
        },
        onAfterSignOut: () => {
          events.push('afterSignOut')
        },
        onAuthMutation: () => {
          events.push('authMutation')
        },
        onSignedIn: () => {
          events.push('signedIn')
        }
      }
    })

    const initialList = await service.listSavedAccounts()
    expect(initialList.map((a) => ({ userId: a.userId, isActive: a.isActive }))).toEqual([
      { userId: 'user-b', isActive: true },
      { userId: 'user-a', isActive: false }
    ])
    expect(initialList.find((a) => a.userId === 'user-a')?.avatar).toEqual({
      source: 'generated',
      style: 'glass',
      seed: 'seed-ada',
      version: 4
    })

    const switched = await service.switchKnotportAccount('user-a')
    expect(switched.status).toBe('switched')
    expect(switched.auth.cloud?.userId).toBe('user-a')
    expect(events).toEqual(['beforeSignOut', 'afterSignOut', 'authMutation', 'signedIn'])
    expect(client.revokeKnotportCloudSession).not.toHaveBeenCalled()

    const activeStored = readCloudSession(profileId, userDataPath)
    expect(activeStored.status === 'found' && activeStored.session.refreshToken).toBe('token-a')

    // Both per-account sealed files remain intact for round-trip switching back to user-b.
    const slotA = await readSavedKnotportAccountSession(profileId, userDataPath, 'user-a')
    const slotB = await readSavedKnotportAccountSession(profileId, userDataPath, 'user-b')
    expect(slotA.status === 'found' && slotA.session.refreshToken).toBe('token-a')
    expect(slotB.status === 'found' && slotB.session.refreshToken).toBe('token-b')
  })

  it('signs out only the targeted account and falls back to the next saved account before signed-out state', async () => {
    await commitExchangedCloudSession({
      config: stubConfig,
      profileId,
      userDataPath,
      attempt: beginCloudConnectAttempt(),
      exchange: exchangeFor('user-a', 'token-a', 'Ada Moss', 100)
    })
    await commitExchangedCloudSession({
      config: stubConfig,
      profileId,
      userDataPath,
      attempt: beginCloudConnectAttempt(),
      exchange: exchangeFor('user-b', 'token-b', 'Lin Varga', 200)
    })

    const service = new KnotportAccountService({
      openBrowser: async () => {},
      userDataPath: () => userDataPath
    })

    // Signing out the active account (user-b) revokes only token-b and switches to user-a.
    const firstSignOut = await service.signOutKnotportAccount('user-b')
    expect(firstSignOut.status).toBe('switched')
    expect(firstSignOut.auth.state).toBe('connected')
    expect(firstSignOut.auth.cloud?.userId).toBe('user-a')
    expect(
      client.revokeKnotportCloudSession.mock.calls.map(([, session]) => session.refreshToken)
    ).toEqual(['token-b'])
    expect(existsSync(getSavedKnotportAccountSessionPath(profileId, userDataPath, 'user-b'))).toBe(
      false
    )

    // Signing out the last saved account (user-a) transitions to signed-out local state.
    const secondSignOut = await service.signOutKnotportAccount('user-a')
    expect(secondSignOut.status).toBe('signed-out')
    expect(secondSignOut.auth.state).toBe('local')
    expect(await listSavedKnotportAccounts(profileId, userDataPath)).toEqual([])
    expect(
      client.revokeKnotportCloudSession.mock.calls.map(([, session]) => session.refreshToken)
    ).toEqual(['token-b', 'token-a'])
  })

  it('forwards prompt=login on authorizeEndpoint when adding another account', async () => {
    const abort = new AbortController()
    let openedUrl = ''
    const flow = beginKnotportCloudPkceFlow(stubConfig, profileId, {
      prompt: 'login',
      signal: abort.signal,
      openBrowser: async (url) => {
        openedUrl = url
        abort.abort()
      }
    })
    await expect(flow).rejects.toThrow('knotport_cloud_auth_cancelled')
    expect(new URL(openedUrl).searchParams.get('prompt')).toBe('login')
  })

  it('supports PATCH /v1/cloud/auth/me and degrades gracefully on 404 /v1/cloud/account/security', async () => {
    const calls: { method: string; url: string; body: unknown }[] = []
    const sync = peopleSyncClient(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      if (url.endsWith('/v1/cloud/auth/me') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            accountId: 'user-a',
            knotportId: 'adamoss',
            accountNumber: '204817736',
            displayName: 'Ada Moss',
            primaryEmail: 'ada@knotport.test',
            primaryEmailVerified: true,
            about: 'Systems engineer',
            website: 'https://ada.example.com',
            location: 'San Francisco, CA',
            timeZone: 'America/Los_Angeles',
            avatar: { source: 'generated', style: 'glass', seed: 'glass-seed-99', version: 4 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.endsWith('/v1/cloud/account/security')) {
        return new Response(JSON.stringify({ errorCode: 'not_found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(null, { status: 204 })
    })

    const auth = { baseUrl: 'https://cloud.knotport.test', accessToken: 'tok-1' }
    const updated = await sync.updateAccountProfile(auth, {
      displayName: 'Ada Moss',
      knotportId: '@adamoss',
      about: 'Systems engineer',
      website: 'https://ada.example.com',
      location: 'San Francisco, CA',
      timeZone: 'America/Los_Angeles',
      avatarMutation: {
        mode: 'generated',
        style: 'glass',
        seed: 'glass-seed-99',
        expectedVersion: 3
      }
    })

    expect(updated).toMatchObject({
      accountId: 'user-a',
      knotportId: 'adamoss',
      accountNumber: '204817736',
      displayName: 'Ada Moss',
      about: 'Systems engineer',
      avatar: { source: 'generated', style: 'glass', seed: 'glass-seed-99', version: 4 }
    })
    expect(calls[0]).toEqual({
      method: 'PATCH',
      url: 'https://cloud.knotport.test/v1/cloud/auth/me',
      body: {
        displayName: 'Ada Moss',
        knotportId: 'adamoss',
        about: 'Systems engineer',
        website: 'https://ada.example.com',
        location: 'San Francisco, CA',
        timeZone: 'America/Los_Angeles',
        avatarMutation: { action: 'regenerate', seed: 'glass-seed-99', expectedVersion: 3 }
      }
    })

    await expect(sync.accountSecurity(auth)).resolves.toEqual({ available: false })
    await expect(sync.revokeAccountSession(auth, 'asi_session_2')).resolves.toEqual({
      available: true
    })
    expect(calls[2]?.method).toBe('DELETE')
    expect(calls[2]?.url).toBe(
      'https://cloud.knotport.test/v1/cloud/auth/app/sign-ins/asi_session_2'
    )
  })

  it('auto-fetches avatar.version before PATCH and retries once on 409 avatar_conflict in runAccountProfileUpdate', async () => {
    let serverVersion = 2
    let patchAttempts = 0
    const requests: { method: string; body: unknown }[] = []
    const sync = peopleSyncClient(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
      requests.push({ method, body })
      if (url.endsWith('/v1/cloud/auth/me') && method === 'GET') {
        return new Response(
          JSON.stringify({
            accountId: 'user-a',
            knotportId: 'adamoss',
            displayName: 'Ada Moss',
            avatar: {
              source: 'generated',
              style: 'glass',
              seed: 'seed-current',
              version: serverVersion
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.endsWith('/v1/cloud/auth/me') && method === 'PATCH') {
        patchAttempts += 1
        const expected =
          body && typeof body === 'object' && 'avatarMutation' in body
            ? (body.avatarMutation as { expectedVersion?: number; uploadedAsset?: string })
                .expectedVersion
            : undefined
        if (expected === undefined) {
          return new Response(
            JSON.stringify({
              errorCode: 'invalid_avatar_version',
              message: 'Refresh the profile before changing its avatar.'
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )
        }
        // Simulate another device bumping the version right before the first PATCH lands.
        if (patchAttempts === 1) {
          serverVersion = 5
        }
        if (expected !== serverVersion) {
          return new Response(
            JSON.stringify({
              errorCode: 'avatar_conflict',
              message: 'Avatar changed on another device. Refresh and try again.'
            }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        serverVersion += 1
        const uploadedAsset = (body as { avatarMutation: { uploadedAsset: string } }).avatarMutation
          .uploadedAsset
        return new Response(
          JSON.stringify({
            accountId: 'user-a',
            knotportId: 'adamoss',
            displayName: 'Ada Moss',
            avatar: { source: 'uploaded', uploadedAsset, version: serverVersion }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(null, { status: 404 })
    })

    const uploadedAsset =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    const applied: unknown[] = []
    const result = await runAccountProfileUpdate({
      client: sync,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'https://cloud.knotport.test', accessToken: 'tok-1' })
      }),
      patch: { avatarMutation: { mode: 'uploaded', uploadedAsset } },
      isCurrent: () => true,
      onReached: () => {},
      onOff: () => {},
      onApplied: (profile) => applied.push(profile)
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.avatar).toEqual({
        source: 'uploaded',
        uploadedAsset,
        version: 6
      })
    }
    expect(applied).toHaveLength(1)
    expect(requests).toEqual([
      { method: 'GET', body: null },
      {
        method: 'PATCH',
        body: { avatarMutation: { action: 'upload', uploadedAsset, expectedVersion: 2 } }
      },
      { method: 'GET', body: null },
      {
        method: 'PATCH',
        body: { avatarMutation: { action: 'upload', uploadedAsset, expectedVersion: 5 } }
      }
    ])
  })
})
