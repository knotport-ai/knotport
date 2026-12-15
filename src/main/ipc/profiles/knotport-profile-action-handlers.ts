import { resetListeningAccount } from '../../speech/listening/account'
import { ipcMain, type WebContents } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import { relaunchApp, type AppRelaunchReason } from '../../startup/quit/app-relaunch'
import { quitProcess } from '../../startup/quit/process-quit-request'
import type {
  CreateLocalKnotportProfileArgs,
  CreateLocalKnotportProfileResult,
  CreateCloudLinkedKnotportProfileArgs,
  CreateCloudLinkedKnotportProfileResult,
  FindKnotportProfileProjectsByPathArgs,
  FindKnotportProfileProjectsByPathResult,
  RefreshCurrentKnotportProfileAuthResult,
  SwitchKnotportProfileArgs,
  SwitchKnotportProfileResult,
  TransferKnotportProfileProjectArgs,
  TransferKnotportProfileProjectResult,
  SelectKnotportProfileOrgArgs,
  SelectKnotportProfileOrgResult,
  SignOutCurrentKnotportProfileResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import { registerKnotportMultiAccountHandlers } from './knotport-profile-multi-account-handlers'
import {
  createLocalKnotportProfile,
  getKnotportProfileListState,
  setActiveKnotportProfile
} from '../../knotport-profiles/profile-index-store'
import { initializeNewKnotportProfileState } from '../../knotport-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import { transferKnotportProfileProject } from '../../knotport-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../knotport-profiles/project-transfer/profile-active-transfer'
import { findKnotportProfileProjectsByPath } from '../../knotport-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../knotport-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { KnotportAccountService } from '../../knotport-profiles/knotport-account-service'
import {
  isKnotportCloudConsoleSection,
  type KnotportCloudConsoleOpenResult
} from '../../../shared/knotport-cloud-console'
import { cancelKnotportCloudSignIn } from '../../knotport-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { isSignInRequiredByManagedPolicy } from '../../knotport-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './knotport-profile-id-arg'
import { transferProjectArgsFromUnknown } from './knotport-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterKnotportProfileHandlersOptions = {
  onBeforeRelaunch?: () => void | Promise<void>
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindKnotportProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_knotport_profile_project_path')
  }
  const candidate = args as FindKnotportProfileProjectsByPathArgs
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_knotport_profile_project_path')
  }
  let executionHostId: FindKnotportProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_knotport_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_knotport_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

function orgIdFromUnknown(args: unknown): string {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_knotport_profile_org_selection')
  }
  const orgId = (args as SelectKnotportProfileOrgArgs).orgId?.trim()
  if (!orgId) {
    throw new Error('invalid_knotport_profile_org_selection')
  }
  return orgId
}

function createCloudLinkedProfileArgsFromUnknown(
  args: unknown
): CreateCloudLinkedKnotportProfileArgs {
  if (!args || typeof args !== 'object') {
    return {}
  }
  const candidate = args as CreateCloudLinkedKnotportProfileArgs
  const orgId = typeof candidate.orgId === 'string' ? candidate.orgId.trim() : undefined
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : undefined
  return {
    ...(orgId ? { orgId } : {}),
    ...(name ? { name } : {})
  }
}

async function runBeforeProfileRelaunch(
  onBeforeRelaunch?: () => void | Promise<void>
): Promise<void> {
  try {
    await onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[knotport-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

type ProfileRelaunchReason = Extract<AppRelaunchReason, `profile-${string}`>

function scheduleProfileRelaunch(reason: ProfileRelaunchReason, sender: WebContents): void {
  if (!sender.isDestroyed()) {
    sender.send('app:restart-committed')
  }
  setTimeout(() => {
    relaunchApp(reason)
    // Normal quit preserves renderer scrollback, PTY teardown, stats flush and final daemon checkpoints.
    quitProcess()
  }, 150)
}

export function registerKnotportProfileActionHandlers(
  store: Store,
  knotportAccount: KnotportAccountService,
  options: RegisterKnotportProfileHandlersOptions = {},
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'knotportProfiles:createLocal',
    (_event, args?: CreateLocalKnotportProfileArgs): CreateLocalKnotportProfileResult => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      const result = createLocalKnotportProfile(args)
      initializeNewKnotportProfileState(
        result.profile.id,
        store.getSettings().telemetry,
        undefined,
        store.getSettings()
      )
      return result
    }
  )

  ipc.handle(
    'knotportProfiles:switch',
    async (event, args: SwitchKnotportProfileArgs): Promise<SwitchKnotportProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getKnotportProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      await resetListeningAccount()
      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      setActiveKnotportProfile(profileId)
      await runBeforeProfileRelaunch(options.onBeforeRelaunch)

      scheduleProfileRelaunch('profile-switch', event.sender)

      return { status: 'relaunching' }
    }
  )

  ipc.handle(
    'knotportProfiles:transferProject',
    async (
      event,
      rawArgs: TransferKnotportProfileProjectArgs
    ): Promise<TransferKnotportProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getKnotportProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_knotport_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options.onBeforeRelaunch)
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options.onBeforeRelaunch)
          try {
            setActiveKnotportProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
          return { ...result, willRelaunch: true }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferKnotportProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferKnotportProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'knotportProfiles:findProjectProfiles',
    (
      _event,
      rawArgs: FindKnotportProfileProjectsByPathArgs
    ): FindKnotportProfileProjectsByPathResult =>
      findKnotportProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )

  registerKnotportMultiAccountHandlers(knotportAccount, ipc)

  ipc.handle('knotportProfiles:cancelSignIn', (): void => cancelKnotportCloudSignIn())

  ipc.handle(
    'knotportProfiles:createCloudLinked',
    async (
      _event,
      rawArgs?: CreateCloudLinkedKnotportProfileArgs
    ): Promise<CreateCloudLinkedKnotportProfileResult> =>
      knotportAccount.createCloudLinked(
        createCloudLinkedProfileArgsFromUnknown(rawArgs),
        (profileId) =>
          initializeNewKnotportProfileState(
            profileId,
            store.getSettings().telemetry,
            undefined,
            store.getSettings()
          )
      )
  )

  ipc.handle('knotportProfiles:refreshAuth', (): Promise<RefreshCurrentKnotportProfileAuthResult> =>
    knotportAccount.refreshAuth()
  )

  ipc.handle('knotportProfiles:signOutCurrent', (): Promise<SignOutCurrentKnotportProfileResult> =>
    knotportAccount.signOut()
  )

  ipc.handle(
    'knotportProfiles:selectOrg',
    async (
      _event,
      rawArgs: SelectKnotportProfileOrgArgs
    ): Promise<SelectKnotportProfileOrgResult> =>
      knotportAccount.selectOrg(orgIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'knotportProfiles:openCloudConsole',
    async (_event, rawArgs: unknown): Promise<KnotportCloudConsoleOpenResult> => {
      const section =
        typeof rawArgs === 'object' && rawArgs !== null && 'section' in rawArgs
          ? rawArgs.section
          : undefined
      if (!isKnotportCloudConsoleSection(section)) {
        return { status: 'failed', error: 'invalid_knotport_cloud_console_section' }
      }
      return knotportAccount.openConsole(section)
    }
  )
}
