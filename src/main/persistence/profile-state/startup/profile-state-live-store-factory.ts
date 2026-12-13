import { readFile } from 'node:fs/promises'
import type { OnboardingAgentSurfaceCohort } from '../../../../shared/telemetry/telemetry-settings-types'
import type { ProfileStateAuthorityInitialState } from '../../loading-store/profile-writing/profile-state-authority'
import { Store } from '../../loading-store/store'
import { prepareProfileSecretReads } from '../../loading-store/profile-loading/prepare-profile-secret-reads'
import { KNOTPORT_LAYOUT_OWNER_IS_MAIN } from '../../../../shared/workspace-layout/layout-owner-switch'
import { logStartupMilestone } from '../../../startup/diagnostics/startup-diagnostics'
import { ensureProfileStatePreMigrationBackup } from '../backup/profile-state-pre-migration-backup'
import { runProfileStateBackupWorker } from '../backup/profile-state-backup-worker'
import {
  prepareProfileStateStore,
  type ProfileStateStoreFactoryOptions,
  type ProfileStateStoreFactoryResult
} from './profile-state-store-factory'
import {
  ProfileStateWorkerAuthority,
  type ProfileStateWorkerAuthorityOptions
} from '../profile-state-worker-authority'
import { classifyProfileStateStorageAsync } from '../database/profile-state-storage-classification'
import { prepareLegacyProfileStateAsync } from '../legacy-json/profile-state-legacy-import'
import type { ProfileStateWriterStartupSnapshot } from '../writer/profile-state-writer-protocol'

// Startup waits on this copy; a stalled disk must fall back to skipping the repairs, not hang the boot.
const STARTUP_BACKUP_TIMEOUT_MS = 30_000

type OpenLiveProfileState = Omit<ProfileStateStoreFactoryResult, 'store'> & {
  initialState: ProfileStateAuthorityInitialState<ProfileStateWorkerAuthority>
}

/** Publish state only after a worker owns its exact bootstrap revision. */
export async function createLiveProfileStateStore(
  options: ProfileStateStoreFactoryOptions & {
    assignOnboardingAgentSurfaceCohort?: () => OnboardingAgentSurfaceCohort
  },
  workerOptions: ProfileStateWorkerAuthorityOptions = {}
): Promise<ProfileStateStoreFactoryResult> {
  const { dataFile, databaseFile } = options
  const classification = await classifyProfileStateStorageAsync(dataFile, databaseFile)
  let opened =
    classification === 'sqlite-only' || classification === 'both'
      ? await tryOpenExistingProfileState(options, workerOptions, classification)
      : undefined
  if (!opened) {
    const rawJson = classification === 'json-only' ? await readFile(dataFile, 'utf8') : undefined
    const legacy =
      rawJson === undefined
        ? undefined
        : { rawJson, state: await prepareLegacyProfileStateAsync(dataFile, rawJson) }
    const { initialState: initial, ...prepared } = prepareProfileStateStore(options, legacy)
    logStartupMilestone('profile-state-bootstrap-ready')
    const parsed = initial.takeParsedState?.()
    opened = {
      ...prepared,
      initialState: {
        authority: new ProfileStateWorkerAuthority(
          initial.authority.retireForWorker(),
          workerOptions
        ),
        unboundPaneAliases: initial.unboundPaneAliases,
        ...(initial.takeParsedState
          ? { takeParsedState: () => parsed }
          : { serializedState: initial.serializedState })
      }
    }
  }
  const { initialState, ...prepared } = opened
  const { authority } = initialState
  try {
    await authority.ready
    logStartupMilestone('profile-state-writer-ready')
    // COMPAT(layout-owner): profile copy before the layout repairs at load; remove one release after the window-owned path is deleted.
    const skipLayoutOwnerLoadRepairs =
      KNOTPORT_LAYOUT_OWNER_IS_MAIN &&
      (await ensureProfileStatePreMigrationBackup(options.databaseFile, options.profileId, (job) =>
        runProfileStateBackupWorker(job, {
          workerPath: workerOptions.backupWorkerPath,
          timeoutMs: STARTUP_BACKUP_TIMEOUT_MS
        })
      )) === 'failed'
    logStartupMilestone('profile-state-startup-backup-checked')
    if (skipLayoutOwnerLoadRepairs) {
      console.error('[persistence] Skipping layout repairs at load until the profile copy succeeds')
    }
    const parsed = initialState.takeParsedState?.()
    const preparedSecretReads = await prepareProfileSecretReads(parsed)
    return {
      ...prepared,
      store: new Store({
        dataFile: options.dataFile,
        storageAuthority: options.storageAuthority,
        initializeHomeWorkspace: options.initializeHomeWorkspace,
        assignOnboardingAgentSurfaceCohort:
          prepared.classification === 'neither'
            ? options.assignOnboardingAgentSurfaceCohort
            : undefined,
        profileStateAuthority: authority,
        skipLayoutOwnerLoadRepairs,
        preparedSecretReads,
        initialAuthorityState: initialState.takeParsedState
          ? { ...initialState, takeParsedState: () => parsed }
          : initialState
      })
    }
  } catch (error) {
    try {
      await authority.close()
    } catch (closeError) {
      console.error('[persistence] Failed to close a refused profile writer:', closeError)
    }
    throw error
  }
}

async function tryOpenExistingProfileState(
  options: ProfileStateStoreFactoryOptions,
  workerOptions: ProfileStateWorkerAuthorityOptions,
  classification: 'sqlite-only' | 'both'
): Promise<OpenLiveProfileState | undefined> {
  const { dataFile, databaseFile, profileId } = options
  let startupSnapshot: ProfileStateWriterStartupSnapshot | undefined
  const authority = new ProfileStateWorkerAuthority(
    { databasePath: databaseFile, profileId, revision: 0 },
    {
      ...workerOptions,
      onStartupSnapshot: (snapshot) => {
        startupSnapshot = snapshot
      }
    },
    dataFile
  )
  try {
    await authority.ready
    const snapshot = startupSnapshot
    startupSnapshot = undefined
    if (snapshot) {
      return {
        backend: 'sqlite',
        classification,
        migrated: false,
        initialState: {
          authority,
          takeParsedState: () => snapshot.state,
          unboundPaneAliases: snapshot.unboundPaneAliases
        }
      }
    }
  } catch {
    // The regular admission path knows how to describe repairable sections and newer schemas.
  }
  await authority.close({ refreshLegacyDocuments: false })
  return undefined
}
