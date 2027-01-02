import { z } from 'zod'
import { toPublicSharedProfileCard } from '../knotport-profiles/local-profile-card'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  AccountIdSchema,
  type DeviceAuthorizationState,
  type PeopleAccountProfile,
  type PeopleAccountProfilePatch,
  type PeopleAccountSecurityOverview,
  type PeopleAccountSessionSummary,
  type PeopleLinkedIdentityProvider,
  type PeopleProfileErrorField,
  type PeopleProfileUpdateError
} from './people'
import {
  InlineAvatarWire,
  avatarDescriptorOf,
  avatarMutationBody,
  personAvatarDescriptorOf
} from './people-avatar-wire'
import { peopleErrorOf } from './people-error-wire'
import { parseOwnProfileCard } from './people-profile-wire'

export { InlineAvatarWire, avatarDescriptorOf, personAvatarDescriptorOf }

const ErrorMessageWire = lazyZodSchema(() =>
  z.object({
    message: z.string().optional(),
    error: z.union([z.string(), z.object({ message: z.string().optional() })]).optional()
  })
)

export function parseServiceErrorMessage(value: unknown): string | null {
  const parsed = ErrorMessageWire.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const nestedMessage =
    typeof parsed.data.error === 'object' ? parsed.data.error?.message : undefined
  const message = (parsed.data.message ?? nestedMessage)?.trim() ?? ''
  return message || null
}

const AccountProfileWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    knotportId: z.string().nullish(),
    kordiId: z.string().nullish(),
    accountNumber: z.string().nullish(),
    knotportIdChangeAvailableAt: z.string().nullish(),
    kordiIdChangeAvailableAt: z.string().nullish(),
    displayName: z.string().nullish(),
    primaryEmail: z.string().nullish(),
    email: z.string().nullish(),
    primaryEmailVerified: z.boolean().optional(),
    about: z.string().nullish(),
    location: z.string().nullish(),
    timeZone: z.string().nullish(),
    website: z.string().nullish(),
    avatarUrl: z.string().nullish(),
    avatar: InlineAvatarWire.nullish(),
    passwordSet: z.boolean().optional(),
    profileCard: z.unknown().optional()
  })
)

export function parseAccountProfile(value: unknown): PeopleAccountProfile {
  const wire = AccountProfileWire.parse(value)
  const profileCard = parseOwnProfileCard(wire.profileCard)
  return {
    accountId: wire.accountId,
    knotportId: (wire.knotportId ?? wire.kordiId)?.trim().replace(/^@/, '') || null,
    accountNumber: wire.accountNumber?.trim() || null,
    knotportIdChangeAvailableAt:
      (wire.knotportIdChangeAvailableAt ?? wire.kordiIdChangeAvailableAt)?.trim() || null,
    displayName: wire.displayName?.trim() || null,
    primaryEmail: (wire.primaryEmail ?? wire.email)?.trim() || null,
    ...(wire.primaryEmailVerified !== undefined
      ? { primaryEmailVerified: wire.primaryEmailVerified }
      : {}),
    about: wire.about?.trim() || null,
    location: wire.location?.trim() || null,
    timeZone: wire.timeZone?.trim() || null,
    website: wire.website?.trim() || null,
    avatar: avatarDescriptorOf(wire.avatarUrl, wire.accountId, wire.avatar),
    ...(wire.passwordSet !== undefined ? { passwordSet: wire.passwordSet } : {}),
    ...(profileCard ? { profileCard } : {})
  }
}

export function accountProfilePatchBody(patch: PeopleAccountProfilePatch): Record<string, unknown> {
  // Always strip private evidence notes and local .md source filenames before uploading to cloud.
  const sanitizedProfileCard =
    patch.profileCard === undefined
      ? undefined
      : patch.profileCard === null
        ? null
        : toPublicSharedProfileCard(patch.profileCard)
  return {
    ...(patch.displayName !== undefined ? { displayName: patch.displayName.trim() } : {}),
    ...(patch.knotportId !== undefined
      ? { knotportId: patch.knotportId.trim().replace(/^@/, '') }
      : {}),
    ...(patch.about !== undefined ? { about: patch.about.trim() } : {}),
    ...(patch.website !== undefined ? { website: patch.website.trim() } : {}),
    ...(patch.location !== undefined ? { location: patch.location.trim() } : {}),
    ...(patch.timeZone !== undefined ? { timeZone: patch.timeZone.trim() } : {}),
    ...(patch.avatarMutation !== undefined
      ? { avatarMutation: avatarMutationBody(patch.avatarMutation) }
      : {}),
    ...(sanitizedProfileCard !== undefined ? { profileCard: sanitizedProfileCard } : {})
  }
}

const SecurityProviderWire = lazyZodSchema(() =>
  z.object({
    provider: z.string(),
    email: z.string().nullish(),
    emailVerified: z.boolean().optional(),
    username: z.string().nullish(),
    linkedAt: z.string().optional()
  })
)

function parseDeviceAuthorizationState(raw: unknown): DeviceAuthorizationState | undefined {
  return raw === 'confirmed' || raw === 'pending_review' ? raw : undefined
}

const SecuritySessionWire = lazyZodSchema(() =>
  z.object({
    id: z.string().optional(),
    signInId: z.string().optional(),
    kind: z.string().optional(),
    clientId: z.string().nullish(),
    appName: z.string().nullish(),
    deviceId: z.string().optional(),
    deviceName: z.string().nullish(),
    platform: z.string().nullish(),
    signInMethod: z.string().nullish(),
    createdAt: z.string().optional(),
    lastUsedAt: z.string().optional(),
    lastActiveAt: z.string().optional(),
    current: z.boolean().optional(),
    authorizationState: z.string().optional(),
    deviceAuthorizationState: z.string().optional()
  })
)

const AccountSecurityWire = lazyZodSchema(() =>
  z.object({
    email: z.object({ address: z.string().nullish(), verified: z.boolean().optional() }).optional(),
    password: z.object({ set: z.boolean().optional(), updatedAt: z.string().nullish() }).optional(),
    providers: z.array(z.unknown()).optional(),
    sessions: z.array(z.unknown()).optional(),
    signIns: z.array(z.unknown()).optional(),
    deviceAuthorizationState: z.string().optional(),
    canManageOtherSessions: z.boolean().optional(),
    recentSignIn: z.boolean().optional()
  })
)

export function parseAccountSecurityOverview(value: unknown): PeopleAccountSecurityOverview {
  const parsed = AccountSecurityWire.safeParse(value)
  if (!parsed.success) {
    return { available: false }
  }
  const wire = parsed.data
  const providers: PeopleLinkedIdentityProvider[] = (wire.providers ?? []).flatMap((raw) => {
    const item = SecurityProviderWire.safeParse(raw)
    return item.success && item.data.provider.trim()
      ? [
          {
            provider: item.data.provider.trim().toLowerCase(),
            email: item.data.email?.trim() || null,
            emailVerified: Boolean(item.data.emailVerified),
            username: item.data.username?.trim() || null,
            linkedAt: item.data.linkedAt ?? ''
          }
        ]
      : []
  })
  const sessions: PeopleAccountSessionSummary[] = (wire.sessions ?? wire.signIns ?? []).flatMap(
    (raw) => {
      const item = SecuritySessionWire.safeParse(raw)
      const sessionId = item.success ? (item.data.id ?? item.data.signInId)?.trim() : undefined
      const authorizationState = item.success
        ? parseDeviceAuthorizationState(
            item.data.authorizationState ?? item.data.deviceAuthorizationState
          )
        : undefined
      return item.success && sessionId
        ? [
            {
              id: sessionId,
              kind: item.data.kind === 'web' ? 'web' : 'app',
              clientId: item.data.clientId?.trim() || null,
              appName: item.data.appName?.trim() || null,
              deviceId: item.data.deviceId?.trim() || sessionId,
              deviceName: item.data.deviceName?.trim() || null,
              platform: item.data.platform?.trim() || null,
              signInMethod: item.data.signInMethod?.trim() || null,
              createdAt: item.data.createdAt ?? '',
              lastUsedAt:
                item.data.lastUsedAt ?? item.data.lastActiveAt ?? item.data.createdAt ?? '',
              current: Boolean(item.data.current),
              ...(authorizationState ? { authorizationState } : {})
            }
          ]
        : []
    }
  )
  const deviceAuthorizationState = parseDeviceAuthorizationState(wire.deviceAuthorizationState)
  return {
    available: true,
    email: {
      address: wire.email?.address?.trim() || null,
      verified: Boolean(wire.email?.verified)
    },
    password: {
      set: Boolean(wire.password?.set),
      updatedAt: wire.password?.updatedAt?.trim() || null
    },
    providers,
    sessions,
    ...(deviceAuthorizationState ? { deviceAuthorizationState } : {}),
    canManageOtherSessions: wire.canManageOtherSessions ?? true,
    recentSignIn: Boolean(wire.recentSignIn)
  }
}

function profileErrorFieldOf(code: string | null): PeopleProfileErrorField {
  const n = code?.toLowerCase() ?? ''
  if (n.includes('knotport_id') || n.includes('kordi_id') || n.includes('handle')) {
    return 'knotportId'
  }
  if (n.includes('display_name') || n.includes('name')) {
    return 'displayName'
  }
  if (n.includes('website') || n.includes('url')) {
    return 'website'
  }
  if (n.includes('about') || n.includes('bio')) {
    return 'about'
  }
  if (n.includes('location')) {
    return 'location'
  }
  if (n.includes('time_zone') || n.includes('timezone')) {
    return 'timeZone'
  }
  return 'form'
}

export function peopleProfileErrorOf(
  status: number,
  code: string | null,
  message: string | null,
  retryAfterSeconds: number | null
): PeopleProfileUpdateError {
  if (status === 429 || code === 'rate_limited') {
    return { kind: 'rate-limited', retryAfterSeconds: retryAfterSeconds ?? 1 }
  }
  if (status === 400 || status === 409 || status === 422) {
    return { kind: 'validation', field: profileErrorFieldOf(code), code, message }
  }
  return peopleErrorOf(status, code, retryAfterSeconds)
}
