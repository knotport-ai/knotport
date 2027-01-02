import { describe, expect, it } from 'vitest'
import {
  createPersonalInviteBody,
  inviteErrorOf,
  parseCreatedPersonalInvite,
  parsePersonalInvites,
  parseRedeemedInvite,
  parseResolvedInvite
} from './invite-wire'

const TOKEN = `p_${'a1B2'.repeat(8)}`
const CONVERSATION = '0190d1a0-0000-7000-8000-000000000001'
const ROW = {
  invite_id: 'inv_1',
  token_hint: 'p_a1B2',
  status: 'valid',
  note: null,
  max_uses: null,
  use_count: 0,
  expires_at: '2027-01-09T08:22:18.753043Z',
  revoked_at: null,
  created_at: '2027-01-02T08:22:18.751140Z'
}

describe('invite wire', () => {
  it('reads a group that keeps its name to its members', () => {
    const preview = parseResolvedInvite({
      invite: {
        status: 'valid',
        relationship: 'none',
        kind: 'group',
        group_name: null,
        show_name_in_preview: false,
        group_avatar_seed: 'seed',
        inviter: { display_name: 'Noa Lind' },
        member_count: 4,
        bot_count: 1,
        requires_approval: true,
        expires_at: null
      }
    })
    expect(preview.group).toEqual({
      name: null,
      avatarSeed: 'seed',
      memberCount: 4,
      botCount: 1,
      requiresApproval: true
    })
    expect(preview.inviter).toEqual({
      name: 'Noa Lind',
      handle: null,
      avatarUrl: null,
      avatarSeed: null
    })
  })

  it('hides a name the link keeps private, even when the answer carries it', () => {
    const named = (show_name_in_preview?: boolean) =>
      parseResolvedInvite({
        invite: {
          status: 'valid',
          relationship: 'none',
          kind: 'group',
          group_name: 'Spring launch',
          show_name_in_preview
        }
      }).group?.name
    expect(named(false)).toBeNull()
    expect(named(true)).toBe('Spring launch')
    expect(named()).toBe('Spring launch')
  })

  it('reads an ended link that carries no details', () => {
    expect(
      parseResolvedInvite({ invite: { status: 'exhausted', relationship: 'pending_approval' } })
    ).toEqual({
      status: 'exhausted',
      relationship: 'pending_approval',
      kind: null,
      inviter: null,
      note: null,
      expiresAt: null,
      group: null
    })
  })

  it('never takes a status it does not know for a usable link', () => {
    const preview = parseResolvedInvite({ invite: { status: 'paused', relationship: 'none' } })
    expect(preview.status).toBe('invalid')
  })

  it('reads what accepting led to', () => {
    const contact = { account_id: 'acct_noa', display_name: 'Noa Lind', handle: 'noa' }
    expect(
      parseRedeemedInvite({
        status: 'connected',
        kind: 'personal',
        contact,
        conversation_id: null
      })
    ).toEqual({
      outcome: 'opened',
      kind: 'personal',
      accountId: 'acct_noa',
      name: 'Noa Lind',
      conversationId: null
    })
    expect(
      parseRedeemedInvite({
        status: 'already_member',
        kind: 'group',
        conversation: null,
        conversation_id: CONVERSATION
      })
    ).toEqual({ outcome: 'opened', kind: 'group', conversationId: CONVERSATION })
    expect(
      parseRedeemedInvite({
        status: 'pending_approval',
        kind: 'group',
        conversation: null,
        join_request_id: 'r1',
        conversation_id: null
      })
    ).toEqual({ outcome: 'pending_approval' })
  })

  it('sends only documented fields, and only the ones chosen', () => {
    expect(createPersonalInviteBody({})).toEqual({})
    expect(createPersonalInviteBody({ note: '  Hi ', expiresInDays: 7, maxUses: 5 })).toEqual({
      note: 'Hi',
      expires_in_days: 7,
      max_uses: 5
    })
  })

  it('has the link only in the answer that makes it', () => {
    const created = parseCreatedPersonalInvite({
      invite: { ...ROW, token: TOKEN, url: 'https://elsewhere.example/x' }
    })
    expect(created.url).toBe(`https://knotport.com/invite/${TOKEN}`)
    const [listed] = parsePersonalInvites({ invites: [ROW, { broken: true }] })
    expect(listed).toMatchObject({ inviteId: 'inv_1', tokenHint: 'p_a1B2' })
    expect(listed).not.toHaveProperty('url')
    expect(() => parseCreatedPersonalInvite({ invite: ROW })).toThrow()
  })

  it('names each refusal', () => {
    const reason = (status: number, code: string | null) => inviteErrorOf(status, code, null)
    expect(reason(403, 'INVITE_UNABLE_TO_JOIN')).toEqual({
      kind: 'refused',
      reason: 'unable-to-join'
    })
    expect(reason(409, 'nearby_confirmation_required')).toEqual({
      kind: 'refused',
      reason: 'nearby-confirmation'
    })
    expect(reason(404, 'INVITE_CODE_INVALID')).toEqual({ kind: 'refused', reason: 'code-invalid' })
    // A service from before invites has no such route.
    expect(reason(404, null)).toEqual({ kind: 'refused', reason: 'unsupported' })
    expect(reason(503, null)).toEqual({ kind: 'unreachable' })
    expect(inviteErrorOf(429, 'RATE_LIMITED', 90)).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: 90
    })
  })
})
