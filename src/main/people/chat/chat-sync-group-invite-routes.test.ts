import { expect, it, vi } from 'vitest'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import type { SyncAuth } from '../people-sync-client'
import { chatSyncGroupInviteRoutes } from './chat-sync-group-invite-routes'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the routes only pass it on.
const AUTH = {} as SyncAuth
const GROUP = ConversationIdSchema.parse('0190d1a0-0000-7000-8000-000000000001')
const ROOT = `/v2/chat/conversations/${GROUP}`
const LINK = {
  id: 'inv_1',
  conversation_id: GROUP,
  token: null,
  url: null,
  token_hint: 'g_Zt4b',
  created_by_account_id: 'acct_me',
  created_at: '2027-01-02T08:00:00Z',
  show_name_in_preview: false,
  requires_approval: true
}

function routes(answer: unknown) {
  const call = vi.fn(async (..._args: unknown[]) => answer)
  return { call, api: chatSyncGroupInviteRoutes(call) }
}

it('lists links whose token the service no longer has', async () => {
  const { api } = routes({ invites: [LINK, { ...LINK, id: undefined, invite_id: 'inv_2' }] })
  const links = await api.listGroupInvites(AUTH, GROUP)
  expect(links.map((link) => [link.invite_id, link.token, link.token_hint])).toEqual([
    ['inv_1', null, 'g_Zt4b'],
    ['inv_2', null, 'g_Zt4b']
  ])
  expect(links[0]).toMatchObject({ show_name_in_preview: false, requires_approval: true })
})

it('sends the preview choices only when they differ, and changes them in place', async () => {
  const { api, call } = routes({ invite: LINK })
  await api.createGroupInvite(AUTH, {
    conversationId: GROUP,
    showNameInPreview: true,
    requiresApproval: false
  })
  await api.createGroupInvite(AUTH, {
    conversationId: GROUP,
    showNameInPreview: false,
    requiresApproval: true
  })
  await api.updateGroupInvite(AUTH, {
    conversationId: GROUP,
    inviteId: 'inv_1',
    showNameInPreview: true
  })
  await api.revokeGroupInvite(AUTH, { conversationId: GROUP, inviteId: 'inv_1' })
  expect(call.mock.calls.map(([, ...rest]) => rest)).toEqual([
    ['POST', `${ROOT}/invites`, {}],
    ['POST', `${ROOT}/invites`, { show_name_in_preview: false, requires_approval: true }],
    ['PATCH', `${ROOT}/invites/inv_1`, { show_name_in_preview: true }],
    ['DELETE', `${ROOT}/invites/inv_1`]
  ])
})

it('reads a join that still waits for an admin', async () => {
  const { api } = routes({ status: 'pending_approval', join_request_id: 'r1' })
  expect(await api.acceptGroupInvite(AUTH, 'g_x')).toBeNull()
})

it('reads and answers join requests', async () => {
  const request = {
    request_id: 'r1',
    conversation_id: GROUP,
    account_id: 'acct_ida',
    display_name: 'Ida Solberg',
    handle: null,
    avatar_url: null,
    invite_id: 'inv_1',
    status: 'pending',
    created_at: '2027-01-02T08:00:00Z',
    decided_at: null
  }
  const list = routes({ join_requests: [request] })
  expect(await list.api.listGroupJoinRequests(AUTH, GROUP)).toHaveLength(1)
  const answer = routes({ join_request: { ...request, status: 'approved' } })
  for (const decision of ['approve', 'decline'] as const) {
    await answer.api.decideGroupJoinRequest(AUTH, {
      conversationId: GROUP,
      requestId: 'r1',
      decision
    })
  }
  expect(answer.call.mock.calls.map(([, ...rest]) => rest)).toEqual([
    ['POST', `${ROOT}/join-requests/r1/approve`],
    ['POST', `${ROOT}/join-requests/r1/decline`]
  ])
})
