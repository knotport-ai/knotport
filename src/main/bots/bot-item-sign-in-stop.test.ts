import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../../shared/agent-session/agent-session-wire'
import type { BotItemLinkView, BotItemWorkerState } from '../../shared/bots/bot-items'
import { BotItemSignInStops } from './bot-item-sign-in-stop'
import type { BotItemBotActor } from './bot-items-input'
import type { WorkerRead } from './bot-items-link-join'
import type { BotItemLinkRecord } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'

const BOT: BotItemBotActor = { kind: 'bot', botId: 'bot', chatId: 'home' }
const OWNER = { kind: 'owner' } as const
const LATER = Date.now() + 3_600_000

function summary(
  sessionId: string,
  failure?: 'notSignedIn' | 'providerRejected',
  at = LATER
): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId: 'shared-worktree',
    agent: 'claude',
    status: 'idle',
    latestPrompt: '',
    updatedAt: at,
    statusStartedAt: at,
    ...(failure ? { turnOutcome: 'failure' as const, turnFailureKind: failure } : {})
  }
}

describe('signed-out workers', () => {
  const stores: BotItemsStore[] = []
  afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

  function setup(workers: Record<string, BotItemWorkerState>) {
    const store = BotItemsStore.open(':memory:')
    stores.push(store)
    const { uid } = store.add(
      {
        ownerBotId: BOT.botId,
        chatId: BOT.chatId,
        source: { kind: 'home', title: null },
        title: 'Ship it',
        status: 'working',
        links: Object.keys(workers).map((ref) => ({ kind: 'dispatch' as const, ref }))
      },
      BOT
    )
    const stops = new BotItemSignInStops({
      store: () => ({
        workingDispatchItemUids: async () => store.workingDispatchItemUids(),
        viewRows: async (uids) => store.viewRows(uids),
        get: async (id) => store.get(id),
        set: async (...args) => store.set(...args)
      }),
      join: {
        readLinkedWorkers: async () => new Map<string, WorkerRead>(),
        linkView: (link: BotItemLinkRecord): BotItemLinkView => ({
          kind: 'dispatch',
          ref: link.ref,
          latest: null,
          title: null,
          state: workers[link.ref]!,
          host: null,
          startedAt: null,
          settledAt: null,
          report: null,
          pr: null
        })
      },
      // Each worker's session is named after its Dispatch; `a2` continues `a`'s lineage.
      sessionOf: (dispatchId) => dispatchId,
      root: (sessionId) => sessionId.replace(/\d+$/, ''),
      changed: () => stops.recheck()
    })
    const see = async (session: AgentSessionStatusSummary) => {
      stops.saw({ type: 'status', session })
      await stops.settled()
      return store.getStatus(uid)
    }
    return { store, uid, workers, stops, see }
  }

  it('asks the owner to sign in once every live worker is signed out, not for other failures', async () => {
    const { store, uid, workers, stops, see } = setup({ a: 'working', b: 'working' })
    expect(await see(summary('a', 'providerRejected'))).toBe('working')
    expect(await see(summary('a', 'notSignedIn'))).toBe('working')
    workers.b = 'completed'
    stops.recheck()
    await stops.settled()
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: { intent: 'verify', questions: [{ prompt: expect.stringMatching(/sign in to Claude/) }] }
    })
  })

  it('goes back to In progress once the worker runs again', async () => {
    const { see } = setup({ a: 'working' })
    expect(await see(summary('a', 'notSignedIn'))).toBe('needs_you')
    expect(await see(summary('a2', undefined, LATER + 1))).toBe('working')
    // Signed out again is a new stop.
    expect(await see(summary('a2', 'notSignedIn', LATER + 2))).toBe('needs_you')
  })

  it('does not ask twice about one stop the owner already answered', async () => {
    const { store, uid, stops, see } = setup({ a: 'working' })
    await see(summary('a', 'notSignedIn'))
    const asked = store.get(uid)!.questionEvent!
    store.ownerComment(uid, 'Signed in, continue', OWNER, [], Date.now(), undefined, asked)
    stops.recheck()
    expect(await see(summary('a', 'notSignedIn'))).toBe('working')
    // Nor after a restart, whose snapshot still holds the old failure.
    const restarted = summary('a', 'notSignedIn', 1)
    stops.saw({ type: 'removed', sessionIds: ['a'] })
    stops.saw({ type: 'snapshot', sessions: [restarted] })
    await stops.settled()
    expect(store.getStatus(uid)).toBe('working')
  })

  it('leaves the bot’s own later question alone when the worker runs again', async () => {
    const { store, uid, see } = setup({ a: 'working' })
    await see(summary('a', 'notSignedIn'))
    const ask = {
      intent: 'decision' as const,
      questions: [{ prompt: 'Which API?', options: [{ label: 'REST' }, { label: 'GraphQL' }] }]
    }
    store.set(uid, { status: 'needs_you', ask }, BOT)
    expect(await see(summary('a', undefined, LATER + 1))).toBe('needs_you')
  })
})
