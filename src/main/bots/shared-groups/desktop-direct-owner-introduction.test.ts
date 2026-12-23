import { expect, it, vi } from 'vitest'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import { AVA, BEN, CONV_ID } from '../../people/chat/chat-store-test-fixtures'
import { makeTestBot } from '../bot.test-fixture'
import { createDesktopSharedGroupBotRunner } from './desktop-shared-group-bot-runner'
import { BOT_ID, makeClaimedRun, withAuth } from './desktop-shared-group-bot-runner.test-fixture'
import { makeDirectChat, messageIdAt } from './people-direct-chat.test-fixture'

// The folder is made under the real home, which tests never touch.
vi.mock('./conversation-shared-folder', () => ({
  prepareConversationSharedFolder: async () => null
}))

type SharedProfile = { about: string | null } | null

const PROFILE = { about: 'Security lead at Acme' }
const BLOCK = '<people_owner_introduction>'

/** Runs Ava's message to her Bot in the chat with Ben. */
async function runTurn(
  body: string,
  profile: SharedProfile,
  profileAfterTurn: SharedProfile = profile
) {
  const { chat, agentRuns } = makeDirectChat([
    [1, BEN, 'Hi'],
    [2, AVA, body]
  ])
  const base = makeClaimedRun()
  const accounts = { owner_account_id: AVA, requester_account_id: AVA }
  const trigger = { conversation_id: CONV_ID, trigger_message_id: messageIdAt(2) }
  const claimed = makeClaimedRun({
    ...accounts,
    ...trigger,
    frozen_identity: {
      ...base.frozen_identity,
      ...accounts,
      ...trigger,
      requester_display_name: 'Ava'
    }
  })
  let shared = profile
  let prompt = ''
  const sendMessage = vi.fn(async () => ({}))
  const completeAgentRun = vi.fn(async () => ({}))
  const handle = createDesktopSharedGroupBotRunner({
    chat,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner calls only these methods here.
    chatClient: {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(async () => claimed),
      heartbeatAgentRun: vi.fn(async () => ({
        lease_expires_at: '2026-12-22T10:10:00.000Z',
        state: 'working' as const
      })),
      completeAgentRun,
      sendMessage
    } as unknown as ChatSyncClient,
    withAuth,
    listBots: () => [makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })],
    readSharedOwnerProfile: (owner, recipient) =>
      owner === AVA && recipient === BEN ? shared : null,
    runtimeAdapter: {
      runTurn: vi.fn(async (input) => {
        prompt = input.prompt
        shared = profileAfterTurn
        return { replyText: 'Reply' }
      }),
      stopSession: vi.fn(async () => {})
    }
  })
  agentRuns.dispatchAgentRunEvent({
    kind: 'agent_run.queued',
    run: { ...claimed, state: 'queued' }
  })
  await vi.waitFor(() =>
    expect(sendMessage.mock.calls.length + completeAgentRun.mock.calls.length).toBe(1)
  )
  handle.dispose()
  return { prompt, published: sendMessage.mock.calls.length === 1 }
}

it.each(['@Research Bot good morning', '@Research Bot what did we decide about the launch?'])(
  'keeps the owner profile out of an ordinary turn: %s',
  async (body) => {
    const { prompt, published } = await runTurn(body, PROFILE)

    expect(prompt).toContain('requester_display_name: Ava')
    expect(prompt).not.toContain(BLOCK)
    expect(prompt).not.toContain(PROFILE.about)
    expect(published).toBe(true)
  }
)

it('gives the shared profile when the owner asks to be introduced', async () => {
  const { prompt, published } = await runTurn('@Research Bot 向他介绍一下我', PROFILE)

  expect(prompt).toContain(BLOCK)
  expect(prompt).toContain('{"display_name":"Ava","about":"Security lead at Acme"}')
  expect(published).toBe(true)
})

it('gives the name alone when the shared profile has no About', async () => {
  const { prompt } = await runTurn('introduce me', { about: null })

  expect(prompt).toContain('{"display_name":"Ava","about":null}')
})

it('omits a profile this contact may not see, and says to stay with the request', async () => {
  const { prompt, published } = await runTurn('introduce me', null)

  expect(prompt).not.toContain(BLOCK)
  expect(prompt).toContain('<owner_profile_not_shared>')
  expect(published).toBe(true)
})

it.each([
  ['a profile', PROFILE],
  ['a profile without About', { about: null }]
])('does not post an introduction once %s stops being shared', async (_, profile) => {
  expect((await runTurn('introduce me', profile, null)).published).toBe(false)
})

it('does not post an introduction written from an About that has changed', async () => {
  expect((await runTurn('introduce me', PROFILE, { about: 'New' })).published).toBe(false)
})
