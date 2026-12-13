import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  AccountDeletionStartResult
} from '../../../shared/knotport-profiles/account-deletion'
import type {
  KnotportAccountPortalOpenArgs,
  KnotportAccountPortalOpenResult,
  KnotportCloudSignInProgress,
  ConnectCurrentKnotportProfileResult,
  ConnectKnotportAccountArgs,
  CreateCloudLinkedKnotportProfileArgs,
  CreateCloudLinkedKnotportProfileResult,
  CreateLocalKnotportProfileArgs,
  CreateLocalKnotportProfileResult,
  FindKnotportProfileProjectsByPathArgs,
  FindKnotportProfileProjectsByPathResult,
  KnotportProfileAuthStatus,
  KnotportProfileListResult,
  KnotportProfileOrgInviteRevokeArgs,
  KnotportProfileOrgMemberChangeRoleArgs,
  KnotportProfileOrgMemberInviteArgs,
  KnotportProfileOrgMemberMutationResult,
  KnotportProfileOrgMemberRemoveArgs,
  KnotportProfileOrgMembersListArgs,
  KnotportProfileOrgMembersListResult,
  RefreshCurrentKnotportProfileAuthResult,
  SavedKnotportAccountSummary,
  SelectKnotportProfileOrgArgs,
  SelectKnotportProfileOrgResult,
  SignOutCurrentKnotportProfileResult,
  SignOutKnotportAccountArgs,
  SignOutKnotportAccountResult,
  SwitchKnotportAccountArgs,
  SwitchKnotportAccountResult,
  SwitchKnotportProfileArgs,
  SwitchKnotportProfileResult,
  TransferKnotportProfileProjectArgs,
  TransferKnotportProfileProjectResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import type {
  KnotportCloudConsoleOpenArgs,
  KnotportCloudConsoleOpenResult
} from '../../../shared/knotport-cloud-console'

export type KnotportProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<KnotportProfileListResult>
  authStatus: () => Promise<KnotportProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalKnotportProfileArgs) => Promise<CreateLocalKnotportProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedKnotportProfileArgs
  ) => Promise<CreateCloudLinkedKnotportProfileResult>
  switchProfile: (args: SwitchKnotportProfileArgs) => Promise<SwitchKnotportProfileResult>
  transferProject: (
    args: TransferKnotportProfileProjectArgs
  ) => Promise<TransferKnotportProfileProjectResult>
  findProjectProfiles: (
    args: FindKnotportProfileProjectsByPathArgs
  ) => Promise<FindKnotportProfileProjectsByPathResult>
  connectCurrent: (
    args?: ConnectKnotportAccountArgs
  ) => Promise<ConnectCurrentKnotportProfileResult>
  connectAnotherAccount: () => Promise<ConnectCurrentKnotportProfileResult>
  listSavedAccounts: () => Promise<SavedKnotportAccountSummary[]>
  switchKnotportAccount: (args: SwitchKnotportAccountArgs) => Promise<SwitchKnotportAccountResult>
  signOutKnotportAccount: (
    args: SignOutKnotportAccountArgs
  ) => Promise<SignOutKnotportAccountResult>
  openAccountPortal: (
    args?: KnotportAccountPortalOpenArgs
  ) => Promise<KnotportAccountPortalOpenResult>
  signInProgress: () => Promise<KnotportCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: KnotportCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentKnotportProfileAuthResult>
  signOutCurrent: () => Promise<SignOutCurrentKnotportProfileResult>
  selectOrg: (args: SelectKnotportProfileOrgArgs) => Promise<SelectKnotportProfileOrgResult>
  orgMembersList: (
    args: KnotportProfileOrgMembersListArgs
  ) => Promise<KnotportProfileOrgMembersListResult>
  orgMemberInvite: (
    args: KnotportProfileOrgMemberInviteArgs
  ) => Promise<KnotportProfileOrgMemberMutationResult>
  orgInviteRevoke: (
    args: KnotportProfileOrgInviteRevokeArgs
  ) => Promise<KnotportProfileOrgMemberMutationResult>
  orgMemberChangeRole: (
    args: KnotportProfileOrgMemberChangeRoleArgs
  ) => Promise<KnotportProfileOrgMemberMutationResult>
  orgMemberRemove: (
    args: KnotportProfileOrgMemberRemoveArgs
  ) => Promise<KnotportProfileOrgMemberMutationResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: KnotportCloudConsoleOpenArgs) => Promise<KnotportCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (args: AccountDeletionStartArgs) => Promise<AccountDeletionStartResult>
}
