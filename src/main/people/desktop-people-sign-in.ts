import type { KnotportCloudAuthConfig } from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { runWithFreshKnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import type { CloudSessionNeed } from '../knotport-profiles/cloud-session/profile-cloud-session-rotation'
import type { WithSyncAuth } from './people-account-ops'
import type { SyncAuth } from './people-sync-client'
import { getKnotportProfileAuthStatusFromProfileAsync } from '../knotport-profiles/cloud-auth/profile-cloud-auth-status'
import {
  readExistingActiveKnotportProfile,
  type ActiveKnotportProfileState
} from '../knotport-profiles/profile-index-store'

export function desktopPeopleSignIn(
  ports = {
    readProfile: readExistingActiveKnotportProfile,
    readAuth: getKnotportProfileAuthStatusFromProfileAsync
  }
) {
  let active: ActiveKnotportProfileState | null = null
  let generation = 0
  return {
    get active() {
      return active
    },
    get generation() {
      return generation
    },
    withdraw() {
      const revoked = active
      active = null
      generation++
      return revoked ? { active: revoked, generation } : null
    },
    async refresh(userDataPath: string | null, changed: () => void): Promise<void> {
      const ticket = ++generation
      active = null
      changed()
      if (!userDataPath) {
        return
      }
      try {
        const snapshot = await ports.readProfile(userDataPath)
        if (ticket !== generation || !snapshot?.profile.cloud) {
          return
        }
        const auth = await ports.readAuth(snapshot, userDataPath)
        const current = await ports.readProfile(userDataPath)
        if (
          ticket !== generation ||
          auth.state !== 'connected' ||
          auth.managedGate?.blocked ||
          !auth.cloud ||
          current?.profile.id !== snapshot.profile.id ||
          current.profile.cloud?.userId !== auth.cloud.userId ||
          current.profile.cloud.cloudProfileId !== auth.cloud.cloudProfileId ||
          current.profile.cloud.activeOrgId !== auth.cloud.activeOrgId
        ) {
          return
        }
        active = current
        changed()
      } catch (error) {
        if (ticket === generation) {
          console.warn('[people] Could not refresh the active sign-in:', error)
        }
      }
    }
  }
}

export function desktopPeopleAuth(
  signIn: ReturnType<typeof desktopPeopleSignIn>,
  serviceConfig: () => KnotportCloudAuthConfig | null,
  userDataPath: () => string
): { withAuth: WithSyncAuth; withdraw: () => WithSyncAuth } {
  const withdrawn = Symbol()
  const withSignIn =
    (
      active: ActiveKnotportProfileState | null,
      generation: number,
      need?: CloudSessionNeed
    ): WithSyncAuth =>
    async <T>(call: (auth: SyncAuth) => Promise<T>) => {
      const config = serviceConfig()
      if (!config || !active || generation !== signIn.generation) {
        return { status: 'off' }
      }
      const result = await runWithFreshKnotportCloudSession<T | typeof withdrawn>(
        config,
        active,
        userDataPath(),
        (session) =>
          generation === signIn.generation
            ? call({ baseUrl: config.apiBaseUrl, accessToken: session.accessToken })
            : Promise.resolve(withdrawn),
        need
      )
      return generation === signIn.generation &&
        result.status === 'ok' &&
        result.value !== withdrawn
        ? { status: 'ok', value: result.value }
        : { status: 'off' }
    }
  return {
    withAuth: (call) => withSignIn(signIn.active, signIn.generation)(call),
    withdraw: () => {
      const ending = signIn.withdraw()
      return withSignIn(ending?.active ?? null, signIn.generation, { partOf: 'sign-out' })
    }
  }
}
