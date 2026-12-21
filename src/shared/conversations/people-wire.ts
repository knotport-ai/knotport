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
  type ContactRemark,
  type ContactRequest,
  type Person,
  type Presence,
  type SentContactRequest
} from './people'
import { InlineAvatarWire, personAvatarDescriptorOf } from './people-account-wire'
export { parseServiceError, isDevicePendingReviewCode, peopleErrorOf } from './people-error-wire'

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
    createdAt: z.string(),
    // Contact-list rows only. A service that does not sync remarks leaves the key out.
    remark: z.string().nullish(),
    remarkUpdatedAt: z.string().nullish()
  })
)

const ContactRemarkWire = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    remark: z.string().nullable(),
    remarkUpdatedAt: z.string().nullable()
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

/** A contact and your remark for them; the remark is unset when the service does not sync remarks. */
export type ContactRow = Contact & Partial<ContactRemark>

/** `GET /v1/cloud/contacts`. */
export function parseContacts(value: unknown): ContactRow[] {
  return rowsOf(value, 'contacts', ContactSummaryWire)
    .filter((row) => !row.contactKind)
    .map((row) => ({
      person: personOf(row),
      since: row.createdAt,
      ...(Object.hasOwn(row, 'remark')
        ? { remark: row.remark ?? null, remarkUpdatedAt: row.remarkUpdatedAt ?? null }
        : {})
    }))
}

/** `PUT /v1/cloud/contacts/:id/remark`: what is stored now, which may not be what was sent. */
export function parseContactRemark(value: unknown): ContactRemark & { accountId: AccountId } {
  return ContactRemarkWire.parse(value)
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

export type ContactRemarkWrite = {
  /** Null clears it. */
  remark: string | null
  /** Keeps a remark that was ever set or cleared, from any device. */
  onlyIfUnset: boolean
}

export function contactRequestBody(
  to: AccountId,
  note: string | null
): { peerAccountId: string; message: string | null } {
  return { peerAccountId: to, message: note?.trim() || null }
}

/** The service requires both keys and refuses any other. */
export function contactRemarkBody(input: ContactRemarkWrite): ContactRemarkWrite {
  return { remark: input.remark, onlyIfUnset: input.onlyIfUnset }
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
