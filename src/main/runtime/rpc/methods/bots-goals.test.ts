import { afterEach, beforeEach, expect, describe, it, vi } from 'vitest'
import { BOT_ITEM_STATUSES, type BotItemStatus } from '../../../../shared/bots/bot-items'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import type { BotLookState } from '../../../bots/bot-look-around-state'
import { EMPTY_BOT_LOOK } from '../../../bots/bot-look-around-state'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { BotItemsStore } from '../../../bots/bot-items-store'
import type { GoalPresenter } from '../../../bots/goals/goal-digest'
import { GoalPresenter as Presenter } from '../../../bots/goals/goal-digest'
import { settleProposalsOfItems } from '../../../bots/goals/goal-item-settlement'
import { carryProposal, closeProposalItem } from '../../../bots/goals/goal-proposal-item'
import type { Goal } from '../../../../shared/bots/bot-goals'
import { GOAL_ANSWERS } from '../../../../shared/bots/bot-goal-answers'
import type { GoalStore } from '../../../bots/goals/goal-store'
import {
  foundIn,
  madeGoal,
  openGoalStore,
  proposalInput,
  remoteOf,
  WEDNESDAY
} from '../../../bots/goals/goal-store.test-fixture'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { BOT_GOAL_METHODS } from './bots-goals'

vi.mock('../../../bots/bot-mail-chat', () => ({
  botHomeMailSession: async () => 'home-chat',
  botHomeMailSessionNow: () => 'home-chat'
}))
vi.mock('../../../bots/bot-group-runtime', async (original) => ({
  ...(await original<object>()),
  isPeopleBotSession: (_runtime: unknown, sessionId: string) => sessionId === 'people-chat'
}))
vi.mock('../../../bots/bot-session-tabs', async (original) => ({
  ...(await original<object>()),
  botOfSession: (bots: { list: () => { id: string }[] }, sessionId: string) =>
    sessionId === 'chat-1' || sessionId === 'people-chat' ? bots.list()[0] : null
}))

const BOT = makeTestBot({ id: 'bot-1' })
const LOOK = 'bot-look-around-1'

let goals: GoalStore
let items: BotItemsStore
beforeEach(() => {
  goals = openGoalStore()
  items = BotItemsStore.open(':memory:')
})
afterEach(() => {
  goals.dispose()
  items.dispose()
})

function rig() {
  let look: BotLookState = EMPTY_BOT_LOOK
  const sendOwedMail = vi.fn(async () => undefined)
  const update = vi.fn(async (_id: string, _patch: () => unknown) => BOT)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: goals over RPC read only these parts of the runtime
  const runtime = {
    goals: remoteOf(goals),
    bots: {
      assertEnabled: () => {},
      enabled: () => true,
      list: () => [BOT],
      update,
      serialize: <T>(work: () => Promise<T>) => work()
    },
    lookAround: {
      botOfLook: (sessionId: string) => (sessionId === LOOK ? BOT.id : null),
      get: () => look,
      update: (
        _id: string,
        change: (state: BotLookState) => { state: BotLookState; result: unknown }
      ) => {
        const next = change(look)
        look = next.state
        return next.result
      }
    },
    botItems: {
      store: () => items,
      changed: vi.fn(),
      sendOwedMail,
      chatRootOf: (id: string) => id,
      numbers: { saw: () => {} },
      ownerWatch: { onChanged: () => () => {} },
      existingStore: async () => items,
      views: async (records: readonly BotItemRecord[]) => records
    },
    getOrchestrationDb: () => ({
      listBotConversationActsFor: () => new Map(),
      getBotConversationActsFor: () => undefined,
      getActiveDispatchForIdentity: () => undefined
    }),
    getConnectorCloud: () => null,
    listRepos: () => [],
    notifyBotsChanged: vi.fn(),
    dismissMobileNotification: vi.fn()
  } as unknown as KnotportRuntimeService
  const call = async (
    name: string,
    input: Record<string, unknown>,
    caller: RpcCallerIdentity = { kind: 'desktop' },
    over: Partial<RpcContext> = {}
  ): Promise<Record<string, unknown>> => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each method parses its own params below
    const method = BOT_GOAL_METHODS.find((entry) => entry.name === name) as unknown as {
      params: { parse: (value: unknown) => unknown }
      handler: (params: unknown, context: RpcContext) => Promise<Record<string, unknown>>
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these context parts
    const context = { runtime, caller, ...over } as unknown as RpcContext
    return await method.handler(method.params.parse(input), context)
  }
  const bot = (name: string, input: Record<string, unknown>, sessionId = 'chat-1') =>
    call(name, { callerSessionId: sessionId, ...input }, { kind: 'local-cli' })
  const presenter: GoalPresenter = new Presenter({
    store: () => runtime.goals,
    mayStart: () => true,
    endCovered: async () => {},
    carry: (proposal) => carryProposal(runtime, proposal),
    drop: async () => {},
    note: async () => true,
    alert: async () => true,
    now: () => WEDNESDAY
  })
  return { runtime, call, bot, presenter, sendOwedMail, update }
}

const goal = {
  title: 'Watch my items',
  intent: 'Say when one is stuck.',
  probes: [{ adapter: 'items', target: {} }]
}
const suggestionId = (value: Record<string, unknown>): string =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: propose and suggest answer with the suggestion
  (value.suggestion as { id: string }).id

const listed = (statuses: readonly BotItemStatus[] = BOT_ITEM_STATUSES) =>
  items.list({ botId: BOT.id, statuses: [...statuses], actsForAccounts: null, limit: 50 }).items
const needsYou = (): number => listed(['needs_you']).length

describe('asking for a goal', () => {
  it('starts nothing until the owner confirms it', async () => {
    const { call, bot } = rig()
    const proposed = await bot('bots.goals.propose', { goal })
    expect(goals.goals('bot-1')).toEqual([])
    const confirm = { botId: 'bot-1', suggestionId: suggestionId(proposed) }
    await expect(call('bots.goals.confirm', confirm, { kind: 'local-cli' })).rejects.toThrow()
    const { goal: made } = await call('bots.goals.confirm', {
      ...confirm,
      edits: { autonomy: 'prep' }
    })
    expect(made).toMatchObject({
      autonomy: 'prep',
      now: { effective: 'observe', calibrating: true }
    })
    await expect(call('bots.goals.confirm', confirm)).rejects.toThrow()
    expect(goals.goals('bot-1')).toHaveLength(1)
  })

  it('names the goal a suggestion became as it stands, ended ones too', async () => {
    const { call, bot } = rig()
    const id = suggestionId(await bot('bots.goals.propose', { goal }))
    const named = () => call('bots.goals.list', { botId: 'bot-1', suggestionIds: [id] })
    expect((await named()).namedGoals).toEqual([])
    await call('bots.goals.confirm', { botId: 'bot-1', suggestionId: id })
    const [made] = goals.goals('bot-1')
    const patch = { title: 'Renamed', status: 'paused' }
    await call('bots.goals.update', { botId: 'bot-1', goalId: made!.id, patch })
    expect((await named()).namedGoals).toEqual([
      { suggestionId: id, id: made!.id, title: 'Renamed', status: 'paused' }
    ])
    await call('bots.goals.archive', { botId: 'bot-1', goalId: made!.id })
    expect(await named()).toMatchObject({ goals: [], namedGoals: [{ status: 'archived' }] })
  })

  it('says when runs keep failing, from the second one', async () => {
    const { call } = rig()
    const fail = (sessionId: string, at: number) => {
      const run = { botId: 'bot-1', trigger: 'delta', findingsIn: 1 } as const
      goals.beginTriage({ ...run, sessionId, startedAt: at })
      goals.endTriage(sessionId, at, 'failed')
    }
    fail('one', WEDNESDAY)
    expect(await call('bots.goals.list', { botId: 'bot-1' })).not.toHaveProperty('trouble')
    fail('two', WEDNESDAY + 1)
    expect(await call('bots.goals.list', { botId: 'bot-1' })).toMatchObject({
      trouble: { retryAt: WEDNESDAY + 1 + 15 * 60_000 }
    })
  })

  it('refuses a group’s goal when it is asked for', async () => {
    const { bot } = rig()
    await expect(
      bot('bots.goals.propose', { goal: { ...goal, groupConversationId: 'g1' } })
    ).rejects.toThrow('not available')
  })

  it('refuses a source the host does not know', async () => {
    const { bot } = rig()
    await expect(
      bot('bots.goals.propose', { goal: { ...goal, probes: [{ adapter: 'web' }] } })
    ).rejects.toThrow()
  })

  it('leaves a bot’s own change waiting, and applies its owner’s', async () => {
    const { call, bot } = rig()
    const { id } = madeGoal(goals)
    const patch = { autonomy: 'auto_safe' }
    const asked = await bot('bots.goals.update', { goalId: id, patch })
    expect(goals.goal(id)?.autonomy).toBe('observe')
    await call('bots.goals.confirm', { botId: 'bot-1', suggestionId: suggestionId(asked) })
    expect(goals.goal(id)?.autonomy).toBe('auto_safe')
    await call('bots.goals.archive', { botId: 'bot-1', goalId: id })
    expect(goals.goal(id)?.status).toBe('archived')
  })

  it('writes the default goal’s part to the bot’s Look around', async () => {
    const { call, update } = rig()
    const { id } = madeGoal(goals, { kind: 'default' })
    await call('bots.goals.update', { botId: 'bot-1', goalId: id, patch: { status: 'paused' } })
    expect(update.mock.calls[0]?.[1]()).toEqual({ lookAround: { on: false } })
  })
})

describe('what a client reads', () => {
  it('counts what is open, and says when the next digest may come', async () => {
    const { call } = rig()
    const made = madeGoal(goals)
    const evidence = [foundIn(goals, made)]
    const drafted = goals.draftProposal('bot-1', proposalInput(made.id, evidence), {}, WEDNESDAY)
    if (!drafted.ok) {
      throw new Error(drafted.refusal)
    }
    const { id } = drafted.proposal
    const list = async () => await call('bots.goals.list', { botId: 'bot-1' })
    expect(await list()).toMatchObject({
      goals: [{ openProposals: 1, presentedProposals: 0, checkedAt: null }]
    })
    expect((await list()).nextDigestAt).toBeGreaterThan(drafted.proposal.createdAt)
    expect(goals.summary('bot-1')).toEqual({ active: 1, proposals: 0, suggestions: 0 })
    expect(await call('bots.proposals.list', { botId: 'bot-1' })).toEqual({ proposals: [] })
    goals.proposalPresented(id, WEDNESDAY)
    expect(goals.summary('bot-1')).toEqual({
      active: 1,
      proposals: 1,
      newestProposalAt: WEDNESDAY,
      suggestions: 0
    })
    const { proposals, missing } = await call('bots.proposals.list', {
      botId: 'bot-1',
      ids: [id, 'p_gone']
    })
    expect(proposals).toMatchObject([{ id, evidenceCount: 1, handledAlone: false }])
    // An id it has nothing for is named, so a client knows it is gone rather than not read.
    expect(missing).toEqual(['p_gone'])
    expect(JSON.stringify(proposals)).not.toMatch(
      /worktreeId|alerts|startAnswer|scopeKey|suggestionId|decisions/
    )
    const cited = await call('bots.findings.list', { botId: 'bot-1', proposalId: id })
    expect(cited.findings).toMatchObject([{ id: evidence[0] }])
  })

  it('counts every proposal in front of the owner, however many wait ahead of it', async () => {
    const { call } = rig()
    const crowded = madeGoal(goals)
    const quiet = madeGoal(goals, { title: 'Watch support' })
    const ended = madeGoal(goals, { title: 'Watch last year' })
    const draft = (made: Goal, index: number, weight: number): string => {
      const evidence = [foundIn(goals, made, { key: `${made.id}#${index}`, weight })]
      const title = `Distinct work number ${index} for ${made.title}`
      const drafted = goals.draftProposal(
        'bot-1',
        proposalInput(made.id, evidence, { title }),
        {},
        WEDNESDAY + index
      )
      if (!drafted.ok) {
        throw new Error(drafted.refusal)
      }
      return drafted.proposal.id
    }
    // More than one read of proposals returns, all ranked above the ones already shown.
    for (let index = 0; index < 501; index++) {
      draft(crowded, index, 3)
    }
    goals.proposalToDigest(draft(crowded, 501, 3))
    for (const [made, index] of [
      [crowded, 502],
      [quiet, 503],
      [quiet, 504],
      [ended, 505]
    ] as const) {
      goals.proposalPresented(draft(made, index, 0.1), WEDNESDAY)
    }
    await call('bots.goals.archive', { botId: 'bot-1', goalId: ended.id })
    // One that ended waits for no one.
    goals.resolveProposal(draft(quiet, 506, 0.1), 'withdrawn', WEDNESDAY)
    const { goals: entries } = await call('bots.goals.list', { botId: 'bot-1' })
    expect(entries).toHaveLength(2)
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: crowded.id, openProposals: 503, presentedProposals: 1 }),
        expect.objectContaining({ id: quiet.id, openProposals: 2, presentedProposals: 2 })
      ])
    )
    expect(goals.summary('bot-1').proposals).toBe(3)
  })

  it('reads a named suggestion after it was answered', async () => {
    const { call, bot } = rig()
    const id = suggestionId(await bot('bots.goals.propose', { goal }))
    await call('bots.goals.dismissSuggestion', { botId: 'bot-1', suggestionId: id })
    expect(await call('bots.goals.list', { botId: 'bot-1', suggestionIds: [id] })).toMatchObject({
      suggestions: [],
      named: [{ id, state: 'dismissed' }]
    })
  })
})

describe('who may call', () => {
  it('lets a read-only run read, record and propose, and nothing else', async () => {
    const { bot } = rig()
    const { id } = madeGoal(goals)
    expect(await bot('bots.goals.list', {}, LOOK)).toMatchObject({ goals: [{ id }] })
    const { findingId } = await bot(
      'bots.findings.record',
      { source: 'github', key: 'acme/api#1', summary: 'A review is waiting', goalIds: [id] },
      LOOK
    )
    const draft = {
      goalId: id,
      title: 'Review it',
      why: 'It waits.',
      ask: 'Review it.',
      actionKind: 'suggest',
      evidence: [findingId]
    }
    const { proposal } = await bot('bots.proposals.draft', draft, LOOK)
    expect(proposal).not.toHaveProperty('worktreeId')
    for (const [name, input] of [
      ['bots.goals.propose', { goal }],
      ['bots.goals.update', { goalId: id, patch: { status: 'paused' } }],
      ['bots.goals.archive', { goalId: id }]
    ] as const) {
      await expect(bot(name, input, LOOK), name).rejects.toThrow('only reads')
    }
  })

  it('shows a chat with other people nothing', async () => {
    const { bot } = rig()
    const { id } = madeGoal(goals)
    for (const [name, input] of [
      ['bots.goals.list', {}],
      ['bots.goals.show', { goalId: id }],
      ['bots.findings.list', { botId: 'bot-1' }],
      ['bots.proposals.list', { botId: 'bot-1' }],
      ['bots.goals.propose', { goal }]
    ] as const) {
      await expect(bot(name, input, 'people-chat'), name).rejects.toThrow('your owner')
    }
  })

  it('refuses a caller that is no bot, and answers from an agent', async () => {
    const { bot, call } = rig()
    await expect(bot('bots.goals.propose', { goal }, 'someone-else')).rejects.toThrow('chat')
    for (const name of ['bots.proposals.respond', 'bots.goals.dismissSuggestion']) {
      await expect(
        call(
          name,
          { botId: 'bot-1', proposalId: 'p', suggestionId: 's', response: 'accept' },
          { kind: 'local-cli' }
        ),
        name
      ).rejects.toThrow('Only your owner')
    }
  })
})

describe('a proposal on its item', () => {
  async function presented() {
    const at = rig()
    const made = madeGoal(goals)
    const evidence = [foundIn(goals, made, { weight: 3 })]
    const drafted = goals.draftProposal('bot-1', proposalInput(made.id, evidence), {}, WEDNESDAY)
    if (!drafted.ok) {
      throw new Error(drafted.refusal)
    }
    // Findings and drafts reach nobody; only presenting one asks the owner.
    expect([needsYou(), listed()]).toEqual([0, []])
    await at.presenter.digest(BOT)
    expect(needsYou()).toBe(1)
    const proposal = goals.proposal(drafted.proposal.id)!
    return {
      ...at,
      proposal,
      uid: proposal.itemUid!,
      respond: { botId: 'bot-1', proposalId: proposal.id }
    }
  }

  it('asks once however often it is presented again', async () => {
    const { presenter, runtime, proposal } = await presented()
    await presenter.recover(BOT)
    await carryProposal(runtime, proposal)
    expect(listed()).toHaveLength(1)
    expect(items.owedMail(0).mails).toEqual([])
  })

  it('hands a go-ahead to the bot once', async () => {
    const { call, respond, sendOwedMail, uid } = await presented()
    expect(await call('bots.proposals.respond', { ...respond, response: 'accept' })).toMatchObject({
      handled: false,
      proposal: { state: 'accepted' }
    })
    expect(
      await call(
        'bots.proposals.respond',
        { ...respond, response: 'not_now' },
        { kind: 'paired-device', deviceId: 'phone' },
        { pairedDeviceId: 'phone' }
      )
    ).toMatchObject({ handled: true })
    expect(sendOwedMail).toHaveBeenCalledOnce()
    expect(items.owedMail(0).mails).toHaveLength(1)
    expect(needsYou()).toBe(0)
    expect(items.get(uid)?.status).not.toBe('canceled')
  })

  it.each(['not_now', 'less_like_this'])(
    'closes the item on %s and wakes nobody',
    async (response) => {
      const { call, respond, sendOwedMail, uid } = await presented()
      await call('bots.proposals.respond', { ...respond, response })
      expect(items.get(uid)?.status).toBe('canceled')
      expect(sendOwedMail).not.toHaveBeenCalled()
      expect(items.owedMail(0).mails).toEqual([])
    }
  )

  it.each([
    [GOAL_ANSWERS.accept, 'accepted'],
    [GOAL_ANSWERS.not_now, 'declined']
  ])('learns "%s" from the item itself', async (text, state) => {
    const { runtime, proposal, uid } = await presented()
    items.ownerComment(uid, text, { kind: 'owner', device: 'device-1' })
    expect([...(await settleProposalsOfItems(runtime, [uid]))]).toEqual(['bot-1'])
    expect(goals.proposal(proposal.id)?.state).toBe(state)
    expect(goals.owedFeedback('bot-1')).toMatchObject([
      { kind: state === 'accepted' ? 'accepted' : 'not_now' }
    ])
    expect((await settleProposalsOfItems(runtime, [uid])).size).toBe(0)
  })

  it.each([
    'No, leave the parser alone.',
    '\u4e0d\u8981\uff0c\u5148\u522b\u52a8\u3002',
    'Yes, but only on staging'
  ])(
    'leaves the proposal as it is when the owner writes "%s", and the bot hears it',
    async (text) => {
      const { runtime, call, respond, proposal, uid } = await presented()
      items.ownerComment(uid, text, { kind: 'owner' })
      await settleProposalsOfItems(runtime, [uid])
      expect(goals.proposal(proposal.id)?.state).toBe('presented')
      expect(goals.owedFeedback('bot-1')).toEqual([])
      expect(items.owedMail(0).mails[0]?.changes[0]?.event.data).toMatchObject({ text })
      expect(needsYou()).toBe(0)
      // Time running out ends the proposal, never what the two of them are doing about it.
      await closeProposalItem(runtime, goals.proposal(proposal.id)!, 'expired')
      expect(items.get(uid)?.status).toBe('working')
      // The answer is still open to them.
      await call('bots.proposals.respond', { ...respond, response: 'accept' })
      expect(goals.proposal(proposal.id)?.state).toBe('accepted')
    }
  )

  it('is passed on in the panel after the owner wrote about it', async () => {
    const { runtime, call, respond, proposal, uid } = await presented()
    items.ownerComment(uid, 'Why this one?', { kind: 'owner' })
    await settleProposalsOfItems(runtime, [uid])
    await call('bots.proposals.respond', { ...respond, response: 'not_now' })
    expect(goals.proposal(proposal.id)?.state).toBe('declined')
    expect(items.get(uid)?.status).toBe('canceled')
  })

  it('tells a client what snoozing its item needs, while it waits there', async () => {
    const { call, uid } = await presented()
    const read = async () => (await call('bots.proposals.list', { botId: 'bot-1' })).proposals
    expect(await read()).toMatchObject([{ item: { snoozedUntil: null } }])
    // ast-grep-ignore: test-no-wall-clock -- a snooze is taken only for a time still to come.
    const until = Date.now() + 60_000
    items.ownerSnooze({ items: [{ uid, othersLastEventId: 1000 }], until }, { kind: 'owner' })
    expect(await read()).toMatchObject([{ item: { snoozedUntil: until } }])
    items.ownerComment(uid, 'Why?', { kind: 'owner' })
    expect(await read()).toEqual([expect.not.objectContaining({ item: expect.anything() })])
  })

  it('takes back one that no longer applies', async () => {
    const { bot, proposal, uid } = await presented()
    const withdraw = { proposalId: proposal.id, reason: 'It was merged.' }
    await bot('bots.proposals.withdraw', withdraw)
    expect(items.get(uid)?.status).toBe('canceled')
    expect(needsYou()).toBe(0)
    await expect(bot('bots.proposals.withdraw', withdraw)).rejects.toThrow()
  })
})
