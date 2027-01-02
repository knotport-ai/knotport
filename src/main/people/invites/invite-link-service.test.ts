import { expect, it, vi } from 'vitest'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { PeopleRequestError, type SyncAuth } from '../people-sync-client'
import { inviteCloudRoutes } from './invite-cloud-routes'
import { InviteLinkService } from './invite-link-service'

const TOKEN = `p_${'Ab3_'.repeat(8)}`
const ME = AccountIdSchema.parse('acct_me')
const CHAT = ConversationIdSchema.parse('0190d1a0-0000-7000-8000-000000000001')
const INVITE = { invite: TOKEN, accountId: ME }
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the routes only pass it on.
const AUTH = {} as SyncAuth

function service(answer: (method: string, path: string, body?: unknown) => unknown) {
  const call = vi.fn(async (_auth: SyncAuth, method: string, path: string, body?: unknown) =>
    answer(method, path, body)
  )
  const ports = {
    cloud: inviteCloudRoutes(call),
    account: vi.fn((): string | null => 'acct_me'),
    withAuth: async <T>(run: (auth: SyncAuth) => Promise<T>) => ({
      status: 'ok' as const,
      value: await run(AUTH)
    }),
    saved: { accept: <T>(_invite: string, accept: () => Promise<T>) => accept() },
    onConnected: vi.fn(async () => {}),
    onJoined: vi.fn(async () => {})
  }
  return { invites: new InviteLinkService(ports), ports, call }
}

const CONNECTED = {
  status: 'connected',
  kind: 'personal',
  contact: { account_id: 'acct_noa', display_name: 'Noa Lind' },
  conversation_id: null
}

it('only reads an invite when it resolves one', async () => {
  const { invites, call, ports } = service(() => ({
    invite: { status: 'expired', relationship: 'none' }
  }))
  const result = await invites.resolve(INVITE)
  expect(result).toMatchObject({ ok: true, value: { status: 'expired' } })
  expect(call.mock.calls.map(([, method, path, body]) => [method, path, body])).toEqual([
    ['POST', '/v1/cloud/invites/resolve', { invite: TOKEN }]
  ])
  expect(ports.onConnected).not.toHaveBeenCalled()
})

it('reads contacts again before a new contact’s chat opens, and says when that read fails', async () => {
  const { invites, ports } = service(() => CONNECTED)
  ports.onConnected.mockRejectedValueOnce(new Error('offline'))
  expect(await invites.redeem(INVITE)).toMatchObject({
    ok: true,
    value: {
      redemption: { kind: 'personal', accountId: 'acct_noa', conversationId: null },
      chatVerified: false
    }
  })
  expect(ports.onConnected).toHaveBeenCalledTimes(1)
  expect(ports.onJoined).not.toHaveBeenCalled()
})

it('sends the invite as it was written', async () => {
  const { invites, call } = service(() => ({ invite: { status: 'expired', relationship: 'none' } }))
  const invite = `https://allchat.knotport.com/claim/${TOKEN}?from=mail`
  await invites.resolve({ invite, accountId: ME })
  await invites.redeem({ invite, accountId: ME })
  expect(call.mock.calls.map(([, , , body]) => body)).toEqual([{ invite }, { invite }])
})

it('uses no invite for an account other than the one it was read for', async () => {
  const { invites, ports, call } = service(() => CONNECTED)
  ports.account.mockReturnValue('acct_other')
  expect(await invites.redeem(INVITE)).toEqual({ ok: false, error: { kind: 'off' } })
  expect(await invites.resolve(INVITE)).toEqual({ ok: false, error: { kind: 'off' } })
  expect(call).not.toHaveBeenCalled()
})

it('reads an accepted invite’s chat again without accepting it again', async () => {
  const { invites, ports, call } = service(() => ({ ...CONNECTED, conversation_id: CHAT }))
  const result = await invites.redeem(INVITE)
  if (!result.ok || result.value.redemption.outcome !== 'opened') {
    throw new Error('not opened')
  }
  expect(result.value.chatVerified).toBe(true)
  expect(ports.onConnected).toHaveBeenLastCalledWith('acct_noa', CHAT)
  const again = { accountId: ME, accepted: result.value.redemption }
  ports.onConnected.mockRejectedValueOnce(new Error('offline'))
  expect(await invites.prepareChat(again)).toEqual({ ok: false, error: { kind: 'unreachable' } })
  expect(await invites.prepareChat(again)).toEqual({ ok: true, value: undefined })
  expect(ports.onConnected).toHaveBeenCalledTimes(3)
  expect(call).toHaveBeenCalledTimes(1)

  ports.account.mockReturnValue('acct_other')
  expect(await invites.prepareChat(again)).toEqual({ ok: false, error: { kind: 'off' } })
  expect(ports.onConnected).toHaveBeenCalledTimes(3)
})

it('joins nothing while an admin still has to approve', async () => {
  const { invites, ports } = service(() => ({
    status: 'pending_approval',
    kind: 'group',
    conversation: null,
    conversation_id: null,
    join_request_id: 'r1'
  }))
  expect(await invites.redeem(INVITE)).toEqual({
    ok: true,
    value: { redemption: { outcome: 'pending_approval' }, chatVerified: false }
  })
  expect(ports.onJoined).not.toHaveBeenCalled()
})

it('makes, lists and turns off personal links', async () => {
  const row = {
    invite_id: 'inv/1',
    token_hint: 'p_Ab3_',
    status: 'valid',
    use_count: 0,
    expires_at: '2027-01-09T00:00:00Z',
    created_at: '2027-01-02T00:00:00Z'
  }
  const { invites, call } = service((method) =>
    method === 'GET'
      ? { invites: [row] }
      : { invite: method === 'POST' ? { ...row, token: TOKEN } : { ...row, status: 'revoked' } }
  )
  expect(await invites.createPersonal({ expiresInDays: 7 })).toMatchObject({
    ok: true,
    value: { url: `https://knotport.com/invite/${TOKEN}` }
  })
  expect(await invites.listPersonal()).toMatchObject({ ok: true, value: [{ inviteId: 'inv/1' }] })
  expect(await invites.revokePersonal('inv/1')).toMatchObject({
    ok: true,
    value: { status: 'revoked' }
  })
  expect(call.mock.calls.map(([, method, path]) => `${method} ${path}`)).toEqual([
    'POST /v1/cloud/invites/personal',
    'GET /v1/cloud/invites/personal',
    'DELETE /v1/cloud/invites/personal/inv%2F1'
  ])
})

it('asks nothing while signed out, and drops an answer for an account that left', async () => {
  const { invites, ports, call } = service(() => CONNECTED)
  ports.account.mockReturnValueOnce(null)
  expect(await invites.redeem(INVITE)).toEqual({ ok: false, error: { kind: 'off' } })
  expect(call).not.toHaveBeenCalled()
  ports.account.mockReturnValueOnce('acct_me').mockReturnValueOnce('acct_other')
  expect(await invites.redeem(INVITE)).toEqual({ ok: false, error: { kind: 'off' } })
})

it('says why an invite was refused without repeating it', async () => {
  const { invites } = service(() => {
    throw new PeopleRequestError(409, 'INVITE_EXHAUSTED', null, `no ${TOKEN}`)
  })
  const result = await invites.redeem(INVITE)
  expect(result).toEqual({ ok: false, error: { kind: 'refused', reason: 'exhausted' } })
  expect(JSON.stringify(result)).not.toContain(TOKEN)
})
