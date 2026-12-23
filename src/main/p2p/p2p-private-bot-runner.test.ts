import { describe, expect, it, vi } from 'vitest'
import { BotSchema, type Bot, type BotAgent } from '../../shared/bot-types'
import type { BotConversationModelPolicy } from '../../shared/bots/bot-model-chain'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pPushEvent } from '../../shared/p2p/p2p-events'
import type { P2pActiveTransport, P2pEncryptedEnvelope } from '../../shared/p2p/p2p-wire'
import type { ExecuteBotTurnInput } from '../bots/shared-groups/shared-group-bot-runner-types'
import type * as LedgerModule from '../providers/failover/provider-limit-ledger'
import { createInMemoryNonOwnerTrustStore } from '../bots/shared-groups/non-owner-trust-store'
import {
  MEMBER_BOT_FAILURE_REPLY,
  MEMBER_BOT_FAILURE_REPLY_OWNER_UNAWARE
} from '../bots/shared-groups/non-owner-confinement-enforcement'
import { P2pPrivateBotRunner } from './p2p-private-bot-runner'
import { P2pPrivateService } from './p2p-private-service'
import { createP2pSecretSealer } from './p2p-secret-seal'
import { P2pStoreDb } from './p2p-store-db'
import { P2pTransportMux, type P2pTransportChannel } from './p2p-transport-mux'
import { hardenForThisTest } from '../security/nightly-hardening.test-fixture'

// The folder is made under the real home, which tests never touch.
vi.mock('../bots/shared-groups/conversation-shared-folder', () => ({
  prepareConversationSharedFolder: async () => null
}))

// Failures these turns record stay in a ledger of this file's own: the shared test worker keeps
// one module cache across files, so the process ledger would carry them into other suites.
vi.mock('../providers/failover/provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger() }
})

class InMemoryStatelessRelay {
  private readonly handlers = new Map<
    P2pEndpointId,
    (envelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) => void
  >()
  readonly frames: P2pEncryptedEnvelope[] = []

  channel(localId: P2pEndpointId): P2pTransportChannel {
    return {
      kind: 'stateless_relay',
      isPeerReachable: () => true,
      sendEnvelope: async (peerId, envelope) => {
        const target = this.handlers.get(peerId)
        if (!target) {
          return { delivered: false, reason: 'PEER_OFFLINE' }
        }
        this.frames.push(envelope)
        target(envelope, 'stateless_relay')
        return { delivered: true }
      },
      onEnvelope: (handler) => {
        this.handlers.set(localId, handler)
      },
      onPeerOnline: () => {}
    }
  }
}

function makeBot(id: string, name: string, agent: BotAgent = 'claude'): Bot {
  return BotSchema.parse({
    id,
    hostId: LOCAL_EXECUTION_HOST_ID,
    name,
    avatar: null,
    agent,
    folder: id.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
    folderWorkspaceId: 'fw-1',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: 1_765_216_800_000,
    updatedAt: 1_765_216_800_000
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition')
    }
    await new Promise((r) => setTimeout(r, 10))
  }
}

function createTwoPeers() {
  const relay = new InMemoryStatelessRelay()
  const aliceId: P2pEndpointId = 'person:acct_alice:primary'
  const bobId: P2pEndpointId = 'person:acct_bob:primary'

  const aliceMux = new P2pTransportMux()
  aliceMux.registerChannel(relay.channel(aliceId))
  const bobMux = new P2pTransportMux()
  bobMux.registerChannel(relay.channel(bobId))

  const alice = new P2pPrivateService({
    localEndpointId: aliceId,
    store: new P2pStoreDb({ sealer: createP2pSecretSealer(new Uint8Array(32).fill(1)) }),
    transportMux: aliceMux
  })
  const bob = new P2pPrivateService({
    localEndpointId: bobId,
    store: new P2pStoreDb({ sealer: createP2pSecretSealer(new Uint8Array(32).fill(2)) }),
    transportMux: bobMux
  })
  return { relay, aliceId, bobId, alice, bob }
}

describe('P2pPrivateBotRunner (encrypted @Bot over P2P with zero server storage)', () => {
  it('runs own Bot on encrypted @Bot mention, streams working status, delivers reply to both peers, and keeps relay ciphertext-only', async () => {
    const { relay, aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const aliceEvents: P2pPushEvent[] = []
    const bobEvents: P2pPushEvent[] = []
    alice.onEvent((e) => aliceEvents.push(e))
    bob.onEvent((e) => bobEvents.push(e))

    const executedInputs: ExecuteBotTurnInput[] = []
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      stepThrottleMs: 0,
      executeTurn: async (input) => {
        executedInputs.push(input)
        input.callbacks.onStepEvent({ kind: 'tool', toolName: 'inspect' })
        return { replyText: '**Private reply** from Atlas' }
      }
    })

    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas summarize secret plan',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }],
      peerBundle: bob.getPublicKeyBundle()
    })

    await waitFor(() =>
      bob
        .listPrivateMessages(aliceId)
        .some((m) => m.senderKind === 'bot' && m.body.includes('Atlas'))
    )

    expect(executedInputs).toHaveLength(1)
    expect(executedInputs[0]!.policy.isOwnerRequest).toBe(true)
    expect(executedInputs[0]!.policy.confined).toBe(false)

    // Both local and peer received encrypted working status and final bot reply
    expect(
      aliceEvents.some((e) => e.kind === 'bot_run_status' && e.run.stepLabel === 'Checking details')
    ).toBe(true)
    expect(
      bobEvents.some((e) => e.kind === 'bot_run_status' && e.run.stepLabel === 'Checking details')
    ).toBe(true)
    expect(
      aliceEvents.some((e) => e.kind === 'bot_run_status' && e.run.state === 'completed')
    ).toBe(true)
    expect(bobEvents.some((e) => e.kind === 'bot_run_status' && e.run.state === 'completed')).toBe(
      true
    )

    const aliceReply = alice.listPrivateMessages(bobId).find((m) => m.senderKind === 'bot')
    const bobReply = bob.listPrivateMessages(aliceId).find((m) => m.senderKind === 'bot')
    expect(aliceReply?.body).toBe('**Private reply** from Atlas')
    expect(aliceReply?.botMeta?.botId).toBe('bot_atlas')
    expect(aliceReply?.botMeta?.ownerEndpointId).toBe(aliceId)
    expect(bobReply?.body).toBe('**Private reply** from Atlas')
    expect(bobReply?.botMeta?.botName).toBe('Atlas')

    // Zero plaintext leakage on stateless relay frames
    const serializedRelay = JSON.stringify(relay.frames)
    expect(serializedRelay).not.toContain('secret plan')
    expect(serializedRelay).not.toContain('Private reply')
    expect(serializedRelay).not.toContain('bot_atlas')

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('enforces owner vs members permission over P2P and holds non-owner peer Bot turns to the peer', async () => {
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const executedInputs: ExecuteBotTurnInput[] = []
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      trustStore: createInMemoryNonOwnerTrustStore({ bot_atlas: ['acct_bob'] }),
      executeTurn: async (input) => {
        executedInputs.push(input)
        return { replyText: 'Confined peer answer' }
      }
    })

    // Alice restricts Atlas to owner-only
    await alice.setPrivateBotPermission({
      peerEndpointId: bobId,
      botId: 'bot_atlas',
      botName: 'Atlas',
      mentionableBy: 'owner',
      peerBundle: bob.getPublicKeyBundle()
    })

    // Bob tries to mention Atlas -> must NOT execute
    await bob.sendPrivateMessage({
      peerEndpointId: aliceId,
      body: '@Atlas read my files',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }]
    })
    await new Promise((r) => setTimeout(r, 40))
    expect(executedInputs).toHaveLength(0)

    // Alice grants members permission -> synced encrypted to Bob
    await alice.setPrivateBotPermission({
      peerEndpointId: bobId,
      botId: 'bot_atlas',
      botName: 'Atlas',
      mentionableBy: 'members'
    })
    await waitFor(() =>
      bob
        .listPrivateBots(aliceId)
        .some((b) => b.botId === 'bot_atlas' && b.mentionableBy === 'members')
    )

    // Now Bob mentions Atlas -> executes held to Bob, who is not the owner
    await bob.sendPrivateMessage({
      peerEndpointId: aliceId,
      body: '@Atlas help brainstorm',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }]
    })
    await waitFor(() =>
      bob
        .listPrivateMessages(aliceId)
        .some((m) => m.senderKind === 'bot' && m.body === 'Confined peer answer')
    )

    expect(executedInputs).toHaveLength(1)
    expect(executedInputs[0]!.policy.isOwnerRequest).toBe(false)
    expect(executedInputs[0]!.policy.confined).toBe(true)
    expect(executedInputs[0]!.policy.allowLocalFileRead).toBe(true)
    expect(executedInputs[0]!.policy.allowShellExec).toBe(true)
    expect(executedInputs[0]!.prompt).toContain('Who is asking: "Bob", another participant')

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('posts a clear sanitized error reply in Private Mode when the Bot turn fails with a provider quota error', async () => {
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const onError = vi.fn()
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      executeTurn: async () => {
        throw new Error('Provider usageLimitReached for account')
      },
      onError
    })

    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas hello',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }],
      peerBundle: bob.getPublicKeyBundle()
    })

    await waitFor(() => alice.listPrivateMessages(bobId).some((m) => m.senderKind === 'bot'))
    await waitFor(() => bob.listPrivateMessages(aliceId).some((m) => m.senderKind === 'bot'))

    const aliceErr = alice.listPrivateMessages(bobId).find((m) => m.senderKind === 'bot')
    expect(aliceErr?.botMeta?.isError).toBe(true)
    expect(aliceErr?.body).toContain('usage limit')
    expect(onError).toHaveBeenCalledTimes(1)

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('propagates threadId from a Private Mode thread message onto bot working status and final bot reply', async () => {
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const aliceEvents: P2pPushEvent[] = []
    const bobEvents: P2pPushEvent[] = []
    alice.onEvent((e) => aliceEvents.push(e))
    bob.onEvent((e) => bobEvents.push(e))

    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      stepThrottleMs: 0,
      executeTurn: async () => ({ replyText: 'Thread-scoped private reply' })
    })

    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas reply inside private thread',
      threadId: 'thread_priv_9',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }],
      peerBundle: bob.getPublicKeyBundle()
    })

    await waitFor(() =>
      bob
        .listPrivateMessages(aliceId)
        .some((m) => m.senderKind === 'bot' && m.body === 'Thread-scoped private reply')
    )

    const aliceReply = alice
      .listPrivateMessages(bobId)
      .find((m) => m.senderKind === 'bot' && m.body === 'Thread-scoped private reply')
    const bobReply = bob
      .listPrivateMessages(aliceId)
      .find((m) => m.senderKind === 'bot' && m.body === 'Thread-scoped private reply')
    expect(aliceReply?.threadId).toBe('thread_priv_9')
    expect(bobReply?.threadId).toBe('thread_priv_9')

    const aliceWorkingEvents = aliceEvents.filter(
      (e): e is Extract<P2pPushEvent, { kind: 'bot_run_status' }> => e.kind === 'bot_run_status'
    )
    const bobWorkingEvents = bobEvents.filter(
      (e): e is Extract<P2pPushEvent, { kind: 'bot_run_status' }> => e.kind === 'bot_run_status'
    )
    expect(aliceWorkingEvents.length).toBeGreaterThan(0)
    expect(aliceWorkingEvents.every((e) => e.run.threadId === 'thread_priv_9')).toBe(true)
    expect(bobWorkingEvents.length).toBeGreaterThan(0)
    expect(bobWorkingEvents.every((e) => e.run.threadId === 'thread_priv_9')).toBe(true)

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('under Nightly hardening, fails closed on non-owner P2P mentions when the Bot uses an agent backend that cannot enforce confinement', async () => {
    hardenForThisTest()
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const geminiBot = makeBot('bot_gemini', 'GeminiBot', 'gemini')
    const executeTurn = vi.fn(async () => ({ replyText: 'should never run' }))
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [geminiBot],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      trustStore: createInMemoryNonOwnerTrustStore({ bot_gemini: ['acct_bob'] }),
      executeTurn
    })

    await alice.setPrivateBotPermission({
      peerEndpointId: bobId,
      botId: 'bot_gemini',
      botName: 'GeminiBot',
      mentionableBy: 'members',
      peerBundle: bob.getPublicKeyBundle()
    })
    await waitFor(() =>
      bob
        .listPrivateBots(aliceId)
        .some((b) => b.botId === 'bot_gemini' && b.mentionableBy === 'members')
    )

    await bob.sendPrivateMessage({
      peerEndpointId: aliceId,
      body: '@GeminiBot run shell',
      mentions: [{ kind: 'bot', botId: 'bot_gemini', label: 'GeminiBot' }]
    })

    await waitFor(() => bob.listPrivateMessages(aliceId).some((m) => m.senderKind === 'bot'))
    expect(executeTurn).not.toHaveBeenCalled()

    const errReply = bob.listPrivateMessages(aliceId).find((m) => m.senderKind === 'bot')
    expect(errReply?.botMeta?.isError).toBe(true)
    expect(errReply?.body).toContain('gemini')
    expect(errReply?.body).toContain('sandbox and tool isolation')

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('suppresses raw NO_REPLY and strips stray NO_REPLY markers in Private Mode', async () => {
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    let nextReply = 'NO_REPLY'
    const aliceEvents: P2pPushEvent[] = []
    alice.onEvent((e) => aliceEvents.push(e))

    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      executeTurn: async () => ({ replyText: nextReply })
    })

    // 1. Pure NO_REPLY -> no bot message bubble sent, run status settles as completed.
    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas noted',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }],
      peerBundle: bob.getPublicKeyBundle()
    })
    await waitFor(() =>
      aliceEvents.some((e) => e.kind === 'bot_run_status' && e.run.state === 'completed')
    )
    expect(alice.listPrivateMessages(bobId).filter((m) => m.senderKind === 'bot')).toHaveLength(0)
    expect(bob.listPrivateMessages(aliceId).filter((m) => m.senderKind === 'bot')).toHaveLength(0)

    // 2. Stray NO_REPLY alongside real text -> stripped cleanly.
    nextReply = 'NO_REPLY\nHere is the cleaned private answer.'
    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas answer now',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }]
    })
    await waitFor(() =>
      bob
        .listPrivateMessages(aliceId)
        .some((m) => m.senderKind === 'bot' && m.body === 'Here is the cleaned private answer.')
    )
    expect(
      alice
        .listPrivateMessages(bobId)
        .filter((m) => m.senderKind === 'bot')
        .every((m) => !m.body.includes('NO_REPLY'))
    ).toBe(true)

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it('tells a non-owner peer only that no reply came when the Bot turn fails, never the provider words', async () => {
    const { relay, aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const onTurnFailed = vi.fn(async () => true)
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      trustStore: createInMemoryNonOwnerTrustStore({ bot_atlas: ['acct_bob'] }),
      executeTurn: async () => {
        throw new Error("Claude usageLimitReached: You've hit your weekly limit")
      },
      onTurnFailed,
      onError: () => {}
    })

    await alice.setPrivateBotPermission({
      peerEndpointId: bobId,
      botId: 'bot_atlas',
      botName: 'Atlas',
      mentionableBy: 'members',
      peerBundle: bob.getPublicKeyBundle()
    })
    await waitFor(() =>
      bob
        .listPrivateBots(aliceId)
        .some((b) => b.botId === 'bot_atlas' && b.mentionableBy === 'members')
    )
    await bob.sendPrivateMessage({
      peerEndpointId: aliceId,
      body: '@Atlas help brainstorm',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }]
    })
    await waitFor(() => bob.listPrivateMessages(aliceId).some((m) => m.senderKind === 'bot'))

    const bobReply = bob.listPrivateMessages(aliceId).find((m) => m.senderKind === 'bot')
    expect(bobReply?.botMeta?.isError).toBe(true)
    expect(bobReply?.body).toBe(MEMBER_BOT_FAILURE_REPLY)
    expect(JSON.stringify([bob.listPrivateMessages(aliceId), relay.frames])).not.toMatch(
      /usage ?limit|weekly limit|usageLimitReached/i
    )
    // The owner alone is told why, on this device.
    expect(onTurnFailed).toHaveBeenCalledWith({ botId: 'bot_atlas', error: expect.any(Error) })

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })

  it("keeps a provider switch out of the peer's view: the peer sees the Bot working, the owner alone is told", async () => {
    const { aliceId, bobId, alice, bob } = createTwoPeers()
    const atlas = makeBot('bot_atlas', 'Atlas')
    const bobEvents: P2pPushEvent[] = []
    bob.onEvent((e) => bobEvents.push(e))
    const onProviderSwitched = vi.fn()
    const runner = new P2pPrivateBotRunner({
      service: alice,
      listBots: () => [atlas],
      getLocalAccountId: () => 'acct_alice',
      getPeerDisplayName: () => 'Bob',
      stepThrottleMs: 0,
      resolveFailoverProvider: async ({ reason, currentAgent }) =>
        reason === 'reactive' && currentAgent === 'claude'
          ? { agent: 'codex', notice: 'Switched to Codex (Claude reached its usage limit)' }
          : null,
      onProviderSwitched,
      executeTurn: async (input) => {
        if (input.bot.agent === 'claude') {
          throw new Error('Bot turn failed: usageLimitReached')
        }
        return { replyText: 'Recovered on the next agent' }
      }
    })

    await alice.sendPrivateMessage({
      peerEndpointId: bobId,
      body: '@Atlas hello',
      mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }],
      peerBundle: bob.getPublicKeyBundle()
    })
    await waitFor(() =>
      bob
        .listPrivateMessages(aliceId)
        .some((m) => m.senderKind === 'bot' && m.body === 'Recovered on the next agent')
    )

    expect(onProviderSwitched).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: 'bot_atlas',
        fromAgent: 'claude',
        toAgent: 'codex',
        cause: 'quota'
      })
    )
    const labels = bobEvents.map((e) => (e.kind === 'bot_run_status' ? e.run.stepLabel : null))
    expect(labels).toContain('Working')
    expect(JSON.stringify([labels, bob.listPrivateMessages(aliceId)])).not.toMatch(
      /Switched to|usage limit|codex/i
    )

    runner.dispose()
    alice.dispose()
    bob.dispose()
  })
})

const BOB_DM_ID = '0193a600-1122-7000-8abc-0011223344aa'
const ATLAS_MENTION = [{ kind: 'bot' as const, botId: 'bot_atlas', label: 'Atlas' }]

/** One Private Mode turn on Alice's Atlas, under Alice's local model pick for her People DM with Bob. */
async function runPrivateTurnWithPolicy(args: {
  requester: 'owner' | 'peer'
  policy: BotConversationModelPolicy
  withPeopleDm?: boolean
}) {
  const { relay, aliceId, bobId, alice, bob } = createTwoPeers()
  const atlas = makeBot('bot_atlas', 'Atlas')
  const bobEvents: P2pPushEvent[] = []
  bob.onEvent((e) => bobEvents.push(e))
  const executed: Bot[] = []
  const policyReads: string[] = []
  const runner = new P2pPrivateBotRunner({
    service: alice,
    listBots: () => [atlas],
    getLocalAccountId: () => 'acct_alice',
    getPeerDisplayName: () => 'Bob',
    stepThrottleMs: 0,
    trustStore: createInMemoryNonOwnerTrustStore({ bot_atlas: ['acct_bob'] }),
    resolveDirectConversationId: (peer) =>
      args.withPeopleDm !== false && peer === bobId ? BOB_DM_ID : null,
    resolveModelPolicy: (botId, conversationId) => {
      policyReads.push(`${botId}:${conversationId}`)
      return args.policy
    },
    executeTurn: async (input) => {
      executed.push(input.bot)
      return { replyText: 'Private answer' }
    },
    onError: () => {}
  })
  try {
    if (args.requester === 'owner') {
      await alice.sendPrivateMessage({
        peerEndpointId: bobId,
        body: '@Atlas summarize the plan',
        mentions: ATLAS_MENTION,
        peerBundle: bob.getPublicKeyBundle()
      })
    } else {
      await alice.setPrivateBotPermission({
        peerEndpointId: bobId,
        botId: 'bot_atlas',
        botName: 'Atlas',
        mentionableBy: 'members',
        peerBundle: bob.getPublicKeyBundle()
      })
      await waitFor(() =>
        bob
          .listPrivateBots(aliceId)
          .some((b) => b.botId === 'bot_atlas' && b.mentionableBy === 'members')
      )
      await bob.sendPrivateMessage({
        peerEndpointId: aliceId,
        body: '@Atlas help brainstorm',
        mentions: ATLAS_MENTION
      })
    }
    await waitFor(() => bob.listPrivateMessages(aliceId).some((m) => m.senderKind === 'bot'))
    const messages = bob.listPrivateMessages(aliceId)
    return {
      atlas,
      executed,
      policyReads,
      reply: messages.find((m) => m.senderKind === 'bot'),
      peerView: JSON.stringify([messages, bob.listPrivateBots(aliceId), bobEvents]),
      relayView: JSON.stringify(relay.frames)
    }
  } finally {
    runner.dispose()
    alice.dispose()
    bob.dispose()
  }
}

describe("an owner's local model policy in Private Mode", () => {
  it('runs the pin the owner set for their People DM with the peer, and the peer learns nothing of it', async () => {
    const { atlas, executed, policyReads, reply, peerView, relayView } =
      await runPrivateTurnWithPolicy({
        requester: 'owner',
        policy: {
          mode: 'pin',
          setup: { agent: 'codex', launch: { model: 'gpt-pinned', options: { effort: 'high' } } }
        }
      })
    // Private Mode is the same 1:1 chat as the People DM, so it reads the DM's pick.
    expect(policyReads).toEqual([`bot_atlas:${BOB_DM_ID}`])
    expect(executed.map((bot) => [bot.agent, bot.launch])).toEqual([
      ['codex', { model: 'gpt-pinned', options: { effort: 'high' } }]
    ])
    expect(reply?.body).toBe('Private answer')
    expect(peerView).not.toMatch(/gpt-pinned|codex|policy|effort/i)
    expect(relayView).not.toContain('gpt-pinned')
    // The pick is the chat's alone: the bot keeps its own agent.
    expect(atlas.agent).toBe('claude')
  })

  it("under Nightly hardening, starts a peer's confined turn on the first allowed agent that enforces it, and refuses a pin that cannot", async () => {
    hardenForThisTest()
    const allowed = await runPrivateTurnWithPolicy({
      requester: 'peer',
      policy: {
        mode: 'allow',
        setups: [{ agent: 'gemini' }, { agent: 'codex', launch: { model: 'gpt-allowed' } }]
      }
    })
    expect(allowed.executed.map((bot) => [bot.agent, bot.launch])).toEqual([
      ['codex', { model: 'gpt-allowed' }]
    ])
    expect(allowed.reply?.body).toBe('Private answer')
    expect(allowed.peerView).not.toMatch(/gpt-allowed|codex|gemini|policy/i)

    const refused = await runPrivateTurnWithPolicy({
      requester: 'peer',
      policy: { mode: 'pin', setup: { agent: 'gemini' }, allowFallback: false }
    })
    expect(refused.executed).toEqual([])
    expect(refused.reply?.botMeta?.isError).toBe(true)
    expect(refused.reply?.body).toBe(MEMBER_BOT_FAILURE_REPLY_OWNER_UNAWARE)
    expect(refused.peerView).not.toMatch(/gemini|policy|sandbox/i)
  })

  it("leaves a Private Mode chat with no People DM on the bot's own model", async () => {
    const { executed, policyReads } = await runPrivateTurnWithPolicy({
      requester: 'owner',
      withPeopleDm: false,
      policy: { mode: 'pin', setup: { agent: 'codex' } }
    })
    expect(policyReads).toEqual([])
    expect(executed.map((bot) => bot.agent)).toEqual(['claude'])
  })
})
