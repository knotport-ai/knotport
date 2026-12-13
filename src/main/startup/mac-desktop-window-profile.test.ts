import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { cloudProfileWindowSignIn } from '../core-desktop/desktop-window-authority'
import { linkKnotportProfileToCloud } from '../knotport-profiles/cloud-auth/profile-cloud-index'
import type { KnotportCloudSessionExchangeResponse } from '../knotport-profiles/cloud-session/profile-cloud-session-exchange'
import {
  readCloudSession,
  signInCloudSession,
  signOutCloudSession
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { loadOrCreateProfileIndex } from '../knotport-profiles/profile-index-store'
import { parseMacDesktopInstallationPolicy } from './mac-desktop-installation-enrollment'
import { enrolledMacDesktopWindowProfile } from './mac-desktop-window-profile'

it.skipIf(process.platform !== 'darwin')(
  'fences a separate primary join by device and original sign-in',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'kp-primary-join-'))
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value),
      decryptString: (bytes) => bytes.toString(),
      describeSealing: () => ({ kind: 'os-keychain' }),
      describeProtectionGap: () => null
    })
    try {
      const canonical = loadOrCreateProfileIndex(root).activeProfileId
      const exchange = (
        deviceId: string,
        appSignInId: string
      ): KnotportCloudSessionExchangeResponse => ({
        accessToken: `fixture-access-${appSignInId}`,
        refreshToken: `fixture-refresh-${appSignInId}`,
        expiresAt: Date.now() + 60_000,
        cloud: {
          userId: 'acct_fixture_a',
          cloudProfileId: 'acct_fixture_a',
          email: 'fixture@example.test',
          linkedAt: 1
        },
        capabilities: { flags: {}, refreshedAt: 1 },
        confirmedSession: {
          accountId: AccountIdSchema.parse('acct_fixture_a'),
          deviceId,
          appSignInId
        }
      })
      const originalSession = exchange('fixture-device', 'original-sign-in')
      linkKnotportProfileToCloud(canonical, originalSession.cloud, root)
      signInCloudSession(canonical, root, originalSession, { requireSealed: true })
      const original = readCloudSession(canonical, root)
      const release = {
        identifier: 'fixture.original',
        teamId: 'SYNTHETIC0',
        cdHash: 'a'.repeat(40)
      }
      const browserWindow = {
        slot: 'secondary-window',
        executable: join(root, 'preview'),
        release: { ...release, identifier: 'fixture.preview' },
        verifier: release,
        secondarySignIn: true,
        browserApproved: true
      } as const
      const primaryWindow = { ...browserWindow, slot: 'primary-window', primaryJoin: true } as const
      const policy = parseMacDesktopInstallationPolicy({
        version: 1,
        uid: process.getuid?.(),
        original: {
          executable: join(root, 'original'),
          release,
          verifier: release,
          userDataPath: root,
          hostKeyId: 'A'.repeat(43),
          sourceId: 'fixture-runtime'
        },
        windows: [browserWindow, primaryWindow]
      })
      const originalUrl = 'http://127.0.0.1:1'
      const { profile, allowsAccount } = await enrolledMacDesktopWindowProfile(
        policy,
        primaryWindow,
        originalUrl,
        () => true
      )
      const secondary = await enrolledMacDesktopWindowProfile(
        policy,
        browserWindow,
        originalUrl,
        () => true
      )
      expect(secondary.allowsAccount(originalSession.cloud)).toBe(false)
      expect(allowsAccount(originalSession.cloud)).toBe(true)
      const admission = profile.botWindowAdmission
      expect(admission).toBeTruthy()
      linkKnotportProfileToCloud(profile.profileId, originalSession.cloud, profile.userDataPath)
      const writeJoin = (deviceId: string, appSignInId: string) =>
        signInCloudSession(
          profile.profileId,
          profile.userDataPath,
          exchange(deviceId, appSignInId),
          {
            requireSealed: true,
            botWindowAdmission: admission
          }
        )
      writeJoin('different-device', 'separate-sign-in')
      expect(cloudProfileWindowSignIn(profile)()).toBeNull()
      writeJoin('fixture-device', 'original-sign-in')
      expect(cloudProfileWindowSignIn(profile)()).toBeNull()
      writeJoin('fixture-device', 'separate-sign-in')
      const read = cloudProfileWindowSignIn(profile)
      expect(read()?.appSignInId).toBe('separate-sign-in')
      expect(readCloudSession(canonical, root)).toEqual(original)
      signOutCloudSession(canonical, root)
      expect(read()).toBeNull()
      signInCloudSession(canonical, root, exchange('fixture-device', 'replaced-sign-in'), {
        requireSealed: true
      })
      expect(cloudProfileWindowSignIn(profile)()).toBeNull()
    } finally {
      _resetSecretStoreForTests()
      await rm(root, { recursive: true, force: true })
    }
  }
)
