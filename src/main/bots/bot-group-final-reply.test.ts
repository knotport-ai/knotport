import { reserveGroupTurns } from './bot-group-turn-reservation'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { completedGroupReplies } from './bot-group-completed-replies'
import { freezeGroupCorrections, indexFrozenBotGroupJournal } from './bot-group-frozen-turn-items'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { runtimeBotGroups } from './bot-group-runtime'
import { journalSubmission } from './bot-journal-submission.test-fixture'

const journal = vi.hoisted(() => vi.fn())
vi.mock('./bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHost: async () => ({
    journalReads: () => ({ operationWindow: journal })
  })
}))

const SESSION = 'bot-group-member-scout'
const TURN = {
  botId: 'bot-0',
  botName: 'Scout',
  avatar: null,
  agent: 'claude',
  sessionId: SESSION
} as const

const say = (text: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text }]
})
const tool: AgentJournalItemBody = {
  kind: 'tool-call',
  name: 'Read',
  input: {},
  state: 'completed'
}

function snapshot(
  id: string,
  outcome: 'success' | 'failure' | undefined,
  ...steps: AgentJournalItemBody[]
) {
  const userItemId = `${id}-prompt`
  const bodies: AgentJournalItemBody[] = [
    { kind: 'turn', state: 'completed', turnId: id, userItemId, completedAt: 20, outcome },
    { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Check the item' }] },
    ...steps
  ]
  const items: AgentJournalRenderItem[] = bodies.map((body, sequence) => ({
    itemId: sequence === 0 ? id : sequence === 1 ? userItemId : `${id}-${sequence}`,
    revision: 1,
    sequence,
    observedAt: 20,
    turnScope: { kind: 'turn', turnItemId: id },
    body
  }))
  return {
    items,
    submissions: [journalSubmission({ clientMessageId: id, providerItemId: userItemId })]
  }
}

function room() {
  const directory = mkdtempSync(join(tmpdir(), 'knotport-room-final-reply-'))
  const db = new OrchestrationDb(join(directory, 'orchestration.db'))
  onTestFinished(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const runtime = {
    getOrchestrationDb: () => db,
    bots: {
      assertEnabled: () => {},
      list: () => [
        { id: 'bot-0', name: 'Scout', avatar: null, agent: 'claude' },
        { id: 'bot-1', name: 'Bob', avatar: null, agent: 'claude' }
      ]
    },
    notifyBotGroupsChanged: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: settlement and history only use these runtime ports.
  const groups = runtimeBotGroups(runtime as unknown as KnotportRuntimeService)
  const { store } = groups
  const groupId = 'room-1'
  store.put({
    id: groupId,
    name: 'Release',
    hostId: 'local',
    revision: 1,
    folder: '/work/release',
    folderWorkspaceId: 'folder:release',
    createdAt: 0,
    members: [
      { botId: 'bot-0', sessionId: SESSION },
      { botId: 'bot-1', sessionId: 'bot-group-member-bob' }
    ],
    speaking: 'join_in'
  })
  return { groups, store, groupId }
}

it('publishes final room prose while keeping legacy archived answers in context', async () => {
  const { groups, store, groupId } = room()
  const append = (id: string) =>
    store.append({
      id,
      groupId,
      author: { kind: 'owner' },
      text: 'Check the item',
      createdAt: 0,
      turns: [{ ...TURN, operationId: id }]
    })
  const cases = [
    { id: 'answer', outcome: 'success', steps: [say('@Bob let me check'), tool, say('done')] },
    { id: 'failed', outcome: 'failure', steps: [say('Partial answer')] },
    { id: 'tool-only', outcome: 'success', steps: [say('Looking'), tool] }
  ] as const
  for (const { id, outcome, steps } of cases) {
    append(id)
    journal.mockResolvedValueOnce({ snapshot: snapshot(id, outcome, ...steps) })
    await noteBotGroupMemberReply(groups.runtime, SESSION, id)
  }
  expect(store.messages(groupId).some(({ mentioned }) => mentioned)).toBe(false)
  expect(cases.map(({ id }) => store.message(id)?.turns[0]?.reply)).toEqual(['done', null, null])

  const legacy = append('legacy')
  const frozen = indexFrozenBotGroupJournal(snapshot('legacy', undefined, say('Archived answer.')))
  store.update({
    ...legacy,
    turns: [{ ...legacy.turns[0]!, revoked: true, frozenItems: frozen('legacy') }]
  })
  expect(await completedGroupReplies(groups, [store.message('legacy')!])).toEqual(
    new Map([['legacy', 'Archived answer.']])
  )
})

it('reserves only addressed members and keeps automation separate from the owner target', async () => {
  const { groups, store, groupId } = room()
  const group = store.get(groupId)
  const bots = groups.runtime.bots.list()
  const targets = new Map(
    group.members.map(({ sessionId }) => [
      sessionId,
      { botTurnEpoch: 'conversation', steerIntoTurnItemId: `turn-${sessionId}` }
    ])
  )
  const post = await reserveGroupTurns(
    groups,
    group,
    undefined,
    bots,
    ['bot-0'],
    undefined,
    targets
  )
  expect(post.turns).toEqual([
    expect.objectContaining({
      botId: 'bot-0',
      ownerPost: true,
      steerIntoTurnItemId: `turn-${SESSION}`
    })
  ])
  const run = await reserveGroupTurns(groups, group, undefined, bots, ['bot-0'], () => 'automation')
  expect(run.turns[0]).not.toHaveProperty('ownerPost')
  expect(run.turns[0]).not.toHaveProperty('steerIntoTurnItemId')
})

it('freezes each earlier post once and settles the accepted successor across repeated reads', async () => {
  const { groups, store, groupId } = room()
  const ids = ['opening', 'revision', 'final']
  for (const id of ids) {
    store.append({
      id,
      groupId,
      author: { kind: 'owner' },
      text: id,
      createdAt: 1,
      turns: [
        {
          ...TURN,
          operationId: id,
          ownerPost: true,
          ...(id === 'opening' ? {} : { steerIntoTurnItemId: 'opening', botTurnEpoch: 'epoch' })
        }
      ]
    })
  }
  const log = snapshot('opening', 'success', say('One'), tool, say('Two'), say('Three'))
  log.submissions[0].ownerBotId = TURN.botId
  for (const [i, id] of ids.slice(1).entries()) {
    log.submissions.push(
      journalSubmission({
        clientMessageId: `dispatch-${id}`,
        queuedMessageId: id,
        ownerBotId: TURN.botId,
        steerIntoTurnItemId: 'opening',
        answeredInTurn: { via: 'steer', turnItemId: 'opening' },
        botJoin: { sequence: 3 + i, text: {} }
      })
    )
  }
  for (const item of log.items) {
    item.sequence *= 2
  }
  log.submissions[1].botJoin = { sequence: 7, text: { 'opening-2': [3] } }
  log.submissions[2].botJoin = { sequence: 9, text: { 'opening-2': [3], 'opening-4': [3] } }
  journal.mockResolvedValueOnce({ snapshot: log })
  await noteBotGroupMemberReply(groups.runtime, SESSION, 'opening')
  const saved = () => ids.map((id) => store.message(id)!.turns[0])
  const before = saved()
  expect(before.map((t) => t.continuedBy)).toEqual(['revision', 'final', undefined])
  expect(before.map((t) => t.reply)).toEqual(['One', 'Two', 'Three'])
  for (const turn of before.slice(0, 2)) {
    expect(
      turn.frozenItems?.some((row) => row.body.kind === 'turn' && row.body.state === 'running')
    ).toBe(false)
  }
  freezeGroupCorrections(groups, SESSION, structuredClone(log))
  expect(saved()).toEqual(before)
  expect(await completedGroupReplies(groups, store.messages(groupId))).toEqual(
    new Map(ids.map((id, i) => [id, before[i].reply]))
  )
})
