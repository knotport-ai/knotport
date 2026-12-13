// The sync service's JSON for accounts, contacts, presence and contact permissions, parsed once where it
// enters main. Field names are the service's own. A malformed row is dropped instead of failing the
// list it came in, as a malformed response fails only its own request.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  AccountIdSchema,
  ContactRequestIdSchema,
  type AccountId,
  type Contact,
  type ContactPermissions,
  type ContactPermissionsPatch,
  type ContactRequest,
  type PeopleError,
  type Person,
  type Presence,
  type SentContactRequest
} from './people'
import { InlineAvatarWire, personAvatarDescriptorOf } from './people-account-wire'

export { parseContactProfile } from './people-profile-wire'

export {
  accountProfilePatchBody,
  parseAccountProfile,
  parseAccountSecurityOverview,
  parseServiceErrorMessage,
  peopleProfileErrorOf
} from './people-account-wire'

const AccountWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    knotportId: z.string().nullish(),
    kordiId: z.string().nullish(),
    displayName: z.string().nullish(),
    about: z.string().nullish(),
    avatarUrl: z.string().nullish(),
    avatar: InlineAvatarWire.nullish()
  })
)

const ContactSummaryWire = lazyZodSchema(() =>
  AccountWire.extend({
    // Set only on the service's own rows (its support agent), which are not people.
    contactKind: z.string().nullish(),
    createdAt: z.string()
  })
)

const ContactRequestWire = lazyZodSchema(() =>
  z.object({
    requestId: ContactRequestIdSchema,
    status: z.enum(['pending', 'accepted', 'rejected']),
    direction: z.enum(['incoming', 'outgoing']),
    message: z.string().nullish(),
    createdAt: z.string(),
    counterpart: ContactSummaryWire.nullish()
  })
)

const PresenceWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    status: z.enum(['online', 'offline']),
    lastSeenAt: z.string().nullish()
  })
)

const PermissionsWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    agentAccess: z.boolean(),
    cardAccess: z.boolean().optional()
  })
)

const ErrorWire = lazyZodSchema(() =>
  z.object({
    errorCode: z.string().optional(),
    error: z
      .union([
        z.string(),
        z.object({
          code: z.string().optional(),
          message: z.string().optional()
        })
      ])
      .optional(),
    message: z.string().optional(),
    retryAfterSeconds: z.number().int().positive().optional()
  })
)

function personOf(account: z.infer<typeof AccountWire>): Person {
  const knotportId = (account.knotportId ?? account.kordiId)?.trim() || null
  const about = account.about?.trim() || null
  return {
    kind: 'person',
    id: account.accountId,
    knotportId,
    name: account.displayName?.trim() || knotportId || account.accountId,
    ...(about ? { about } : {}),
    avatar: personAvatarDescriptorOf(account.avatarUrl, account.accountId, account.avatar)
  }
}

function rowsOf<T>(value: unknown, key: string, row: z.ZodType<T>): T[] {
  const rows = z.object({ [key]: z.array(z.unknown()) }).parse(value)[key] ?? []
  return rows.flatMap((item) => {
    const parsed = row.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

function requestOf(wire: z.infer<typeof ContactRequestWire>): ContactRequest | null {
  if (!wire.counterpart) {
    return null
  }
  return {
    id: wire.requestId,
    direction: wire.direction,
    person: personOf(wire.counterpart),
    note: wire.message?.trim() || null,
    sentAt: wire.createdAt
  }
}

/** `GET /v1/cloud/auth/me`, and `GET /v1/cloud/accounts/:id/profile` for someone else. */
export function parseAccount(value: unknown): Person {
  return personOf(AccountWire.parse(value))
}

/** `GET /v1/cloud/contacts`. */
export function parseContacts(value: unknown): Contact[] {
  return rowsOf(value, 'contacts', ContactSummaryWire)
    .filter((row) => !row.contactKind)
    .map((row) => ({ person: personOf(row), since: row.createdAt }))
}

/** `GET /v1/cloud/contacts/requests`: pending requests either way. */
export function parseContactRequests(value: unknown): ContactRequest[] {
  return rowsOf(value, 'requests', ContactRequestWire).flatMap((row) => {
    const request = row.status === 'pending' ? requestOf(row) : null
    return request ? [request] : []
  })
}

/** `POST /v1/cloud/contacts/requests`. A request the other person had already sent is accepted instead. */
export function parseSentContactRequest(value: unknown): SentContactRequest {
  const { request } = z.object({ request: ContactRequestWire }).parse(value)
  if (request.status === 'accepted') {
    return { kind: 'contacts' }
  }
  const pending = request.status === 'pending' ? requestOf(request) : null
  if (!pending) {
    throw new Error('invalid_contact_request')
  }
  return { kind: 'requested', request: pending }
}

/** `GET /v1/cloud/presence/contacts`: yours and each contact's. */
export function parsePresence(value: unknown): Partial<Record<AccountId, Presence>> {
  const presence: Partial<Record<AccountId, Presence>> = {}
  for (const row of rowsOf(value, 'accounts', PresenceWire)) {
    presence[row.accountId] =
      row.status === 'online'
        ? { status: 'online' }
        : { status: 'offline', lastSeenAt: row.lastSeenAt?.trim() || null }
  }
  return presence
}

/** `GET /v1/cloud/contacts/permissions`: everyone you restricted in any way. */
export function parsePermissionsList(value: unknown): Partial<Record<AccountId, boolean>> {
  return parsePermissionsDetailsList(value).agentAccess
}

/** `GET /v1/cloud/contacts/permissions`: both agentAccess and cardAccess restriction maps. */
export function parsePermissionsDetailsList(value: unknown): {
  agentAccess: Partial<Record<AccountId, boolean>>
  cardAccess: Partial<Record<AccountId, boolean>>
} {
  const agentAccess: Partial<Record<AccountId, boolean>> = {}
  const cardAccess: Partial<Record<AccountId, boolean>> = {}
  for (const row of rowsOf(value, 'people', PermissionsWire)) {
    agentAccess[row.accountId] = row.agentAccess
    if (row.cardAccess !== undefined) {
      cardAccess[row.accountId] = row.cardAccess
    }
  }
  return { agentAccess, cardAccess }
}

/** `GET` and `PUT /v1/cloud/contacts/:id/permissions`. */
export function parseContactPermissions(value: unknown): ContactPermissions {
  const wire = PermissionsWire.parse(value)
  return {
    person: wire.accountId,
    agentAccess: wire.agentAccess,
    ...(wire.cardAccess !== undefined ? { cardAccess: wire.cardAccess } : {})
  }
}

export function contactRequestBody(
  to: AccountId,
  note: string | null
): { peerAccountId: string; message: string | null } {
  return { peerAccountId: to, message: note?.trim() || null }
}

/** The service refuses keys it does not know, and keeps switches it is not sent. */
export function contactPermissionsBody(
  input: boolean | ContactPermissionsPatch
): ContactPermissionsPatch {
  if (typeof input === 'boolean') {
    return { agentAccess: input }
  }
  return {
    ...(input.agentAccess !== undefined ? { agentAccess: input.agentAccess } : {}),
    ...(input.cardAccess !== undefined ? { cardAccess: input.cardAccess } : {})
  }
}

/** The service's error code, and the wait a rate limit names. */
export function parseServiceError(value: unknown): {
  code: string | null
  retryAfterSeconds: number | null
} {
  const parsed = ErrorWire.safeParse(value)
  if (!parsed.success) {
    return { code: null, retryAfterSeconds: null }
  }
  const nestedCode =
    typeof parsed.data.error === 'string' ? parsed.data.error : parsed.data.error?.code
  return {
    code: parsed.data.errorCode ?? nestedCode ?? null,
    retryAfterSeconds: parsed.data.retryAfterSeconds ?? null
  }
}

export function isDevicePendingReviewCode(code: string | null | undefined): boolean {
  return code?.trim().toUpperCase() === 'DEVICE_PENDING_REVIEW'
}

const REFUSALS = new Map<string, PeopleError>([
  ['self_contact', { kind: 'refused', reason: 'self' }],
  ['blocked_account', { kind: 'refused', reason: 'you-blocked' }],
  ['contact_request_unavailable', { kind: 'refused', reason: 'unavailable' }],
  ['system_contact', { kind: 'refused', reason: 'unavailable' }],
  ['invalid_account_id', { kind: 'not-found' }],
  ['account_missing', { kind: 'not-found' }],
  ['not_found', { kind: 'not-found' }],
  ['contact_not_found', { kind: 'not-found' }]
])

/** What a refused request means, for codes that mean the same on every route. */
export function peopleErrorOf(
  status: number,
  code: string | null,
  retryAfterSeconds: number | null
): PeopleError {
  if (status === 429 || code === 'rate_limited') {
    return { kind: 'rate-limited', retryAfterSeconds: retryAfterSeconds ?? 1 }
  }
  const refusal = code ? REFUSALS.get(code) : undefined
  return refusal ?? (status === 404 ? { kind: 'not-found' } : { kind: 'unreachable' })
}
