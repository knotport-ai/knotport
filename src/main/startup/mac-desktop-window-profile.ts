import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
  createDefaultLocalKnotportProfile
} from '../../shared/knotport-profiles/knotport-profiles'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { writeProfileIndexAsync } from '../knotport-profiles/cloud-session/saved-knotport-accounts-files'
import { attachmentUnavailable } from '../core-desktop/mac-desktop-attachment-client'
import {
  cloudProfileWindowSignIn,
  type DesktopWindowProfileSession
} from '../core-desktop/desktop-window-authority'
import { ensureOwnedPrivateDirAsync } from '../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { readProfileIndex } from '../knotport-profiles/profile-index-store'
import {
  getKnotportProfileDirectory,
  getKnotportProfileIndexPath,
  getKnotportProfilesDirectory
} from '../knotport-profiles/profile-storage-paths'
import { getActivePeopleService } from '../people/chat/chat-service-slot'
import type { MacDesktopInstallationEnrollment } from './mac-desktop-installation-enrollment'

type Policy = MacDesktopInstallationEnrollment['policy']
type Window = Policy['windows'][number]
type CloudLink = { userId: string; cloudProfileId: string }

type WindowProfile = {
  profile: DesktopWindowProfileSession
  allowsAccount: (identity: CloudLink) => boolean
  isCurrent: () => boolean
}

export async function enrolledMacDesktopWindowProfile(
  policy: Policy,
  window: Window,
  baseUrl: string,
  owns: () => boolean
): Promise<WindowProfile> {
  const { original, uid } = policy
  const root = original.userDataPath
  const readIndex = (userDataPath: string) =>
    readProfileIndex(getKnotportProfileIndexPath(userDataPath))
  const activeProfile = () => {
    const index = readIndex(root)
    return index?.profiles.find(({ id }) => id === index.activeProfileId)
  }
  if ('browserApproved' in window) {
    const primary = window.primaryJoin === true
    const admission = createHash('sha256')
      .update(JSON.stringify({ uid, original, window }))
      .digest('base64url')
    const parent = join(root, 'attached-window-accounts')
    const userDataPath = join(parent, admission)
    const profileId = `attached-${admission}`
    await ensureOwnedPrivateDirAsync(parent, uid)
    await ensureOwnedPrivateDirAsync(userDataPath, uid)
    await ensureOwnedPrivateDirAsync(getKnotportProfilesDirectory(userDataPath), uid)
    await ensureOwnedPrivateDirAsync(getKnotportProfileDirectory(profileId, userDataPath), uid)
    const indexFile = await lstat(getKnotportProfileIndexPath(userDataPath)).catch(
      (error: unknown) => {
        if (errnoCodeOrUnknown(error) !== 'ENOENT') {
          throw error
        }
        return null
      }
    )
    if (!owns()) {
      throw attachmentUnavailable()
    }
    if (!indexFile) {
      await writeProfileIndexAsync(userDataPath, {
        schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
        activeProfileId: profileId,
        profiles: [{ ...createDefaultLocalKnotportProfile(Date.now()), id: profileId }]
      })
    } else if (
      !indexFile.isFile() ||
      indexFile.uid !== uid ||
      (indexFile.mode & 0o022) !== 0 ||
      indexFile.nlink !== 1 ||
      readIndex(userDataPath)?.activeProfileId !== profileId
    ) {
      throw attachmentUnavailable()
    }
    const primarySignIn = () => {
      const active = activeProfile()
      if (!owns() || !active?.cloud) {
        return null
      }
      return cloudProfileWindowSignIn({
        userDataPath: root,
        profileId: active.id,
        baseUrl,
        currentLink: () => active.cloud ?? null
      })()
    }
    const admissionForSignIn = () => {
      if (!primary) {
        return admission
      }
      const signIn = primarySignIn()
      return signIn
        ? createHash('sha256')
            .update(
              JSON.stringify([admission, signIn.accountId, signIn.deviceId, signIn.appSignInId])
            )
            .digest('base64url')
        : undefined
    }
    const allowsAccount = ({ userId, cloudProfileId }: CloudLink) => {
      const active = activeProfile()
      if (primary) {
        return Boolean(
          owns() &&
          active?.cloud?.userId === userId &&
          active.cloud.cloudProfileId === cloudProfileId &&
          admissionForSignIn()
        )
      }
      return Boolean(
        owns() &&
        active &&
        active.cloud?.userId !== userId &&
        getActivePeopleService()?.currentAccountSession()?.account !== userId
      )
    }
    return {
      profile: {
        userDataPath,
        profileId,
        baseUrl,
        reconnectHostKeyId: original.hostKeyId,
        ...(primary
          ? {
              primaryJoin: true as const,
              acceptsSignIn(signIn) {
                const originalSignIn = primarySignIn()
                return (
                  originalSignIn?.accountId === signIn.accountId &&
                  originalSignIn.deviceId === signIn.deviceId &&
                  originalSignIn.appSignInId !== signIn.appSignInId
                )
              }
            }
          : {}),
        get botWindowAdmission() {
          return admissionForSignIn()
        },
        currentLink() {
          const index = readIndex(userDataPath)
          const link =
            index?.activeProfileId === profileId
              ? index.profiles.find(({ id }) => id === profileId)?.cloud
              : undefined
          return link && allowsAccount(link) ? link : null
        }
      },
      allowsAccount,
      isCurrent: () => owns() && Boolean(activeProfile())
    }
  }

  const allowsAccount = (link: CloudLink) =>
    link.userId === window.accountId && link.cloudProfileId === window.cloudProfileId
  const currentTarget = () => {
    const index = readIndex(root)
    if (!index || !owns()) {
      return null
    }
    const target = index.profiles.find(({ id }) => id === window.profileId)
    const active = index.profiles.find(({ id }) => id === index.activeProfileId)
    return target &&
      active &&
      active.id !== target.id &&
      active.cloud?.userId !== window.accountId &&
      (!target.cloud || allowsAccount(target.cloud))
      ? target
      : null
  }
  return {
    profile: {
      userDataPath: root,
      profileId: window.profileId,
      baseUrl,
      reconnectHostKeyId: window.secondarySignIn ? original.hostKeyId : undefined,
      currentLink() {
        const profile = window.secondarySignIn
          ? currentTarget()
          : readIndex(root)?.profiles.find(({ id }) => id === window.profileId)
        const link = profile?.cloud
        return link && allowsAccount(link) ? link : null
      }
    },
    allowsAccount,
    isCurrent: () => Boolean(currentTarget())
  }
}
