import { createProfileStateStoreForStartup } from '../../persistence/profile-state/startup/profile-state-startup-authority'
import type { ProfileStateStoreFactoryResult } from '../../persistence/profile-state/startup/profile-state-store-factory'
import { ensureActiveKnotportProfile } from '../../knotport-profiles/profile-index-store'
import { initializeTeamCapabilities } from '../../knotport-profiles/cloud-auth/initialize-team-capabilities'
import { initKnotportProfilePaths } from '../../knotport-profiles/profile-storage-paths'
import { initSshHostKeyStoreFile } from '../../ssh/host-keys/ssh-host-key-store'
import { initKnotportdHeldFenceTokenFile } from '../../managed-server/activation/knotportd-held-fence-tokens'
import { emitKnotportdProfileStateAuthoritySelected } from './knotportd-profile-state-telemetry'
import { isWslHostKnotportdProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { recordKnotportdServedProfile } from '../knotportd-served-profile'

/** WSL hosts are held to a per-distro memory budget; the idle writer thread costs ~13-15 MB. */
export const WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS = 60_000

/** SSH hosts and the desktop keep their writer thread running. */
export function knotportdProfileWriterIdleStopMs(
  isWslHost: () => boolean = isWslHostKnotportdProcess
): number | undefined {
  return isWslHost() ? WSL_HOST_PROFILE_WRITER_IDLE_STOP_MS : undefined
}

type KnotportdProfileStateStartup = {
  store: ProfileStateStoreFactoryResult['store']
  authority: {
    backend: ProfileStateStoreFactoryResult['backend']
    classification: ProfileStateStoreFactoryResult['classification']
    authority_mode: 'sqlite-established'
    runtime: 'knotportd'
    migrated: boolean
  }
}

export async function createKnotportdProfileStateStartup(
  userDataPath: string
): Promise<KnotportdProfileStateStartup> {
  initKnotportProfilePaths()
  const profile = ensureActiveKnotportProfile(userDataPath)
  await initializeTeamCapabilities(userDataPath, profile.profile)
  // Real persistence avoids falsely empty RPCs; headless authority keeps automations owned by this host.
  const result = await createProfileStateStoreForStartup({
    userDataPath,
    dataFile: profile.dataFile,
    databaseFile: profile.stateDatabaseFile,
    profileId: profile.profile.id,
    runtime: 'knotportd',
    storageAuthority: 'runtime',
    writerIdleStopMs: knotportdProfileWriterIdleStopMs()
  })
  const authority = {
    backend: result.backend,
    classification: result.classification,
    authority_mode: 'sqlite-established' as const,
    runtime: 'knotportd' as const,
    migrated: result.migrated
  }
  try {
    initSshHostKeyStoreFile(profile.dataFile)
    initKnotportdHeldFenceTokenFile(profile.dataFile)
    emitKnotportdProfileStateAuthoritySelected(authority)
    recordKnotportdServedProfile(profile.profile.id)
    return { store: result.store, authority }
  } catch (error) {
    try {
      await result.store.freezeWritesAsync()
    } catch (closeError) {
      console.error(
        '[persistence] Failed to close profile persistence after startup failure:',
        closeError
      )
    }
    throw error
  }
}
