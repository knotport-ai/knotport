import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { formatKnotportSessionAddress } from '../../shared/agent-session/identity/knotport-session-address'
import { testKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { selectBotRowLine } from '../../shared/bots/bot-row-line'
import { clipAtWord } from '../../shared/text/surrogate-safe-text-slice'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  setAgentSessionRecordUserName,
  type AgentSessionUserNameWrite
} from '../runtime/agent-session/records/agent-session-record-conversation-name'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { retitleStructuredConversationTabs } from '../runtime/session-tabs/chat/structured-conversation-tab-title'
import { buildBotChatBase } from './bot-chat-tree-base'
import { overlayBotChats } from './bot-chat-tree-overlay'
import { backfillBotRequestTitles } from './bot-request-title-backfill'
import { botRequestChatTitle } from './bot-request-view'
import { makeTestBot } from './bot.test-fixture'

const sessionId = testKnotportSessionId('request-chat')
const to = formatKnotportSessionAddress(sessionId)
const bot = makeTestBot({ id: 'docs', chatSessionId: 'home-chat' })
const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
const topic = `API: ${'\u754c'.repeat(75)}`
const legacy = `Superagent: ${clipAtWord(topic, 68)}`
let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

function chat(name = legacy) {
  let record = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
  record.location = { ...record.location, workspaceId }
  record.createdAt = Date.now()
  record.conversationName = name
  record.conversationNameSource = 'user'
  const view = () => agentSessionConversationView(record)
  const listRecords = vi.fn(() => [record])
  const listConversations = () => [view()]
  const setUserConversationName = vi.fn(
    async (id: string, title: string, write: AgentSessionUserNameWrite) => {
      expect(id).toBe(sessionId)
      const saved = setAgentSessionRecordUserName(record, title, write, Date.now())
      record = saved.record
      return { name: record.conversationName ?? null, applied: saved.applied }
    }
  )
  const host = {
    deps: {
      store: { readOnly: false, listRecords, listConversations, latestClearedFrom: () => null }
    },
    setUserConversationName
  }
  return {
    view,
    record,
    listRecords,
    listConversations,
    setUserConversationName,
    repair: (target = bot) => backfillBotRequestTitles(host, [target], () => db)
  }
}

function request(
  options: {
    sender?: string | null
    from?: string
    fromWorker?: boolean
    fromPairedComputer?: string
    subject?: string
    name?: string
    sendKey?: string
  } = {}
) {
  const sender = options.sender === undefined ? 'Superagent' : options.sender
  const fromBotId = sender && !options.fromPairedComputer ? 'chief' : null
  const askers = [{ kind: 'owner' } as const]
  const messageId = 'msg_request'
  db.reserveBotRequest({
    messageId,
    rootKey: 'turn',
    fromBotId,
    toBotId: bot.id,
    purpose: 'handoff',
    depth: 1,
    sendKey: options.sendKey,
    record: JSON.stringify({
      fromBotId,
      fromBotName: sender,
      toBotId: bot.id,
      askers,
      fromWorker: options.fromWorker,
      fromPairedComputer: options.fromPairedComputer
    })
  })
  db.recordBotConversationActsFor(sessionId, { actsFor: askers })
  const current = chat(options.name)
  db.admitReservedBotRequest({
    id: messageId,
    type: 'handoff',
    from: options.from ?? 'reviewer',
    to,
    subject: options.subject ?? topic
  })
  return current
}

it('allows the full subject budget and clips mixed text without splitting a surrogate pair', () => {
  expect(botRequestChatTitle(topic)).toBe(topic)
  expect(botRequestChatTitle(`${topic.slice(0, 78)}\u{1F680}more`)).toBe(`${topic.slice(0, 78)}…`)
})

it('restores the original subject once and projects it through the tab, chat tree and activity line', async () => {
  const current = request({ sendKey: JSON.stringify(['turn', bot.id, 'handoff', 'digest', null]) })
  await current.repair()
  await current.repair()
  expect(current.listRecords).toHaveBeenCalledTimes(1)
  expect(current.setUserConversationName).toHaveBeenCalledTimes(1)
  expect(current.view()).toMatchObject({ conversationName: topic, conversationNameSource: 'user' })
  expect(current.view().updatedAt).toBe(current.record.updatedAt)
  const inputs = { bot, workspaceId, links: [], runs: [], automationById: new Map() }
  const base = buildBotChatBase(
    { db, backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null } },
    { getRecord: current.view, listRecords: current.listConversations },
    inputs,
    [current.view()]
  )
  const side = base.chats.get(sessionId)!
  expect(side.title).toBe(topic)
  const snapshot = retitleStructuredConversationTabs(
    {
      worktree: workspaceId,
      publicationEpoch: 'test',
      snapshotVersion: 1,
      activeGroupId: null,
      activeTabId: null,
      activeTabType: null,
      tabs: [
        {
          id: 'tab',
          type: 'agent-session',
          sessionId,
          title: legacy,
          agent: 'claude',
          isActive: false
        }
      ]
    },
    new Map([[sessionId, current.view().conversationName!]]),
    () => false
  )
  const tabTitle = snapshot!.tabs[0]!.title
  const [row] = overlayBotChats([side], inputs, {
    tabTitles: new Map([[sessionId, tabTitle]]),
    tabbed: new Set([sessionId]),
    rowByPaneKey: new Map(),
    readVerdicts: undefined,
    unseen: new Set()
  })
  expect(row?.title).toBe(topic)
  const line = selectBotRowLine(
    {
      paused: false,
      rows: [side.paneKey],
      chats: [{ paneKey: side.paneKey, title: tabTitle }],
      links: [],
      waits: [],
      chatSessionId: bot.chatSessionId,
      now: 10
    },
    {
      paneKey: (key) => key,
      subagent: () => false,
      needsYou: () => false,
      live: () => false,
      updatedAt: () => 1,
      at: () => 1,
      status: () => 'Done'
    }
  )
  expect(line).toMatchObject({ kind: 'activity', place: { label: topic }, text: 'Done' })
})

it.each([
  { sender: 'Reviewer', fromWorker: true, name: "Reviewer's worker: Topic" },
  { sender: 'Remote', fromPairedComputer: 'Office', name: 'Remote on Office: Topic' },
  { sender: null, from: 'qa-gate', name: 'qa-gate: Topic' },
  { sender: 'x'.repeat(55), name: `${'x'.repeat(39)}…: Topic` }
])('matches the historical sender spelling in $name', async (options) => {
  const current = request({ ...options, subject: 'Topic' })
  await current.repair()
  expect(current.view().conversationName).toBe('Topic')
})

it.each(['Superagent: custom note', 'API: design', topic])(
  'preserves a different or clean title %s',
  async (name) => {
    const current = request({ name })
    await current.repair()
    expect(current.setUserConversationName).not.toHaveBeenCalled()
  }
)

it('skips Home even when the title matches', async () => {
  const current = request()
  await current.repair({ ...bot, chatSessionId: sessionId })
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it('does not infer provenance from a title alone', async () => {
  const current = chat()
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it('rejects a later request even if it would produce the current title', async () => {
  db.insertMessage({ from: 'other', to, subject: 'Earlier mail' })
  const current = request()
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it.each([
  { from: '' },
  { subject: ' ' },
  { sendKey: JSON.stringify(['turn', bot.id, 'handoff', 'digest', sessionId]) }
])('rejects missing metadata or an explicit destination %o', async (options) => {
  const current = request(options)
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it('checks the expected name again if the owner renames the chat during repair', async () => {
  const current = request()
  current.listRecords.mockReturnValueOnce([{ ...current.record }])
  current.record.conversationName = 'Owner: notes'
  await current.repair()
  expect(current.view().conversationName).toBe('Owner: notes')
})

it('does not rename an existing chat first mailed after its creation', async () => {
  const current = request()
  current.record.createdAt -= 60_000
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it('retries after an interrupted journal write and never repeats a completed pass', async () => {
  const current = request()
  current.setUserConversationName.mockRejectedValueOnce(new Error('interrupted'))
  await expect(current.repair()).rejects.toThrow('interrupted')
  await current.repair()
  await current.repair()
  expect(current.view().conversationName).toBe(topic)
  expect(current.setUserConversationName).toHaveBeenCalledTimes(2)
})

it('leaves an auto-generated name alone even when its text matches', async () => {
  const current = request()
  delete current.record.conversationNameSource
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})

it('ignores an unreadable request record', async () => {
  const current = request()
  db.db.prepare("UPDATE bot_requests SET record = 'invalid'").run()
  await current.repair()
  expect(current.setUserConversationName).not.toHaveBeenCalled()
})
