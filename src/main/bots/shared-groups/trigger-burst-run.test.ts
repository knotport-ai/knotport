import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import { AVA, CONV_ID } from '../../people/chat/chat-store-test-fixtures'
import { makeTestBot } from '../bot.test-fixture'
import type { DesktopBotRuntimeAdapter } from './desktop-bot-runtime-adapter'
import { createDesktopSharedGroupBotRunner } from './desktop-shared-group-bot-runner'
import { BOT_ID, makeClaimedRun, withAuth } from './desktop-shared-group-bot-runner.test-fixture'
import { makeDirectChat, messageIdAt, type ChatLine } from './people-direct-chat.test-fixture'
import type { SharedConversationContextSnapshot } from './shared-group-bot-runner-types'
import { requestBurst } from './trigger-burst-run'

let home: string

// A run prepares its conversation's shared folder under the home folder.
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'knotport-trigger-burst-'))
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

const PARTS: ChatLine[] = [
  [1, AVA, 'hey'],
  [2, AVA, '@Research Bot'],
  [3, AVA, 'the Q3 numbers'],
  [4, AVA, 'by region']
]

const runFor = (sequence: number, joinedIn = false): ClaimedAgentRunSnapshot => {
  const base = makeClaimedRun()
  const shared = {
    conversation_id: CONV_ID,
    trigger_message_id: messageIdAt(sequence),
    owner_account_id: AVA,
    requester_account_id: AVA,
    trigger_kind: joinedIn ? ('join_in' as const) : ('mention' as const)
  }
  return {
    ...base,
    ...shared,
    run_id: `0193a610-3300-7000-8001-11223344550${sequence}`,
    frozen_identity: {
      ...base.frozen_identity,
      ...shared,
      trigger_message_sequence: sequence,
      joined_in: joinedIn
    }
  }
}

/** Everything below was waiting when the app started, so no turn holds on for another message. */
function startRunner(runs: readonly ClaimedAgentRunSnapshot[]) {
  const { chat } = makeDirectChat(PARTS, { secondsApart: 4 })
  const prompts: string[] = []
  const replied: string[] = []
  const quiet: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner calls only the client methods stubbed here.
  const chatClient = {
    listPendingAgentRuns: vi.fn(async () => runs),
    claimAgentRun: vi.fn(async (_auth, { runId }) => runs.find((run) => run.run_id === runId)!),
    heartbeatAgentRun: vi.fn(async () => ({
      lease_expires_at: '2026-12-22T11:00:00.000Z',
      state: 'working' as const
    })),
    completeAgentRun: vi.fn(async (_auth, { runId, outcome }) => {
      if (outcome === 'quiet') {
        quiet.push(runId)
      }
      return {
        ...runs.find((run) => run.run_id === runId)!,
        state: outcome,
        reply_message_id: null,
        failure_code: null,
        completed_at: '2026-12-22T11:00:00.000Z',
        offline_notified_at: null
      }
    }),
    sendMessage: vi.fn(async (_auth, { runId }) => {
      replied.push(runId ?? '')
      return {}
    })
  } as unknown as ChatSyncClient
  const runtimeAdapter: DesktopBotRuntimeAdapter = {
    runTurn: vi.fn(async (input) => {
      prompts.push(input.prompt)
      return { replyText: 'Here they are.' }
    }),
    stopSession: vi.fn(async () => {})
  }
  const errors: unknown[] = []
  const handle = createDesktopSharedGroupBotRunner({
    chat,
    chatClient,
    withAuth,
    listBots: () => [makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })],
    runtimeAdapter,
    onError: (error) => errors.push(error)
  })
  return { handle, prompts, replied, quiet, errors }
}

describe('a request sent as several short messages', () => {
  it('is read whole by the one turn its mention starts', async () => {
    const mention = runFor(2)
    const { handle, prompts, replied, errors } = startRunner([mention])
    await handle.onSignedIn()
    await vi.waitFor(() => expect(replied).toEqual([mention.run_id]))

    expect(errors).toEqual([])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(
      `Trigger message (${messageIdAt(2)}) with 3 more messages from the same sender (10:00:04–10:00:16):\n`
    )
    expect(prompts[0]).toContain('hey @Research Bot the Q3 numbers by region')
    expect(prompts[0]).toContain('"burst":{"n":4,"from_seq":1,"span":"10:00:04–10:00:16"}')
    handle.dispose()
  })

  it('gets one reply when each of its messages queued a join-in run', async () => {
    const runs = [1, 2, 3, 4].map((sequence) => runFor(sequence, true))
    const { handle, prompts, replied, quiet, errors } = startRunner(runs)
    await handle.onSignedIn()
    await vi.waitFor(() => {
      expect(replied).toHaveLength(1)
      expect(quiet).toHaveLength(3)
    })

    expect(errors).toEqual([])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('hey @Research Bot the Q3 numbers by region')
    expect(replied).toEqual([runs[3]!.run_id])
    expect([...quiet].sort()).toEqual(runs.slice(0, 3).map((run) => run.run_id))
    handle.dispose()
  })
})

describe('requestBurst', () => {
  const triggerBurst = { text: 'hey @Research Bot', count: 2, span: '10:00:04–10:00:08' }
  const context: SharedConversationContextSnapshot = {
    conversationId: CONV_ID,
    kind: 'direct',
    title: 'Ben',
    triggerText: '@Research Bot',
    triggerSenderAccountId: AVA,
    triggerBurst,
    recentMessages: []
  }
  const free = { mustBeSigned: false }

  it('answers the group of the person who asked', () => {
    expect(requestBurst(runFor(2), context, free)).toBe(triggerBurst)
  })

  it('answers only the trigger where an owner command must be signed', () => {
    expect(requestBurst(runFor(2), context, { mustBeSigned: true })).toBeUndefined()
  })

  it('answers only the trigger for a handoff, or when someone else wrote it', () => {
    expect(
      requestBurst({ ...runFor(2), delegation_id: 'delegation' }, context, free)
    ).toBeUndefined()
    expect(
      requestBurst(runFor(2), { ...context, triggerSenderAccountId: undefined }, free)
    ).toBeUndefined()
  })
})
