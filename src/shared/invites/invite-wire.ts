// The service's JSON for `/v1/cloud/invites/*`, parsed once where it enters main.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ConversationIdSchema } from '../conversations/chat-view'
import { AccountIdSchema } from '../conversations/people'
import { inviteWebUrl, isInviteToken } from './invite-link'
import type {
  CreatedPersonalInvite,
  CreatePersonalInviteArgs,
  InviteError,
  InvitePreview,
  InviteRedemption,
  InviteRefusal,
  PersonalInvite
} from './invite-view'

const KindWire = lazyZodSchema(() => z.enum(['personal', 'group']))
// A status this build does not know must not read as a usable link.
const StatusWire = lazyZodSchema(() =>
  z.enum(['valid', 'expired', 'revoked', 'exhausted', 'invalid']).catch('invalid')
)
const RelationshipWire = lazyZodSchema(() =>
  z.enum([
    'none',
    'own_invite',
    'already_connected',
    'already_member',
    'pending_approval',
    'unable_to_join'
  ])
)
const CountWire = lazyZodSchema(() => z.number().int().min(0))

const ResolvedWire = lazyZodSchema(() =>
  z.object({
    invite: z.object({
      status: StatusWire,
      relationship: RelationshipWire,
      kind: KindWire.nullish(),
      inviter: z
        .object({
          display_name: z.string().min(1),
          handle: z.string().nullish(),
          avatar_url: z.string().nullish(),
          avatar_seed: z.string().nullish()
        })
        .nullish(),
      note: z.string().nullish(),
      expires_at: z.string().nullish(),
      group_name: z.string().nullish(),
      show_name_in_preview: z.boolean().nullish(),
      group_avatar_seed: z.string().nullish(),
      member_count: CountWire.nullish(),
      bot_count: CountWire.nullish(),
      requires_approval: z.boolean().nullish()
    })
  })
)

const PersonalWire = lazyZodSchema(() =>
  z.object({
    invite_id: z.string().min(1),
    token_hint: z.string(),
    status: StatusWire,
    note: z.string().nullish(),
    max_uses: z.number().int().positive().nullish(),
    use_count: CountWire,
    expires_at: z.string(),
    created_at: z.string()
  })
)

const CreatedPersonalWire = lazyZodSchema(() =>
  PersonalWire.extend({ token: z.string().refine(isInviteToken) })
)

const RedeemedWire = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('personal'),
      status: z.enum(['connected', 'already_connected']),
      contact: z.object({ account_id: AccountIdSchema, display_name: z.string() }),
      conversation_id: ConversationIdSchema.nullish()
    }),
    z.object({
      kind: z.literal('group'),
      status: z.enum(['joined', 'already_member', 'pending_approval']),
      conversation: z.object({ id: ConversationIdSchema }).nullish(),
      conversation_id: ConversationIdSchema.nullish()
    })
  ])
)

export function parseResolvedInvite(value: unknown): InvitePreview {
  const { invite } = ResolvedWire.parse(value)
  return {
    status: invite.status,
    relationship: invite.relationship,
    kind: invite.kind ?? null,
    inviter: invite.inviter
      ? {
          name: invite.inviter.display_name,
          handle: invite.inviter.handle ?? null,
          avatarUrl: invite.inviter.avatar_url ?? null,
          avatarSeed: invite.inviter.avatar_seed ?? null
        }
      : null,
    note: invite.note?.trim() || null,
    expiresAt: invite.expires_at ?? null,
    group:
      invite.kind === 'group'
        ? {
            // A link that hides the name keeps it hidden even if an answer carries it all the same.
            name: invite.show_name_in_preview === false ? null : invite.group_name?.trim() || null,
            avatarSeed: invite.group_avatar_seed ?? null,
            memberCount: invite.member_count ?? null,
            botCount: invite.bot_count ?? null,
            requiresApproval: invite.requires_approval ?? false
          }
        : null
  }
}

/** The joined group itself is left out: it can have removed this account again by the time the answer is
 *  here, so it is read as it is now. */
export function parseRedeemedInvite(value: unknown): InviteRedemption {
  const wire = RedeemedWire.parse(value)
  if (wire.kind === 'personal') {
    return {
      outcome: 'opened',
      kind: 'personal',
      accountId: wire.contact.account_id,
      name: wire.contact.display_name,
      conversationId: wire.conversation_id ?? null
    }
  }
  if (wire.status === 'pending_approval') {
    return { outcome: 'pending_approval' }
  }
  return {
    outcome: 'opened',
    kind: 'group',
    conversationId: ConversationIdSchema.parse(wire.conversation_id ?? wire.conversation?.id)
  }
}

export function createPersonalInviteBody(args: CreatePersonalInviteArgs): Record<string, unknown> {
  const note = args.note?.trim()
  return {
    ...(note ? { note } : {}),
    ...(args.expiresInDays === undefined ? {} : { expires_in_days: args.expiresInDays }),
    ...(args.maxUses === undefined ? {} : { max_uses: args.maxUses })
  }
}

function personalInviteOf(wire: z.infer<typeof PersonalWire>): PersonalInvite {
  return {
    inviteId: wire.invite_id,
    tokenHint: wire.token_hint,
    status: wire.status,
    note: wire.note?.trim() || null,
    maxUses: wire.max_uses ?? null,
    useCount: wire.use_count,
    expiresAt: wire.expires_at,
    createdAt: wire.created_at
  }
}

export function parseCreatedPersonalInvite(value: unknown): CreatedPersonalInvite {
  const { invite } = z.object({ invite: CreatedPersonalWire }).parse(value)
  // Built here, so a copied link always leads to Knotport's own website.
  return { ...personalInviteOf(invite), url: inviteWebUrl(invite.token) }
}

export function parsePersonalInvite(value: unknown): PersonalInvite {
  return personalInviteOf(z.object({ invite: PersonalWire }).parse(value).invite)
}

export function parsePersonalInvites(value: unknown): PersonalInvite[] {
  return z
    .object({ invites: z.array(z.unknown()) })
    .parse(value)
    .invites.flatMap((row) => {
      const parsed = PersonalWire.safeParse(row)
      return parsed.success ? [personalInviteOf(parsed.data)] : []
    })
}

const REFUSALS = new Map<string, InviteRefusal>([
  ['INVITE_UNABLE_TO_CONNECT', 'unable-to-connect'],
  ['INVITE_UNABLE_TO_JOIN', 'unable-to-join'],
  ['INVITE_NOT_FOUND', 'not-found'],
  ['INVITE_CODE_INVALID', 'code-invalid'],
  ['INVITE_REVOKED', 'revoked'],
  ['INVITE_EXPIRED', 'expired'],
  ['INVITE_EXHAUSTED', 'exhausted'],
  ['INVITE_SELF', 'own-invite'],
  ['NEARBY_CONFIRMATION_REQUIRED', 'nearby-confirmation'],
  ['CONVERSATION_CLOSED', 'group-closed'],
  ['TOO_MANY_ACTIVE_INVITES', 'too-many-active'],
  ['DEVICE_PENDING_REVIEW', 'device-pending-review']
])

export function inviteErrorOf(
  status: number,
  code: string | null,
  retryAfterSeconds: number | null
): InviteError {
  const normalized = code?.trim().toUpperCase() ?? null
  if (status === 429 || normalized === 'RATE_LIMITED') {
    return { kind: 'rate-limited', retryAfterSeconds: retryAfterSeconds ?? 1 }
  }
  const refusal = normalized ? REFUSALS.get(normalized) : undefined
  if (refusal) {
    return { kind: 'refused', reason: refusal }
  }
  if (status >= 500 || status === 401 || status === 408) {
    return { kind: 'unreachable' }
  }
  // A service from before invites answers its own generic 404 for the whole route.
  return { kind: 'refused', reason: status === 404 ? 'unsupported' : 'other' }
}
