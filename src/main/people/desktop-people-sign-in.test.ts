import { expect, it, vi } from 'vitest'
import {
  createDefaultLocalKnotportProfile,
  KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
  type KnotportProfileAuthStatus
} from '../../shared/knotport-profiles/knotport-profiles'
import { desktopPeopleAuth, desktopPeopleSignIn } from './desktop-people-sign-in'
import { runWithFreshKnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import { getKnotportCloudAuthConfig } from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import type { ActiveKnotportProfileState } from '../knotport-profiles/profile-index-store'

vi.mock('../knotport-profiles/cloud-session/profile-cloud-session-refresh', () => ({
  runWithFreshKnotportCloudSession: vi.fn()
}))

function profile(userId: string): ActiveKnotportProfileState {
  const profile = {
    ...createDefaultLocalKnotportProfile(1),
    cloud: { userId, cloudProfileId: userId, email: 'fixture@example.test', linkedAt: 1 }
  }
  return {
    index: {
      schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: profile.id,
      profiles: [profile]
    },
    profile,
    dataFile: '/fixture/state.json',
    stateDatabaseFile: '/fixture/state.sqlite',
    profileDirectory: '/fixture'
  }
}

function auth(snapshot: ActiveKnotportProfileState): KnotportProfileAuthStatus {
  return {
    activeProfileId: snapshot.profile.id,
    state: 'connected',
    configured: true,
    persistence: 'encrypted',
    cloud: snapshot.profile.cloud
  }
}

it('withdraws the old People view before asynchronous auth and rejects a delayed sign-in after withdrawal', async () => {
  let current = profile('account-a')
  const readAuth = vi.fn(async (snapshot: ActiveKnotportProfileState) => auth(snapshot))
  const signIn = desktopPeopleSignIn({ readProfile: async () => current, readAuth })
  const observed: (string | null)[] = []
  const changed = () => observed.push(signIn.active?.profile.cloud?.userId ?? null)
  await signIn.refresh('/fixture', changed)
  expect(observed).toEqual([null, 'account-a'])
  const pending = Promise.withResolvers<KnotportProfileAuthStatus>()
  current = profile('account-b')
  readAuth.mockImplementationOnce(() => pending.promise)
  const incoming = signIn.refresh('/fixture', changed)
  expect(signIn.active).toBeNull()
  await vi.waitFor(() => expect(readAuth).toHaveBeenCalledTimes(2))
  signIn.withdraw()
  pending.resolve(auth(current))
  await incoming
  expect(observed).toEqual([null, 'account-a', null])
  await signIn.refresh('/fixture', changed)
  expect(signIn.active?.profile.cloud?.userId).toBe('account-b')
  const endingSession = signIn.withdraw()
  expect(endingSession?.active.profile.cloud?.userId).toBe('account-b')
  expect(endingSession?.generation).toBe(signIn.generation)
  expect(signIn.active).toBeNull()
})

it('denies old People requests once withdrawal starts and permits only the captured cleanup', async () => {
  const refreshed = Promise.withResolvers<void>()
  const run = vi.mocked(runWithFreshKnotportCloudSession)
  let calls = 0
  run.mockImplementation(async (_config, _profile, _directory, use) => {
    if (++calls === 1) {
      await refreshed.promise
    }
    return {
      status: 'ok',
      value: await use({
        accessToken: 'disposable-access',
        expiresAt: 1,
        refreshToken: 'disposable-refresh',
        capabilities: { flags: {}, refreshedAt: 1 }
      })
    }
  })
  let snapshot = profile('account-a')
  const signIn = desktopPeopleSignIn({
    readProfile: async () => snapshot,
    readAuth: async (profile) => auth(profile)
  })
  const configured = getKnotportCloudAuthConfig(
    { KNOTPORT_CLOUD_API_URL: 'https://example.test', KNOTPORT_CLOUD_CLIENT_ID: 'fixture' },
    false,
    false
  )
  if (!configured.configured) {
    throw new Error('Expected the test cloud configuration.')
  }
  const account = desktopPeopleAuth(
    signIn,
    () => configured.config,
    () => '/fixture'
  )
  await signIn.refresh('/fixture', () => {})
  const shouldNeverSend = vi.fn(async () => 'private data')
  const delivery = account.withAuth(shouldNeverSend)
  const cleanup = account.withdraw()
  expect(await account.withAuth(shouldNeverSend)).toEqual({ status: 'off' })
  expect(await cleanup(async (auth) => auth.accessToken)).toEqual({
    status: 'ok',
    value: 'disposable-access'
  })
  // Only the clean-up says that it is part of the sign-out, which would otherwise end its second try.
  expect(run.mock.calls.map((call) => call[4])).toEqual([undefined, { partOf: 'sign-out' }])
  snapshot = profile('account-b')
  await signIn.refresh('/fixture', () => {})
  refreshed.resolve()
  expect(await delivery).toEqual({ status: 'off' })
  expect(await cleanup(shouldNeverSend)).toEqual({ status: 'off' })
  expect(shouldNeverSend).not.toHaveBeenCalled()
})
