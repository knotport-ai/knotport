import './constants'
import { KNOTPORT_BROWSER_PARTITION } from '../browser/browser-session-partition'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { KnotportCloudCapabilities } from './knotport-cloud-capabilities'
import type { KnotportManagedAuthGateState } from './knotport-managed-policy'
export * from './knotport-org-members'
import type { AvatarDescriptor } from '../conversations/people'
export type KnotportCloudAuthPrompt = 'login' | 'select_account'

export type ConnectKnotportAccountArgs = {
  prompt?: KnotportCloudAuthPrompt
}

export type KnotportAccountPortalSection = 'login' | 'account' | 'security'

export type KnotportAccountPortalOpenArgs = {
  section?: KnotportAccountPortalSection
}

export type KnotportAccountPortalOpenResult =
  | { status: 'opened'; url: string }
  | { status: 'failed'; error: string }

export const KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION = 1
export const DEFAULT_LOCAL_KNOTPORT_PROFILE_ID = 'local-default'
export const DEFAULT_LOCAL_KNOTPORT_PROFILE_NAME = 'Personal'
/** Main -> renderer push when the stored auth status changed without the renderer asking. */
export const KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL = 'knotportProfiles:authStatusChanged'
export const KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL =
  'knotportProfiles:signInProgressChanged'
const LEGACY_KNOTPORT_BROWSER_SESSION_PARTITION_PREFIX = 'persist:knotport-browser-session-'

export type KnotportProfileAvatar = {
  kind: 'initials'
  initials: string
  color: 'neutral'
}

export type KnotportProfileKind = 'local' | 'cloud-linked'

export type KnotportProfileCloudSummary = {
  self?: { knotportId?: string; avatar?: AvatarDescriptor }
  cloudProfileId: string
  userId: string
  email: string
  displayName?: string
  activeOrgId?: string
  activeOrgName?: string
  linkedAt: number
}

export type KnotportCloudOrgSummary = {
  orgId: string
  name: string
  role?: string
}

export type {
  KnotportCloudCapabilities,
  KnotportCloudCapabilityFlags
} from './knotport-cloud-capabilities'

export type KnotportCloudSessionPersistence = 'none' | 'encrypted' | 'memory-only' | 'dev-plaintext'

export type KnotportProfileAuthState = 'local' | 'unconfigured' | 'connected' | 'reconnect-required'

export type KnotportProfileAuthStatus = {
  activeProfileId: string
  configured: boolean
  state: KnotportProfileAuthState
  persistence: KnotportCloudSessionPersistence
  cloudApiBaseUrl?: string
  cloud?: KnotportProfileCloudSummary
  organizations?: KnotportCloudOrgSummary[]
  capabilities?: KnotportCloudCapabilities
  managedGate?: KnotportManagedAuthGateState
  credentialError?: string
  setupMessage?: string
  /** Signed out because the account was deleted, here or on another device, during this run. */
  signedOutReason?: 'account-deleted'
}

export type KnotportProfileSummary = {
  id: string
  name: string
  avatar: KnotportProfileAvatar
  kind: KnotportProfileKind
  createdAt: number
  updatedAt: number
  lastOpenedAt: number
  cloud?: KnotportProfileCloudSummary
}

export type KnotportProfileIndex = {
  schemaVersion: number
  activeProfileId: string
  profiles: KnotportProfileSummary[]
}

export type KnotportProfileListState = {
  activeProfileId: string
  profiles: KnotportProfileSummary[]
}

export type KnotportProfileListResult = KnotportProfileListState & {
  // Gate the multi-profile switcher; default builds use one-profile account menus.
  multiProfileUi: boolean
}

export type CreateLocalKnotportProfileArgs = {
  name?: string
}

export type CreateLocalKnotportProfileResult = KnotportProfileListState & {
  profile: KnotportProfileSummary
}

export type CreateCloudLinkedKnotportProfileArgs = {
  orgId?: string
  name?: string
}

export type SwitchKnotportProfileArgs = {
  profileId: string
}

export type SwitchKnotportProfileResult = {
  status: 'already-active' | 'relaunching'
}

export type TransferKnotportProfileProjectMode = 'move' | 'copy'

export type TransferKnotportProfileProjectArgs = {
  sourceProfileId: string
  targetProfileId: string
  repoId: string
  mode: TransferKnotportProfileProjectMode
}

export type FindKnotportProfileProjectsByPathArgs = {
  path: string
  connectionId?: string | null
  executionHostId?: ExecutionHostId | null
  excludeProfileId?: string | null
}

export type KnotportProfileProjectPresence = {
  profileId: string
  profileName: string
  profileKind: KnotportProfileKind
  repoId: string
  repoName: string
}

export type FindKnotportProfileProjectsByPathResult = {
  projects: KnotportProfileProjectPresence[]
}

export type TransferKnotportProfileProjectResult =
  | {
      status: 'transferred'
      mode: TransferKnotportProfileProjectMode
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      targetRepoId: string
      targetProjectId: string | null
      willRelaunch?: boolean
    }
  | {
      status: 'duplicate-target'
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      duplicateRepoId: string
    }

/** A sign-in in flight; `link` is set only while the browser has not answered yet. */
export type KnotportCloudSignInProgress = { link: string | null }

export type ConnectCurrentKnotportProfileResult =
  | {
      status: 'connected'
      auth: KnotportProfileAuthStatus
      activeProfileId: string
      profiles: KnotportProfileSummary[]
    }
  | {
      status: 'unconfigured'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'cancelled'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'timed-out'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: KnotportProfileAuthStatus
      error: string
    }

export type CreateCloudLinkedKnotportProfileResult =
  | {
      status: 'created'
      auth: KnotportProfileAuthStatus
      activeProfileId: string
      profiles: KnotportProfileSummary[]
      profile: KnotportProfileSummary
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: KnotportProfileAuthStatus
      error: string
    }

export type SignOutCurrentKnotportProfileResult = {
  status: 'signed-out'
  auth: KnotportProfileAuthStatus
  activeProfileId: string
  profiles: KnotportProfileSummary[]
}

export type SelectKnotportProfileOrgArgs = {
  orgId: string
}

export type SelectKnotportProfileOrgResult =
  | {
      status: 'selected'
      auth: KnotportProfileAuthStatus
      activeProfileId: string
      profiles: KnotportProfileSummary[]
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: KnotportProfileAuthStatus
      error: string
    }

export type RefreshCurrentKnotportProfileAuthResult =
  | {
      status: 'refreshed'
      auth: KnotportProfileAuthStatus
      activeProfileId: string
      profiles: KnotportProfileSummary[]
    }
  | {
      status: 'local' | 'unconfigured' | 'reconnect-required'
      auth: KnotportProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: KnotportProfileAuthStatus
      error: string
    }

export function createDefaultLocalKnotportProfile(now: number): KnotportProfileSummary {
  return {
    id: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
    name: DEFAULT_LOCAL_KNOTPORT_PROFILE_NAME,
    avatar: { kind: 'initials', initials: 'P', color: 'neutral' },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
}

function profilePartitionHash(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function getKnotportProfileBrowserPartitionSegment(profileId: string): string {
  const safe = profileId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'profile'
  return `${safe}-${profilePartitionHash(profileId)}`
}

export function getKnotportProfileBrowserDefaultPartition(profileId: string): string {
  if (profileId === DEFAULT_LOCAL_KNOTPORT_PROFILE_ID) {
    return KNOTPORT_BROWSER_PARTITION
  }
  return `persist:knotport-profile-${getKnotportProfileBrowserPartitionSegment(profileId)}-browser-default`
}

export function getKnotportProfileBrowserSessionPartition(
  profileId: string,
  browserSessionProfileId: string
): string {
  if (profileId === DEFAULT_LOCAL_KNOTPORT_PROFILE_ID) {
    return `${LEGACY_KNOTPORT_BROWSER_SESSION_PARTITION_PREFIX}${browserSessionProfileId}`
  }
  return `persist:knotport-profile-${getKnotportProfileBrowserPartitionSegment(
    profileId
  )}-browser-session-${browserSessionProfileId}`
}
