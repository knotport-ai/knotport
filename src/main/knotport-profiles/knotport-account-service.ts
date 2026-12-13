import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../shared/knotport-profiles/account-deletion'
import type {
  ConnectCurrentKnotportProfileResult,
  ConnectKnotportAccountArgs,
  CreateCloudLinkedKnotportProfileArgs,
  CreateCloudLinkedKnotportProfileResult,
  KnotportAccountPortalOpenResult,
  KnotportAccountPortalSection,
  KnotportProfileAuthStatus,
  RefreshCurrentKnotportProfileAuthResult,
  SavedKnotportAccountSummary,
  SelectKnotportProfileOrgResult,
  SignOutCurrentKnotportProfileResult,
  SignOutKnotportAccountResult,
  SwitchKnotportAccountResult
} from '../../shared/knotport-profiles/knotport-profiles'
import { getProfileUserDataPath } from './profile-storage-paths'
import {
  connectCurrentKnotportProfile,
  signOutCurrentKnotportProfile
} from './cloud-auth/profile-cloud-service'
import {
  listSavedAccountsForActiveProfile,
  signOutSavedKnotportAccountInProfile,
  switchKnotportAccountInProfile
} from './cloud-auth/profile-cloud-account-switch'
import { openKnotportAccountPortal } from './cloud-console/account-portal-link'
import {
  createCloudLinkedKnotportProfile,
  getCurrentKnotportProfileAuthStatus,
  selectCurrentKnotportProfileOrg
} from './cloud-auth/profile-cloud-org-linking'
import {
  previewCurrentKnotportAccountDeletion,
  startCurrentKnotportAccountDeletion
} from './cloud-auth/account-deletion-service'
import { refreshCurrentKnotportProfileAuth } from './cloud-auth/profile-cloud-capability-refresh'
import { openKnotportCloudConsole } from './cloud-console/cloud-console-link'
import type {
  KnotportCloudConsoleOpenResult,
  KnotportCloudConsoleSection
} from '../../shared/knotport-cloud-console'
import type { KnotportCloudAuthConfig } from './cloud-auth/profile-cloud-auth-config'
import { signInCurrentKnotportProfileWithCode } from './cloud-auth/profile-cloud-code-sign-in'
import { getKnotportProfileAuthStatusAsync } from './cloud-auth/profile-cloud-auth-status'
import type { KnotportCloudAuthorizationCode } from './cloud-auth/profile-cloud-pkce'
import type {
  CloudAccountTransition,
  CloudSessionCommitGuards
} from './cloud-session/profile-cloud-session-commit'

/** Side effects every account change must run, whichever caller (window or runtime RPC) made it. */
export type KnotportAccountLifecycleHooks = {
  /** After a sign-in, org change or capability refresh succeeds. */
  onAuthMutation?: () => void
  /** After `onAuthMutation`, for a completed sign-in only (never a refresh), even as the same account. */
  onSignedIn?: () => void
  /** Before sign-out touches the network, so nothing keeps running as the old account; awaited, so
   *  a last request as that account lands before its token is revoked. */
  onPrepareAccountSwitch?: (nextAccountId: string) => Promise<void>
  onBeforeSignOut?: (nextAccountId?: string) => void | Promise<void>
  onAfterSignOut?: () => void
}

export type KnotportAccountServicePorts = {
  /** Hosts without a browser (knotportd) never start the loopback flow, so they pass a refusing opener. */
  openBrowser: (url: string) => Promise<void>
  userDataPath?: () => string
  hooks?: KnotportAccountLifecycleHooks
  /** Links other features made under an account; while they exist, only that account may be
   * signed in (D5). */
  accountBoundLinks?: AccountBoundLinks
}

export type AccountBoundLinks = {
  /** The profile whose links these are; an account change for any other profile is refused. */
  profileId: () => string | null
  /** Why `nextUserId` may not become the account, or null. A link with no recorded owner belongs
   * to `profileUserId`, the profile's current account. */
  refusal: (nextUserId: string, profileUserId: string | null) => string | null
  /** The accounts the links belong to and the bots that hold them, for a page that warns before a move. */
  holders?: (profileUserId: string | null) => { ownerUserIds: string[]; botNames: string[] }
}

/** One Knotport account per host; Electron-free so desktop and knotportd share it. */
export class KnotportAccountService {
  private readonly openBrowser: (url: string) => Promise<void>
  private readonly userDataPath: () => string
  private readonly hooks: KnotportAccountLifecycleHooks
  private readonly accountBoundLinks: AccountBoundLinks | undefined
  private readonly signOutListeners = new Set<() => void>()

  constructor(ports: KnotportAccountServicePorts) {
    this.openBrowser = ports.openBrowser
    this.userDataPath = ports.userDataPath ?? getProfileUserDataPath
    this.hooks = ports.hooks ?? {}
    this.accountBoundLinks = ports.accountBoundLinks
  }

  /** Checked against the exchanged identity right before an account is committed. */
  private readonly mayCommit = (transition: CloudAccountTransition): string | null => {
    const links = this.accountBoundLinks
    if (!links) {
      return null
    }
    const boundProfileId = links.profileId()
    if (boundProfileId !== null && boundProfileId !== transition.profileId) {
      return 'The Knotport profile changed during sign-in. Try again.'
    }
    return links.refusal(transition.nextUserId, transition.currentUserId)
  }

  getAuthStatus(): KnotportProfileAuthStatus {
    return getCurrentKnotportProfileAuthStatus(this.userDataPath())
  }

  getAuthStatusAsync(): Promise<KnotportProfileAuthStatus> {
    return getKnotportProfileAuthStatusAsync(this.userDataPath())
  }

  /** What a sign-in's approval page shows before it moves this host to another account: the
   *  account it was on, and who its bots' links belong to. */
  signInContext(): {
    previous: { userId: string; email: string } | null
    links: { ownerUserIds: string[]; botNames: string[] } | null
  } {
    const cloud = this.getAuthStatus().cloud
    const previous = cloud ? { userId: cloud.userId, email: cloud.email } : null
    const links = this.accountBoundLinks?.holders?.(previous?.userId ?? null) ?? null
    return { previous, links: links && links.ownerUserIds.length > 0 ? links : null }
  }

  async connect(
    options?: ConnectKnotportAccountArgs
  ): Promise<ConnectCurrentKnotportProfileResult> {
    const result = await connectCurrentKnotportProfile(
      this.userDataPath(),
      this.openBrowser,
      this.mayCommit,
      options
    )
    if (result.status === 'connected') {
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    }
    return result
  }

  connectAnotherAccount(): Promise<ConnectCurrentKnotportProfileResult> {
    return this.connect({ prompt: 'login' })
  }

  listSavedAccounts(): Promise<SavedKnotportAccountSummary[]> {
    return listSavedAccountsForActiveProfile(this.userDataPath())
  }

  switchKnotportAccount(userId: string): Promise<SwitchKnotportAccountResult> {
    return switchKnotportAccountInProfile(this.userDataPath(), userId, {
      mayCommit: this.mayCommit,
      hooks: this.hooks
    })
  }

  signOutKnotportAccount(userId: string): Promise<SignOutKnotportAccountResult> {
    return signOutSavedKnotportAccountInProfile(this.userDataPath(), userId, {
      mayCommit: this.mayCommit,
      hooks: this.hooks,
      notifySignOutStarted: () => {
        for (const listener of this.signOutListeners) {
          listener()
        }
      }
    })
  }

  openAccountPortal(
    section?: KnotportAccountPortalSection
  ): Promise<KnotportAccountPortalOpenResult> {
    return openKnotportAccountPortal(section, this.openBrowser)
  }

  /** Finishes a sign-in whose browser leg ran on another device. */
  async signInWithCode(
    config: KnotportCloudAuthConfig,
    code: KnotportCloudAuthorizationCode,
    guards: Pick<
      CloudSessionCommitGuards,
      'signal' | 'requireSealedStorage' | 'expectedLinkEpoch'
    > = {}
  ): Promise<ConnectCurrentKnotportProfileResult> {
    const result = await signInCurrentKnotportProfileWithCode(this.userDataPath(), config, code, {
      ...guards,
      mayCommit: this.mayCommit
    })
    if (result.status === 'connected') {
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    }
    return result
  }

  /** `onCreated` runs before the account hooks, for per-profile setup the caller owns. */
  async createCloudLinked(
    args: CreateCloudLinkedKnotportProfileArgs,
    onCreated?: (profileId: string) => void
  ): Promise<CreateCloudLinkedKnotportProfileResult> {
    const result = await createCloudLinkedKnotportProfile(this.userDataPath(), args)
    if (result.status === 'created') {
      onCreated?.(result.profile.id)
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  openConsole(section: KnotportCloudConsoleSection): Promise<KnotportCloudConsoleOpenResult> {
    return openKnotportCloudConsole(this.userDataPath(), section, this.openBrowser)
  }

  accountDeletionPreview(): Promise<AccountDeletionPreviewResult> {
    return previewCurrentKnotportAccountDeletion(this.userDataPath())
  }

  accountDeletionStart(email: string, expectedUserId: string): Promise<AccountDeletionStartResult> {
    return startCurrentKnotportAccountDeletion(this.userDataPath(), email, expectedUserId)
  }

  async refreshAuth(options?: {
    notifyUnchanged?: boolean
  }): Promise<RefreshCurrentKnotportProfileAuthResult> {
    const previous = options?.notifyUnchanged === false ? this.getAuthStatus() : undefined
    const result = await refreshCurrentKnotportProfileAuth(this.userDataPath())
    const statusChanged =
      result.status === 'refreshed' ||
      (result.status === 'reconnect-required' && previous?.state !== result.auth.state) ||
      (result.status === 'failed' &&
        previous !== undefined &&
        previous.managedGate?.blocked !== result.auth.managedGate?.blocked)
    if (statusChanged && (!previous || authPolicyChanged(previous, result.auth))) {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  async selectOrg(orgId: string): Promise<SelectKnotportProfileOrgResult> {
    const result = await selectCurrentKnotportProfileOrg(this.userDataPath(), orgId)
    if (result.status === 'selected') {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  /** Every sign-out, whichever caller (window or runtime RPC) made it. */
  onSignOutStarted(listener: () => void): () => void {
    this.signOutListeners.add(listener)
    return () => {
      this.signOutListeners.delete(listener)
    }
  }

  async signOut(): Promise<SignOutCurrentKnotportProfileResult> {
    for (const listener of this.signOutListeners) {
      listener()
    }
    await this.hooks.onBeforeSignOut?.()
    return signOutCurrentKnotportProfile(this.userDataPath()).finally(this.hooks.onAfterSignOut)
  }
}

function authPolicyChanged(
  previous: KnotportProfileAuthStatus,
  next: KnotportProfileAuthStatus
): boolean {
  return (
    previous.cloud?.activeOrgId !== next.cloud?.activeOrgId ||
    previous.state !== next.state ||
    previous.managedGate?.blocked !== next.managedGate?.blocked ||
    previous.managedGate?.reason !== next.managedGate?.reason ||
    JSON.stringify(previous.capabilities?.flags) !== JSON.stringify(next.capabilities?.flags) ||
    JSON.stringify(previous.capabilities?.teamPolicy) !==
      JSON.stringify(next.capabilities?.teamPolicy)
  )
}
