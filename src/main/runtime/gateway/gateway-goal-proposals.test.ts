import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import type { Goal } from '../../../shared/bots/bot-goals'
import { GATEWAY_ALERT_FRESHNESS_MS } from '../../../shared/gateway/gateway-network-v1'
import { GatewayCommandSchema, GatewayRecordSchema } from '../../../shared/gateway/gateway-v1'
import { BotItemsStore } from '../../bots/bot-items-store'
import { goalProposalAsk } from '../../bots/goals/goal-proposal-item'
import { GoalStore } from '../../bots/goals/goal-store'
import {
  foundIn,
  madeGoal,
  proposalInput,
  WEDNESDAY
} from '../../bots/goals/goal-store.test-fixture'
import { readGatewayBotItems } from './gateway-bot-item-source'
import { GatewayShadowStore } from './gateway-shadow-store'

const agent = { kind: 'bot', botId: 'bot-1', chatId: 'home' } as const
const AT = WEDNESDAY + 1000
const phone = { kind: 'owner', device: 'phone' } as const

let root: string
let items: BotItemsStore
let goals: GoalStore
let shadow: GatewayShadowStore

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  root = mkdtempSync(join(tmpdir(), 'gateway-goals-'))
  items = BotItemsStore.open(join(root, 'items.sqlite'))
  goals = GoalStore.open(join(root, 'goals.sqlite'))
  shadow = new GatewayShadowStore(':memory:', undefined, true)
})

afterEach(() => {
  shadow.close()
  items.dispose()
  goals.dispose()
  rmSync(root, { recursive: true, force: true })
  vi.useRealTimers()
})

function carried(alerts: boolean, title: string) {
  const goal = madeGoal(goals, { title: `Goal of ${title}` })
  const evidence = [foundIn(goals, goal, { key: title })]
  const drafted = goals.draftProposal('bot-1', proposalInput(goal.id, evidence, { title }), {}, AT)
  if (!drafted.ok) {
    throw new Error(drafted.refusal)
  }
  const digest = goals.claimDigest('bot-1', `slot:${title}`, AT)
  const proposal = goals.reserveProposal(drafted.proposal.id, digest.id, alerts)!
  const uid = proposal.itemUid!
  items.add(
    {
      uid,
      ownerBotId: agent.botId,
      chatId: agent.chatId,
      source: { kind: 'home', title: null },
      title,
      status: 'planned',
      links: []
    },
    agent,
    AT
  )
  items.set(uid, { status: 'needs_you', ask: goalProposalAsk(proposal) }, agent, AT)
  goals.proposalPresented(proposal.id, AT)
  return { uid, goal, proposal }
}

async function decisions() {
  const facts = await readGatewayBotItems(
    join(root, 'items.sqlite'),
    AT,
    join(root, 'goals.sqlite')
  )
  shadow.reconcile('botItems', facts, 'owner')
  return shadow
    .snapshot()
    .records.flatMap((record) =>
      record.kind === 'attention' && record.attention.kind === 'decision' ? [record.attention] : []
    )
}

const alerts = (): number => shadow.alerts.pending(AT, 'owner').length

it('tells a phone what an item proposes, and how to answer it', async () => {
  const { uid, goal, proposal } = carried(true, 'Fix the release')
  const [decision] = await decisions()
  expect(decision?.proposal).not.toHaveProperty('quiet')
  expect(decision).toMatchObject({
    decisionType: 'needsYou',
    status: 'open',
    target: { kind: 'botItem', itemUid: uid },
    proposal: {
      proposalId: proposal.id,
      goalId: goal.id,
      goalTitle: 'Goal of Fix the release',
      urgency: 'digest',
      evidenceCount: 1,
      prepared: false,
      blastRadius: {
        where: { kind: proposal.blastRadius.where.kind },
        reach: proposal.blastRadius.reach,
        onAccept: proposal.blastRadius.onAccept
      },
      answers: [
        { response: 'accept', text: 'Go ahead' },
        { response: 'not_now', text: 'Not now' },
        { response: 'less_like_this', text: 'Less like this' }
      ]
    }
  })
  // Each answer goes as the text any host already takes.
  expect(
    GatewayCommandSchema.safeParse({
      type: 'answerDecision',
      schemaVersion: 1,
      clientOperationKey: '0f8fad5b-d9cb-469f-a165-70867728950e',
      targetGatewayId: 'g',
      authorityEpoch: 1,
      expiresAt: AT,
      attentionId: decision!.id,
      expectedRevision: 1,
      answer: { kind: 'text', text: decision!.proposal!.answers[1]!.text }
    }).success
  ).toBe(true)
})

it('alerts for the one the host chose and never for the rest', async () => {
  carried(true, 'The top one')
  const quiet = carried(false, 'Another in the digest')
  const before = shadow.snapshot().cursor
  const quietOf = (all: Awaited<ReturnType<typeof decisions>>) =>
    all.find(({ target }) => target?.kind === 'botItem' && target.itemUid === quiet.uid)
  const both = await decisions()
  expect(both).toHaveLength(2)
  expect(quietOf(both)).toMatchObject({ status: 'open', proposal: { quiet: true } })
  // A connected phone goes by the event itself, so it says so there too.
  const sent = shadow.eventsAfter(before).flatMap((frame) => {
    const change = frame.type === 'event' ? frame.event.change : null
    return change?.type === 'upsert' &&
      change.record.kind === 'attention' &&
      change.record.attention.kind === 'decision'
      ? [change.record.attention.proposal?.quiet ?? false]
      : []
  })
  expect(sent.toSorted()).toEqual([false, true])
  expect(alerts()).toBe(1)
  // Nothing about it alerts later: not another read, not its end before its item closes.
  await decisions()
  goals.respond(
    'bot-1',
    quiet.proposal.id,
    'not_now',
    { kind: 'owner', device: 'desktop' },
    false,
    AT
  )
  const after = quietOf(await decisions())
  expect(after).not.toHaveProperty('proposal')
  // Without its `quiet` it must not read as an open one, which would ring.
  expect(after?.status).toBe('resolved')
  expect(alerts()).toBe(1)
})

it('alerts for what the bot asks later on the same item, and for every other item', async () => {
  const { uid } = carried(false, 'A quiet proposal')
  await decisions()
  expect(alerts()).toBe(0)
  items.set(uid, { status: 'working' }, agent, AT)
  items.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Which branch?', options: [] }] } },
    agent,
    AT
  )
  const [later] = await decisions()
  expect(later).toMatchObject({ summary: 'Which branch?' })
  expect(later).not.toHaveProperty('proposal')
  expect(alerts()).toBe(1)
})

it('leaves out only the proposal it can’t read, which still stays quiet', async () => {
  const [broken, wrong, kept] = ['Broken', 'Wrong', 'Kept'].map((title) => carried(false, title))
  const db = new SyncDatabase(join(root, 'goals.sqlite'))
  const damage = db.prepare('UPDATE goal_proposals SET blast_radius = ? WHERE id = ?')
  damage.run('{not json', broken!.proposal.id)
  damage.run('{"where":7}', wrong!.proposal.id)
  db.close()
  const read = await decisions()
  expect(read).toHaveLength(3)
  expect(read.flatMap(({ proposal }) => proposal?.proposalId ?? [])).toEqual([kept!.proposal.id])
  expect(alerts()).toBe(0)
})

it('takes no other bot’s proposal for an item', async () => {
  const { goal } = carried(false, 'Moved')
  const db = new SyncDatabase(join(root, 'goals.sqlite'))
  db.prepare("UPDATE goals SET bot_id = 'bot-2' WHERE id = ?").run(goal.id)
  db.close()
  expect((await decisions())[0]).not.toHaveProperty('proposal')
})

it('reads records of a host without goals, and drops nothing when goals has no file', async () => {
  const { uid } = carried(false, 'Kept')
  const facts = await readGatewayBotItems(join(root, 'items.sqlite'), AT, join(root, 'none.sqlite'))
  const decision = facts.find((fact) => fact.kind === 'attention')
  expect(decision).toMatchObject({ attention: { target: { itemUid: uid } } })
  expect(
    GatewayRecordSchema.safeParse({
      ...decision,
      revision: 1,
      attentionEventId: '0f8fad5b-d9cb-469f-a165-70867728950e'
    }).success
  ).toBe(true)
})

it('tells a phone of a briefing once, and no longer than something on it waits', async () => {
  const goal = madeGoal(goals, { botId: 'docs', title: 'Watch the docs' })
  const drafted = goals.draftProposal(
    'docs',
    proposalInput(goal.id, [foundIn(goals, goal)], { title: 'Update the setup guide' }),
    {},
    AT
  )
  if (!drafted.ok) {
    throw new Error(drafted.refusal)
  }
  const { id } = drafted.proposal
  const rollup = goals.openRollup(
    {
      botId: 'chief',
      slot: '2026-06-10:morning',
      sessionId: 'home-chief',
      alerts: true,
      draft: {
        botId: 'chief',
        briefing: 'morning',
        rows: [{ botId: 'docs', botName: 'Docs', id, title: 'Update the setup guide' }],
        more: [],
        filtered: [],
        waiting: 0,
        handled: [],
        handledCount: 0
      },
      standsFor: []
    },
    AT
  )!
  const records = () => shadow.snapshot().records
  await decisions()
  // Not before its card is in the chat it opens.
  expect(records()).toEqual([])
  goals.rollupDelivered(rollup.id, AT)
  expect(await decisions()).toEqual([])
  expect(records()).toMatchObject([
    {
      kind: 'attention',
      attention: {
        kind: 'information',
        summary: 'Morning briefing: 1 from 1 bot. Update the setup guide (Docs)'
      }
    },
    {
      kind: 'task',
      task: { title: 'Morning briefing', botId: 'chief', conversationId: 'home-chief' }
    }
  ])
  expect(records().every((record) => GatewayRecordSchema.safeParse(record).success)).toBe(true)
  expect(alerts()).toBe(1)
  await decisions()
  expect(alerts()).toBe(1)
  goals.snoozeProposal('docs', id, AT + 1000, phone, AT)
  await decisions()
  expect(records()).toEqual([])
  goals.snoozeProposal('docs', id, null, phone, AT)
  goals.respond('docs', id, 'not_now', phone, false, AT)
  await decisions()
  expect(records()).toEqual([])
})

describe('the alert of a briefing', () => {
  /** A briefing of one proposal, its card in the Superagent's chat. */
  function briefed(title: string, alertsOwner = true, at = AT) {
    const goal = madeGoal(goals, { botId: 'docs', title: `Goal of ${title}` })
    const evidence = [foundIn(goals, goal, { key: title })]
    const drafted = goals.draftProposal('docs', proposalInput(goal.id, evidence, { title }), {}, at)
    if (!drafted.ok) {
      throw new Error(drafted.refusal)
    }
    const { id } = drafted.proposal
    const rollup = goals.openRollup(
      {
        botId: 'chief',
        slot: `2026-06-10:${title}`,
        sessionId: 'home-chief',
        alerts: alertsOwner,
        draft: {
          botId: 'chief',
          briefing: 'morning',
          rows: [{ botId: 'docs', botName: 'Docs', id, title }],
          more: [],
          filtered: [],
          waiting: 0,
          handled: [],
          handledCount: 0
        },
        standsFor: []
      },
      at
    )!
    goals.rollupDelivered(rollup.id, at)
    return { id, goal }
  }
  const listed = () =>
    shadow
      .snapshot()
      .records.flatMap((record) => (record.kind === 'task' ? [record.task.title] : []))
  const ring = () => shadow.alerts.pending(AT, 'owner')

  it('rings once for each, however often it is read or comes back', async () => {
    const { id } = briefed('Update the setup guide')
    await decisions()
    const [first, ...more] = ring()
    expect(more).toEqual([])
    shadow.alerts.acknowledge(first!.intent.eventId, 'owner')
    goals.snoozeProposal('docs', id, AT + 1000, phone, AT)
    await decisions()
    goals.snoozeProposal('docs', id, null, phone, AT)
    await decisions()
    expect(listed()).toEqual(['Morning briefing'])
    expect(ring()).toEqual([])
    briefed('Fix a typo')
    await decisions()
    await decisions()
    expect(ring()).toHaveLength(1)
    expect(ring()[0]!.intent.eventId).not.toBe(first!.intent.eventId)
  })

  it('does not ring for a muted one, which is listed all the same', async () => {
    briefed('Update the setup guide', false)
    await decisions()
    await decisions()
    expect(listed()).toEqual(['Morning briefing'])
    expect(ring()).toEqual([])
  })

  it('goes with the briefing once its last proposal is answered, unrung or not', async () => {
    const { id } = briefed('Update the setup guide')
    await decisions()
    expect(ring()).toHaveLength(1)
    goals.respond('docs', id, 'accept', phone, false, AT)
    await decisions()
    expect(listed()).toEqual([])
    expect(ring()).toEqual([])
  })

  it('goes with the briefing once the goal it is from has ended', async () => {
    const { goal } = briefed('Update the setup guide')
    await decisions()
    goals.updateGoal('docs', goal.id, { status: 'archived' }, AT)
    await decisions()
    expect(listed()).toEqual([])
    expect(ring()).toEqual([])
  })

  it('rings while it is news, and not for one first read after that', async () => {
    briefed('Update the setup guide')
    await decisions()
    const fresh = AT + GATEWAY_ALERT_FRESHNESS_MS
    expect(shadow.alerts.pending(fresh - 1, 'owner')).toHaveLength(1)
    expect(shadow.alerts.pending(fresh, 'owner')).toEqual([])
    briefed('Fix a typo', true, AT - GATEWAY_ALERT_FRESHNESS_MS)
    await decisions()
    expect(listed()).toHaveLength(2)
    expect(ring()).toEqual([])
  })
})

describe('a plan the owner has not confirmed', () => {
  function proposed(goal: Goal, title: string): string {
    const evidence = [foundIn(goals, goal, { key: title })]
    const input = proposalInput(goal.id, evidence, { title })
    const drafted = goals.draftProposal('docs', input, {}, AT)
    if (!drafted.ok) {
      throw new Error(drafted.refusal)
    }
    return drafted.proposal.id
  }
  function drawn(asked: Parameters<GoalStore['drawPlan']>[2], at = AT): string {
    const plan = goals.drawPlan('chief', 'home-chief', asked, null, at)
    if (!plan.ok) {
      throw new Error(plan.refusal)
    }
    return plan.reading.plan.id
  }
  /** Two proposals in the Superagent's briefing, and a plan for both, its card in the chat. */
  function planned(said = 'Waiting for you to confirm. Go ahead: Update the setup guide (Docs)') {
    const goal = madeGoal(goals, { botId: 'docs', title: 'Watch the docs' })
    const release = madeGoal(goals, { botId: 'docs', title: 'Watch the release' })
    const guide = proposed(goal, 'Update the setup guide')
    const typo = proposed(goal, 'Fix a typo')
    const notes = proposed(release, 'Gather the notes')
    goals.openRollup(
      {
        botId: 'chief',
        slot: '2026-06-10:morning',
        sessionId: 'home-chief',
        alerts: false,
        draft: {
          botId: 'chief',
          briefing: 'morning',
          rows: [guide, typo, notes].map((id) => ({
            botId: 'docs',
            botName: 'Docs',
            id,
            title: id
          })),
          more: [],
          filtered: [],
          waiting: 0,
          handled: [],
          handledCount: 0
        },
        standsFor: []
      },
      AT
    )
    const planId = drawn([
      { id: guide, action: 'accept' },
      { id: typo, action: 'not_now' }
    ])
    const deliver = () => goals.planDelivered(planId, said, AT)
    return { goal, release, guide, typo, notes, planId, deliver }
  }

  it('waits on them in the phone’s list, opens its chat, and is confirmed only there', async () => {
    const { planId, deliver } = planned()
    // Not before there is a card to open.
    expect(await decisions()).toEqual([])
    deliver()
    const [waiting, ...rest] = await decisions()
    expect(rest).toEqual([])
    expect(waiting).toMatchObject({
      kind: 'decision',
      decisionType: 'needsYou',
      status: 'open',
      taskId: `goal-plan:${planId}`,
      conversationId: 'home-chief',
      summary: 'Waiting for you to confirm. Go ahead: Update the setup guide (Docs)',
      expiresAt: AT + 24 * 60 * 60 * 1000
    })
    // Nothing a phone could answer blind: a decision without a target takes no answer.
    expect(waiting).not.toHaveProperty('target')
    const { records } = shadow.snapshot()
    expect(records.every((record) => GatewayRecordSchema.safeParse(record).success)).toBe(true)
    expect(records).toContainEqual(
      expect.objectContaining({
        kind: 'task',
        task: expect.objectContaining({
          id: `goal-plan:${planId}`,
          status: 'blocked',
          botId: 'chief',
          conversationId: 'home-chief'
        })
      })
    )
    // Its owner just asked for it in that chat, so nothing rings.
    expect(alerts()).toBe(0)
  })

  it.each([
    [
      'is confirmed',
      ({ planId }: ReturnType<typeof planned>) => void goals.confirmPlan('chief', planId, phone, AT)
    ],
    [
      'can no longer be confirmed, as one line was answered',
      ({ typo }: ReturnType<typeof planned>) =>
        void goals.respond('docs', typo, 'accept', phone, false, AT)
    ],
    [
      'can no longer be confirmed, as a goal of it ended',
      ({ goal }: ReturnType<typeof planned>) =>
        void goals.updateGoal('docs', goal.id, { status: 'archived' }, AT)
    ],
    [
      'can no longer be confirmed, as a goal of it is paused',
      ({ goal }: ReturnType<typeof planned>) =>
        void goals.updateGoal('docs', goal.id, { status: 'paused' }, AT)
    ],
    [
      'can no longer be confirmed, as one line was put off since',
      ({ typo }: ReturnType<typeof planned>) =>
        void goals.snoozeProposal('docs', typo, AT + 60_000, phone, AT)
    ]
  ])('leaves the list once it %s', async (_when, end) => {
    const plan = planned()
    plan.deliver()
    expect(await decisions()).toHaveLength(1)
    end(plan)
    expect(await decisions()).toEqual([])
    expect(
      shadow.snapshot().records.filter((record) => JSON.stringify(record).includes(plan.planId))
    ).toEqual([])
  })

  it.each([
    ['one of its lines', false],
    ['one it also answers', true]
  ])(
    'is not told while the old item of %s is to be let go, and is once it was',
    async (_what, twin) => {
      // It asked in its bot's own chat before there was a briefing, so an item carries it.
      const { proposal: asked } = carried(false, 'Update the setup guide')
      const rows = [
        { botId: 'bot-1', botName: 'Bot', id: asked.id, title: 'Update the setup guide' }
      ]
      const goal = madeGoal(goals, { botId: 'docs', title: 'Watch the docs' })
      const same = proposed(goal, 'Rewrite the setup guide')
      const lead = { botId: 'docs', botName: 'Docs', id: same, title: 'Rewrite the setup guide' }
      goals.openRollup(
        {
          botId: 'chief',
          slot: '2026-06-10:morning',
          sessionId: 'home-chief',
          alerts: false,
          draft: {
            botId: 'chief',
            briefing: 'morning',
            rows: twin ? [{ ...lead, also: rows }] : rows,
            more: [],
            filtered: [],
            waiting: 0,
            handled: [],
            handledCount: 0
          },
          standsFor: []
        },
        AT
      )
      const planId = drawn([{ id: twin ? same : asked.id, action: 'accept' }])
      goals.planDelivered(planId, 'A plan', AT)
      const told = async () =>
        (await decisions()).flatMap(({ taskId }) =>
          taskId?.startsWith('goal-plan:') ? [taskId] : []
        )
      expect(await told()).toEqual([])
      // It can't be confirmed either, though nothing about it changed.
      expect(goals.confirmPlan('chief', planId, phone, AT)).toMatchObject({ ok: false })
      expect(goals.readPlan('chief', planId, AT)).toMatchObject({
        standing: 'waiting',
        moving: true
      })
      goals.itemRetired(asked.id)
      expect(await told()).toEqual([`goal-plan:${planId}`])
      expect(goals.confirmPlan('chief', planId, phone, AT)).toMatchObject({ outcome: 'confirmed' })
    }
  )

  it('is hidden by no newer ones that can’t be confirmed, however many', async () => {
    const { release, guide, notes, planId: oldest, deliver } = planned()
    deliver()
    const delivered = (id: string, minute: number): string => {
      const plan = drawn([{ id, action: 'accept' }], AT + minute)
      goals.planDelivered(plan, `Plan ${minute}`, AT + minute)
      return plan
    }
    // Every other one is of a goal that is paused before the phone reads.
    const made = Array.from({ length: 50 }, (_, index) => ({
      holds: index % 2 === 0,
      id: delivered(index % 2 === 0 ? guide : notes, index + 1)
    }))
    goals.updateGoal('docs', release.id, { status: 'paused' }, AT)
    const listed = async () =>
      (await decisions()).map(({ taskId }) => taskId!.replace('goal-plan:', '')).toSorted()
    // The newest twenty that hold, and none that does not.
    const holding = made.flatMap(({ holds, id }) => (holds ? [id] : []))
    expect(await listed()).toEqual(holding.slice(-20).toSorted())
    // With all of those over as well, the one from before them is there to confirm.
    const db = new SyncDatabase(join(root, 'goals.sqlite'))
    db.prepare('DELETE FROM goal_plans WHERE id IN (SELECT value FROM json_each(?))').run(
      JSON.stringify(holding)
    )
    db.close()
    expect(await listed()).toEqual([oldest])
  })

  it('leaves the list once its time runs out', async () => {
    planned().deliver()
    const at = async (now: number) =>
      (
        await readGatewayBotItems(join(root, 'items.sqlite'), now, join(root, 'goals.sqlite'))
      ).filter((fact) => fact.kind === 'attention' && fact.attention.kind === 'decision')
    const day = 24 * 60 * 60 * 1000
    expect(await at(AT + day - 1)).toHaveLength(1)
    expect(await at(AT + day)).toEqual([])
  })
})
