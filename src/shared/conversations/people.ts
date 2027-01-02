// People on the Knotport sync service: who you are there, your contacts, the requests between you and
// others, who is online, and what you let each contact do. Main parses the service's JSON into these
// shapes once (people-wire.ts); the renderer reads them over IPC.
import { z } from 'zod'
import type {
  LocalProfileCardBuiltBy,
  ProfileTopicGroup
} from '../knotport-profiles/local-profile-card'
import type { ProfileCardDesign, ProfileCardIcon } from '../knotport-profiles/profile-card-look'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** An account on the sync service. */
export const AccountIdSchema = lazyZodSchema(() =>
  z.string().trim().min(1).max(128).brand<'AccountId'>()
)
export type AccountId = z.infer<typeof AccountIdSchema>

export const ContactRequestIdSchema = lazyZodSchema(() =>
  z.string().trim().min(1).max(128).brand<'ContactRequestId'>()
)
export type ContactRequestId = z.infer<typeof ContactRequestIdSchema>

/** A person's face. With no picture of their own, the app draws DiceBear Glass from `seed`, the opaque
 *  seed stored on their account; a name never seeds a face. */
export type AvatarDescriptor =
  | { source: 'generated'; style?: 'glass'; seed: string; version?: number }
  | { source: 'uploaded'; uploadedAsset: string; version?: number }

export type PeopleAvatarMutation =
  | { mode: 'generated'; style: 'glass'; seed: string; expectedVersion?: number }
  | { mode: 'uploaded'; uploadedAsset: string; expectedVersion?: number }
  | { mode: 'remove_upload'; expectedVersion?: number }

export type PeopleAccountProfile = {
  accountId: AccountId
  knotportId: string | null
  accountNumber: string | null
  knotportIdChangeAvailableAt: string | null
  displayName: string | null
  primaryEmail: string | null
  primaryEmailVerified?: boolean
  about: string | null
  location: string | null
  timeZone: string | null
  website: string | null
  avatar: AvatarDescriptor
  passwordSet?: boolean
  /** The card the service holds, which is the one contacts are shown. Absent when there is none. */
  profileCard?: SharedProfileCard
}

export type SharedProfileCard = {
  headline: string
  bio: string
  focusAreas: string[]
  workingStyle: string[]
  workingOnGroups?: ProfileTopicGroup[]
  cardDesign: ProfileCardDesign
  cardIcon: ProfileCardIcon | null
  builtBy?: LocalProfileCardBuiltBy
}

/** Your own name for a contact, as the sync service stores it. Only you ever see it. */
export type ContactRemark = {
  remark: string | null
  /** Null only while it was never set or cleared. */
  remarkUpdatedAt: string | null
}

export type ContactLocalNote = {
  remark: string
  /** Kept on this computer only; the sync service never receives it. */
  note: string
  updatedAt: number
  /** `pending` is an edit the service has not stored yet. Unset on an entry from before remarks synced. */
  remarkSync?: 'pending' | 'synced'
  remarkUpdatedAt?: string | null
}

export type ContactProfileDetails = {
  accountId: AccountId
  knotportId: string | null
  displayName: string
  avatar: AvatarDescriptor
  about: string | null
  location: string | null
  timeZone: string | null
  website: string | null
  isContact: boolean
  isSelf: boolean
  cardAccess: boolean
  profileCard: SharedProfileCard | null
}

export type PeopleAccountProfilePatch = {
  displayName?: string
  knotportId?: string
  about?: string
  website?: string
  location?: string
  timeZone?: string
  avatarMutation?: PeopleAvatarMutation
  profileCard?: SharedProfileCard | null
}

export type PeopleProfileErrorField =
  | 'displayName'
  | 'knotportId'
  | 'about'
  | 'website'
  | 'location'
  | 'timeZone'
  | 'form'

export type PeopleProfileUpdateError =
  | PeopleError
  | {
      kind: 'validation'
      field?: PeopleProfileErrorField
      code: string | null
      message: string | null
    }

export type PeopleProfileUpdateResult =
  | { ok: true; value: PeopleAccountProfile }
  | { ok: false; error: PeopleProfileUpdateError }

export type PeopleLinkedIdentityProvider = {
  provider: string
  email?: string | null
  emailVerified: boolean
  username?: string | null
  linkedAt: string
}

export type DeviceAuthorizationState = 'confirmed' | 'pending_review'

export type PeopleAccountSessionSummary = {
  id: string
  kind: 'app' | 'web'
  clientId?: string | null
  appName?: string | null
  deviceId: string
  deviceName?: string | null
  platform?: string | null
  signInMethod?: string | null
  createdAt: string
  lastUsedAt: string
  current: boolean
  authorizationState?: DeviceAuthorizationState
}

export type PeopleAccountSecurityOverview =
  | { available: false }
  | {
      available: true
      email: { address: string | null; verified: boolean }
      password: { set: boolean; updatedAt: string | null }
      providers: PeopleLinkedIdentityProvider[]
      sessions: PeopleAccountSessionSummary[]
      deviceAuthorizationState?: DeviceAuthorizationState
      canManageOtherSessions: boolean
      recentSignIn: boolean
    }

export const DEVICE_CONFIRMATION_RESEND_SECONDS = 60

/** Asking for the emailed code that lets this device confirm itself. */
export type DeviceConfirmationCodeResult =
  | {
      status: 'accepted'
      verificationId: string
      expiresAt: number
      retryAfterSeconds: number
    }
  /** `unavailable`: this sync service only confirms devices from a trusted device. */
  | {
      status:
        | 'unavailable'
        | 'already-confirmed'
        | 'email-missing'
        | 'email-unavailable'
        | 'invalid-response'
        | 'superseded'
    }

/** The emailed code, and the account password when the account has one. */
export type DeviceConfirmationProof = {
  verificationId: string
  verificationCode: string
  currentPassword?: string
}

export type DeviceProofConfirmationResult = {
  status:
    | 'confirmed'
    | 'unavailable'
    | 'invalid-code'
    | 'password-required'
    | 'invalid-password'
    | 'email-unavailable'
    | 'account-changed'
    | 'invalid-response'
}

export type Person = {
  kind: 'person'
  id: AccountId
  /** What another person types to find them: a chosen handle, else the account number. */
  knotportId: string | null
  name: string
  about?: string | null
  avatar: AvatarDescriptor
}

export type Contact = { person: Person; since: string }

export type ContactRequest = {
  id: ContactRequestId
  direction: 'incoming' | 'outgoing'
  /** The other side: who asked you, or whom you asked. */
  person: Person
  note: string | null
  sentAt: string
}

export type Presence = { status: 'online' } | { status: 'offline'; lastSeenAt: string | null }

/** What you let one contact do. The other person is never told. */
export type ContactPermissions = { person: AccountId; agentAccess: boolean; cardAccess?: boolean }

export type ContactPermissionsPatch = {
  agentAccess?: boolean
  cardAccess?: boolean
}

export type SentContactRequest =
  | { kind: 'requested'; request: ContactRequest }
  /** They had already asked you, so you are contacts now, or you already were. */
  | { kind: 'contacts' }

export type PeopleError =
  /** Signed out, or no sync service is configured. */
  | { kind: 'off' }
  | { kind: 'not-found' }
  | { kind: 'refused'; reason: 'self' | 'you-blocked' | 'unavailable' }
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  | { kind: 'unreachable' }

export type PeopleResult<T> = { ok: true; value: T } | { ok: false; error: PeopleError }

export type PeopleSnapshot =
  /** Signed out, or no sync service is configured: nothing is requested. */
  | { status: 'off' }
  | {
      status: 'loading'
      /** False while the service does not answer: the last call to it never reached it. */
      reachable: boolean
      /** True when the sync service rejected operational reads with `403 DEVICE_PENDING_REVIEW`. */
      devicePendingReview?: boolean
    }
  | {
      status: 'ready'
      reachable: boolean
      devicePendingReview?: boolean
      me: Person
      /** Oldest first, as the service lists them. */
      contacts: Contact[]
      /** Pending requests only, newest first. */
      requests: ContactRequest[]
      /** Null while unknown: before the first answer, or once the last one is too old to trust. */
      presence: Partial<Record<AccountId, Presence>> | null
      /** Use my agent for each person you restricted in any way; anyone not listed may, the default. */
      agentAccess: Partial<Record<AccountId, boolean>>
      /** See my card for each person you restricted in any way; anyone not listed may, the default. */
      cardAccess?: Partial<Record<AccountId, boolean>>
      /** Your remark/alias and private note per contact. Never part of anything sent to someone else. */
      contactNotes?: Partial<Record<AccountId, ContactLocalNote>>
    }

export const PEOPLE_CHANGED_CHANNEL = 'people:changed'
