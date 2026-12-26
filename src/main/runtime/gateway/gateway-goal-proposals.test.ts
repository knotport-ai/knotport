import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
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
