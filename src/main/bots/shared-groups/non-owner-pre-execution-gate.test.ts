import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gatePrivateBotNonOwnerTurn } from '../../p2p/p2p-private-bot-gate'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { BotItemOwnerWatch } from '../bot-item-owed-mail'
import { botItemsPeopleStoreFile } from '../bot-items-people-scope'
import { BotItemsStore } from '../bot-items-store'
import { makeTestBot } from '../bot.test-fixture'
import {
  BOT_ID,
  DM_CONV_ID,
  OWNER_ID,
  PEER_ID,
  RUN_ID,
  makeClaimedRun
} from './desktop-shared-group-bot-runner.test-fixture'
import {
  parseBotItemOwnerReply,
  PRE_EXEC_APPROVAL_TIMEOUT_MS,
  PRE_EXEC_TIMED_OUT_REASON
} from './non-owner-pre-execution-gate'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import { createRuntimeBotItemsPort } from './people-bot-items-port'
import { SharedBotPendingApprovalRegistry } from './shared-bot-pending-approvals'

const QUESTION = 'Approve request from Ben?'

describe('parseBotItemOwnerReply', () => {
  it.each([
    '不同意',
    '不要',
    '先等等？',
    '谁让你执行的？',
    'no',
    'ok',
    'Who asked for this?',
    'Approve & run?',
    'do not approve & run',
    '> Approve & run',
    '"Approve & run"',
    'he said → Approve & run',
    'Approve & run\nDecline',
    'Always trust nobody',
    'Always trust\nbut only today',
    '',
    ' \n\t '
  ])('takes %j for no decision', (text) => {
    expect(parseBotItemOwnerReply({ text }, QUESTION)).toBeNull()
  })

  it.each([
    ['Approve & run', { decision: 'approve' }],
    ['  approve  and run \n', { decision: 'approve' }],
    [`${QUESTION} → Approve & run`, { decision: 'approve' }],
    ['Approve & run\nKeep it short', { decision: 'approve', guidance: 'Keep it short' }],
    ['Always trust', { decision: 'approve_and_trust' }],
    ['Decline', { decision: 'deny' }],
    ['cancel', { decision: 'deny' }],
    ['Decline\nNot this week', { decision: 'deny', guidance: 'Not this week' }]
  ])('reads the choice %j', (text, response) => {
    expect(parseBotItemOwnerReply({ text }, QUESTION)).toEqual(response)
  })

  it('declines a canceled Item', () => {
    expect(parseBotItemOwnerReply({ canceled: true })).toEqual({ decision: 'deny' })
  })
})

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

/** A Private Mode request from Ben, waiting on a real Bot Item. */
async function openGate() {
  const dir = mkdtempSync(join(tmpdir(), 'pre-execution-gate-'))
  const scope = { accountId: OWNER_ID, conversationId: DM_CONV_ID }
  const store = BotItemsStore.open(botItemsPeopleStoreFile(dir, scope))
  const ownerWatch = new BotItemOwnerWatch()
  const remote = new Proxy(store, {
    get:
      (target, key) =>
      async (...args: unknown[]) =>
        Reflect.apply(Reflect.get(target, key), target, args)
  })
  const people = {
    ownerWatch,
    store: () => remote,
    changed: (_: unknown, items: { uid: string }[]) => ownerWatch.notify(items)
  }
  const botItems = createRuntimeBotItemsPort(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the port reads only `botItems.people`.
    () => ({ botItems: { people } }) as unknown as KnotportRuntimeService
  )
  const add = vi.spyOn(botItems, 'add')
  const trustStore = createInMemoryNonOwnerTrustStore({})
  const registry = new SharedBotPendingApprovalRegistry()
  const abort = new AbortController()
  const { frozen_identity } = makeClaimedRun()
  const policy = resolveTurnToolPolicy(
    { ...frozen_identity, requester_account_id: PEER_ID, is_owner_request: false },
    { sandboxRoot: '/tmp/knotport-test-sandboxes' }
  )
  const settled = vi.fn()
  const done = gatePrivateBotNonOwnerTurn({
    bot: makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' }),
    peerEndpointId: 'person:ben:device-1',
    peerDisplayName: 'Ben',
    runId: RUN_ID,
    triggerBody: 'Delete the staging database',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only these fields.
    turnCtx: {
      sessionId: 'session-1',
      conversationId: DM_CONV_ID,
      policy,
      requesterAccountId: PEER_ID,
      requesterDisplayName: 'Ben'
    } as unknown as Parameters<typeof gatePrivateBotNonOwnerTurn>[0]['turnCtx'],
    trustStore,
    approvalRegistry: registry,
    botItems,
    signal: abort.signal,
    onStatus: async () => undefined
  }).then(({ gate }) => settled(gate))
  cleanups.push(() => {
    abort.abort()
    store.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  await vi.waitFor(() => expect(registry.list()).toHaveLength(1))
  const uid = (await add.mock.results[0]!.value).uid
  const asks = () =>
    store
      .events(uid, 0, 100)
      .filter(({ actor, kind }) => actor.kind === 'bot' && kind === 'commented')
  return {
    add,
    asks,
    done,
    registry,
    settled,
    trusted: () => trustStore.isTrusted(BOT_ID, PEER_ID),
    status: () => store.get(uid)!.status,
    reply: (text: string, plain = false) => {
      store.ownerComment(uid, text, { kind: 'owner' }, [], undefined, undefined, undefined, plain)
      ownerWatch.notify([{ uid }])
    },
    closeNote: () =>
      store.events(uid, 0, 100).findLast(({ data }) => data.to === 'canceled')?.data.note,
    dismiss: () => {
      store.ownerDismiss([uid], { kind: 'owner' })
    },
    notify: () => ownerWatch.notify([{ uid }])
  }
}

describe('the gate on a Bot Item', () => {
  it('asks again on the same Item after an unclear reply, then takes the choice', async () => {
    const gate = await openGate()

    gate.reply('不同意')
    await vi.waitFor(() => expect(gate.asks()).toHaveLength(2))
    gate.reply('谁让你执行的？')
    await vi.waitFor(() => expect(gate.asks()).toHaveLength(3))

    expect(gate.settled).not.toHaveBeenCalled()
    expect(gate.status()).toBe('needs_you')
    expect(gate.registry.list()).toHaveLength(1)
    expect(JSON.stringify(gate.asks().at(-1)!.data)).toContain('nothing has run')
    expect(gate.add).toHaveBeenCalledTimes(1)

    gate.reply('Approve & run\nKeep it short')
    await gate.done
    expect(gate.settled).toHaveBeenCalledWith({
      outcome: 'approved',
      ownerApproved: true,
      trusted: false,
      guidance: 'Keep it short'
    })
    expect(gate.trusted()).toBe(false)
  })

  it('takes a choice that arrives while it is asking again', async () => {
    const gate = await openGate()

    gate.reply('先等等？')
    gate.reply('Decline')
    await gate.done

    expect(gate.settled).toHaveBeenCalledWith({ outcome: 'declined' })
  })

  it('trusts the requester only on the trust choice', async () => {
    const gate = await openGate()

    gate.reply('Always trust nobody')
    await vi.waitFor(() => expect(gate.asks()).toHaveLength(2))
    expect(gate.trusted()).toBe(false)

    gate.reply('Always trust')
    await gate.done
    expect(gate.trusted()).toBe(true)
  })

  it('ignores a plain comment, which answers no question', async () => {
    const gate = await openGate()

    gate.reply('Approve & run', true)
    gate.reply('Decline')
    await gate.done

    expect(gate.settled).toHaveBeenCalledWith({ outcome: 'declined' })
  })

  it('declines a dismissed request instead of asking about an earlier reply', async () => {
    const gate = await openGate()

    gate.dismiss()
    gate.notify()
    await gate.done

    expect(gate.settled).toHaveBeenCalledWith({ outcome: 'declined' })
    expect(gate.asks()).toHaveLength(1)
  })

  it('stops waiting for an owner who never answers, even after an unclear reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      const gate = await openGate()
      gate.reply('later')
      await vi.waitFor(() => expect(gate.asks()).toHaveLength(2))

      await vi.advanceTimersByTimeAsync(PRE_EXEC_APPROVAL_TIMEOUT_MS)
      await gate.done

      expect(gate.settled).toHaveBeenCalledWith({ outcome: 'declined', timedOut: true })
      expect(gate.registry.list()).toEqual([])
      expect(gate.status()).toBe('canceled')
      expect(gate.closeNote()).toBe(PRE_EXEC_TIMED_OUT_REASON)
    } finally {
      vi.useRealTimers()
    }
  })

  it('still takes the approval card after an unclear reply', async () => {
    const gate = await openGate()

    gate.reply('不要')
    await vi.waitFor(() => expect(gate.asks()).toHaveLength(2))
    gate.registry.resolveLocalApproval('session-1', `pre-exec:${RUN_ID}`, { decision: 'approve' })
    await gate.done

    expect(gate.settled).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'approved' }))
  })
})
