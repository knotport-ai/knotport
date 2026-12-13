import type { AvatarDescriptor } from '../conversations/people'
import type { KnotportProfileAuthStatus, KnotportProfileSummary } from './knotport-profiles'

export type KnotportCloudAuthPrompt = 'login' | 'select_account'

export type ConnectKnotportAccountArgs = {
  prompt?: KnotportCloudAuthPrompt
}

export type SavedKnotportAccountSummary = {
  userId: string
  cloudProfileId: string
  email: string
  displayName?: string
  knotportId?: string
  avatar?: AvatarDescriptor
  lastActiveAt: number
  isActive: boolean
  needsReconnect?: boolean
}

export type SwitchKnotportAccountArgs = {
  userId: string
}

export type SwitchKnotportAccountResult =
  | {
      status: 'switched' | 'already-active'
      auth: KnotportProfileAuthStatus
      savedAccounts: SavedKnotportAccountSummary[]
      activeProfileId: string
      profiles: KnotportProfileSummary[]
    }
  | {
      status: 'reconnect-required'
      auth: KnotportProfileAuthStatus
      savedAccounts: SavedKnotportAccountSummary[]
    }
  | {
      status: 'failed'
      auth: KnotportProfileAuthStatus
      savedAccounts: SavedKnotportAccountSummary[]
      error: string
    }

export type SignOutKnotportAccountArgs = {
  userId: string
}

export type SignOutKnotportAccountResult = {
  status: 'signed-out' | 'switched'
  auth: KnotportProfileAuthStatus
  savedAccounts: SavedKnotportAccountSummary[]
  activeProfileId: string
  profiles: KnotportProfileSummary[]
}

export type KnotportAccountPortalSection = 'login' | 'account' | 'security'

export type KnotportAccountPortalOpenArgs = {
  section?: KnotportAccountPortalSection
}

export type KnotportAccountPortalOpenResult =
  | { status: 'opened'; url: string }
  | { status: 'failed'; error: string }
