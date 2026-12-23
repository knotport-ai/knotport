import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  ClientMessageIdSchema,
  type ConversationId,
  type MessageView
} from '../../../shared/conversations/chat-view'
import { projectBurstGroups } from '../../../shared/conversations/burst-group'
import { messageIdAt } from './people-direct-chat.test-fixture'
import {
  DM_CONV_ID,
  makeClaimedRun,
  OWNER_ID,
  PEER_ID
} from './desktop-shared-group-bot-runner.test-fixture'
import { TriggerBurstHolds, type TriggerBurstOutcome } from './trigger-burst-hold'

const START = new Date(2026, 11, 22, 10, 0, 0).getTime()

function harness() {
  const messages: MessageView[] = []
  const listeners = new Set<(conversationId: ConversationId) => void>()
  const holds = new TriggerBurstHolds({
    readBurst: async ({ triggerMessageId }) => {
      const items = projectBurstGroups(messages)
      for (const item of items) {
        const parts = item.kind === 'burst' ? item.burst.parts : [item.message]
        if (parts.some((part) => part.serverId === triggerMessageId)) {
          return { parts, isTail: messages.at(-1)?.clientId === parts.at(-1)?.clientId }
        }
      }
      return null
    },
    onConversationChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  })
  const outcomes = new Map<number, TriggerBurstOutcome>()
  const controllers = new Map<number, AbortController>()
  const send = (body: string, overrides: Partial<MessageView> = {}): number => {
    const sequence = messages.length + 1
    messages.push({
      clientId: ClientMessageIdSchema.parse(messageIdAt(sequence)),
      serverId: messageIdAt(sequence),
      conversationId: DM_CONV_ID,
      serverSeq: sequence,
      senderId: OWNER_ID,
      senderKind: 'person',
      kind: 'text',
      body,
      createdAt: new Date().toISOString(),
      state: 'sent',
      failureReason: null,
      ...overrides
    })
    listeners.forEach((listener) => listener(DM_CONV_ID))
    return sequence
  }
  const run = (sequence: number, joinedIn = false, live = true): void => {
    const base = makeClaimedRun()
    const claimed: ClaimedAgentRunSnapshot = {
      ...base,
      run_id: `run-${sequence}`,
      trigger_message_id: messageIdAt(sequence),
      trigger_kind: joinedIn ? 'join_in' : 'mention',
      frozen_identity: { ...base.frozen_identity, joined_in: joinedIn }
    }
    const controller = new AbortController()
    controllers.set(sequence, controller)
    void holds
      .wait(claimed, { live, signal: controller.signal })
      .then((outcome) => outcomes.set(sequence, outcome))
  }
  return { holds, send, run, outcomes, controllers }
}

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

describe('TriggerBurstHolds', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts a complete request with no wait', async () => {
    const h = harness()
    h.run(h.send('@Research Bot summarize the release notes.'))
    await pass(0)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 1 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('runs the answering run again when it is claimed again after losing its lease', async () => {
    const h = harness()
    h.run(h.send('hey'), true)
    h.run(h.send('about the launch'), true)
    await pass(3_000)
    expect(h.outcomes.get(1)).toEqual({ kind: 'covered' })
    expect(h.outcomes.get(2)).toEqual({ kind: 'run', throughSequence: 2 })

    h.outcomes.clear()
    h.run(2, true, false)
    h.run(1, true, false)
    await pass(3_000)
    expect(h.outcomes.get(2)).toEqual({ kind: 'run', throughSequence: 2 })
    expect(h.outcomes.get(1)).toEqual({ kind: 'covered' })
  })

  it('starts an attachment or quoted request with no wait', async () => {
    const h = harness()
    h.run(h.send('look', { metadata: { attachments: [{ id: 'i1', kind: 'image' }] } }))
    await pass(0)
    expect(h.outcomes.get(1)?.kind).toBe('run')
  })

  it('reads four fragments in one run after a mention', async () => {
    const h = harness()
    h.run(h.send('@Research Bot'))
    for (const body of ['the Q3 numbers', 'by region', 'as a table']) {
      await pass(1_200)
      expect(h.outcomes.size).toBe(0)
      h.send(body)
    }
    await pass(2_499)
    expect(h.outcomes.size).toBe(0)
    await pass(1)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 4 })
  })

  it('gives one run to four join-in fragments and covers the others', async () => {
    const h = harness()
    for (const body of ['hey', 'about the launch', 'who owns it', 'now']) {
      h.run(h.send(body), true)
      await pass(800)
    }
    await pass(3_000)
    expect([...h.outcomes.values()].map(({ kind }) => kind).toSorted()).toEqual([
      'covered',
      'covered',
      'covered',
      'run'
    ])
    expect(h.outcomes.get(4)).toEqual({ kind: 'run', throughSequence: 4 })
  })

  it('lets the message that names the bot lead', async () => {
    const h = harness()
    h.run(h.send('hey'), true)
    await pass(300)
    h.run(h.send('@Research Bot'))
    await pass(300)
    h.run(h.send('the roadmap'), true)
    await pass(3_000)
    expect(h.outcomes.get(2)).toEqual({ kind: 'run', throughSequence: 3 })
    expect(h.outcomes.get(1)).toEqual({ kind: 'covered' })
    expect(h.outcomes.get(3)).toEqual({ kind: 'covered' })
  })

  it('stops waiting the moment the request is complete', async () => {
    const h = harness()
    h.run(h.send('@Research Bot'))
    await pass(1_000)
    const last = h.send('send me the Q3 summary today.')
    await pass(0)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 2 })
    // The last fragment's own run is announced just after its message.
    h.run(last, true)
    await pass(0)
    expect(h.outcomes.get(2)).toEqual({ kind: 'covered' })
  })

  it('answers a mention even when the bot had already joined in', async () => {
    const h = harness()
    h.run(h.send('hey'), true)
    await pass(100)
    const mention = h.send('@Research Bot are you there today?')
    await pass(0)
    expect(h.outcomes.get(1)?.kind).toBe('run')
    h.run(mention)
    await pass(0)
    expect(h.outcomes.get(2)?.kind).toBe('run')
  })

  it('never waits past eight seconds', async () => {
    const h = harness()
    h.run(h.send('@Bot'))
    for (let at = 2_000; at < 8_000; at += 2_000) {
      await pass(2_000)
      h.send('and')
    }
    await pass(1_999)
    expect(h.outcomes.size).toBe(0)
    await pass(1)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 4 })
  })

  it('stops waiting when someone else speaks', async () => {
    const h = harness()
    h.run(h.send('@Research Bot'))
    await pass(500)
    h.send('hi all', { senderId: PEER_ID })
    await pass(0)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 1 })
  })

  it('drops a canceled run and leaves the rest waiting', async () => {
    const h = harness()
    h.run(h.send('hey'), true)
    await pass(200)
    h.run(h.send('the roadmap'), true)
    await pass(200)
    h.controllers.get(2)!.abort()
    await pass(0)
    expect(h.outcomes.get(2)).toEqual({ kind: 'aborted' })
    await pass(2_500)
    expect(h.outcomes.get(1)).toEqual({ kind: 'run', throughSequence: 2 })
  })

  it('clears its timer when every run is canceled or it is disposed', async () => {
    const h = harness()
    h.run(h.send('hey'))
    await pass(0)
    h.controllers.get(1)!.abort()
    await pass(0)
    expect(vi.getTimerCount()).toBe(0)
    h.run(h.send('the roadmap'))
    await pass(0)
    h.holds.dispose()
    await pass(0)
    expect(h.outcomes.get(2)).toEqual({ kind: 'aborted' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gathers old runs found waiting without making them wait again', async () => {
    const h = harness()
    const sequences = ['hey', 'the roadmap', 'by region'].map((body) => h.send(body))
    await pass(60_000)
    sequences.forEach((sequence) => h.run(sequence, true, false))
    await pass(250)
    expect(h.outcomes.get(3)).toEqual({ kind: 'run', throughSequence: 3 })
    expect(h.outcomes.get(1)).toEqual({ kind: 'covered' })
  })

  it('leaves delegated and storefront runs alone', async () => {
    const h = harness()
    h.send('hey')
    const claimed = makeClaimedRun({
      trigger_kind: 'delegation',
      trigger_message_id: messageIdAt(1)
    })
    await expect(
      h.holds.wait(claimed, { live: true, signal: new AbortController().signal })
    ).resolves.toEqual({ kind: 'run' })
  })
})
