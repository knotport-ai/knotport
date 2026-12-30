// A profile folder that is signed in to Knotport Cloud, through the real profile index and session store.
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { initializeActiveTeamProfile } from '../knotport-profiles/cloud-auth/active-team-capabilities'
import { linkKnotportProfileToCloud } from '../knotport-profiles/cloud-auth/profile-cloud-index'
import {
  commitCloudSessionCapabilities,
  signInCloudSession,
  takeCloudSessionTicket
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { ensureActiveKnotportProfile } from '../knotport-profiles/profile-index-store'

const HOUR_MS = 3_600_000

/** Folders whose host has read its profile, as it does once at its start. */
const started = new Set<string>()

/** What the sign-in service answers for an account, at sign-in and at each renewal. */
export function cloudSessionAnswer(userId: string, accessToken: string, expiresInMs = HOUR_MS) {
  return {
    accessToken,
    refreshToken: `refresh-of-${accessToken}`,
    expiresAt: Date.now() + expiresInMs,
    organizations: [],
    capabilities: { flags: {}, refreshedAt: 1 },
    cloud: {
      userId,
      cloudProfileId: `cloud-${userId}`,
      email: `${userId}@example.test`,
      linkedAt: 1
    }
  }
}

export function signInToCloud(
  folder: string,
  userId: string,
  accessToken = `token-${userId.at(-1)}`,
  expiresInMs?: number
): void {
  const { profile } = ensureActiveKnotportProfile(folder)
  const { id } = profile
  if (!started.has(folder)) {
    started.add(folder)
    initializeActiveTeamProfile(folder, profile)
  }
  const answer = cloudSessionAnswer(userId, accessToken, expiresInMs)
  signInCloudSession(id, folder, answer)
  linkKnotportProfileToCloud(id, answer.cloud, folder)
}

/** The sign-in service last answered for the account's rights at this time, with this organization. */
export function readRights(folder: string, refreshedAt: number, activeOrgId = 'org-1'): void {
  const { id, cloud } = ensureActiveKnotportProfile(folder).profile
  if (!cloud) {
    throw new Error('Nobody is signed in.')
  }
  commitCloudSessionCapabilities(id, folder, takeCloudSessionTicket(id, folder), {
    capabilities: { flags: {}, refreshedAt },
    cloud: { ...cloud, activeOrgId }
  })
}

/** An app whose files are in this folder, until what is returned puts back the one before: another
 *  test file may share this process, and may have none. */
export function useAppFolder(folder: () => string): () => void {
  const slot = Symbol.for('knotport.host.appEnvironment')
  const outer = Object.getOwnPropertyDescriptor(globalThis, slot)
  setAppEnvironment({
    getPath: folder,
    getAppPath: folder,
    getVersion: () => '1.2.3',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  return () => {
    Object.defineProperty(
      globalThis,
      slot,
      outer ?? { value: undefined, writable: true, configurable: true }
    )
  }
}
