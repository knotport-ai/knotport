import { expect, it } from 'vitest'
import type { NativeChatMessage, NativeChatTextBlock } from '../../native-chat-types'
import type { BotAutomationFacts } from '../../../bots/bot-automation-rows'
import type { AutomationRunMessage } from '../../../automations/automation-run-message'
import { nativeChatBotChatRowKind } from './native-chat-bot-chat-rows'

const row = (
  extra: Partial<NativeChatMessage>,
  role: NativeChatMessage['role'] = 'user'
): NativeChatMessage => ({
  id: 'r',
  role,
  source: 'transcript',
  timestamp: 1,
  blocks: [{ type: 'text', text: 'words' }],
  ...extra
})

const ITEM = { uid: 'u', number: 1, title: 'Export default' }
const FROM = { kind: 'agent', senders: [], orchestration: null } as const
const AUTOMATION: BotAutomationFacts = {
  id: 'a',
  name: 'Nightly',
  enabled: true,
  nextRunAt: 0,
  updatedAt: 0,
  dtstart: 0,
  rrule: 'FREQ=DAILY',
  workspaceId: null
}
const RUN: AutomationRunMessage = {
  runId: 'r',
  automation: AUTOMATION,
  trigger: 'scheduled',
  instructionsLength: 0
}

it("keeps the owner's words and the bot's answers", () => {
  expect(nativeChatBotChatRowKind(row({}))).toBe('kept')
  expect(nativeChatBotChatRowKind(row({}, 'assistant'))).toBe('kept')
})

it('folds mail, worker starts, automation runs and terse cards as updates', () => {
  expect(nativeChatBotChatRowKind(row({ from: FROM }))).toBe('update')
  expect(nativeChatBotChatRowKind(row({ agentStart: true, from: FROM }))).toBe('update')
  expect(nativeChatBotChatRowKind(row({ automationRun: RUN }))).toBe('update')
  expect(
    nativeChatBotChatRowKind(
      row({ automationSaved: { change: 'created', automation: AUTOMATION } }, 'system')
    )
  ).toBe('update')
})

it("keeps waiting mail and a run that couldn't start on their own rows", () => {
  expect(nativeChatBotChatRowKind(row({ from: FROM, queued: true }))).toBe('kept')
  const notStarted = { run: RUN, actsFor: [], error: 'Offline', text: 'Run it', at: 1 }
  expect(nativeChatBotChatRowKind(row({ automationRunNotStarted: notStarted }, 'system'))).toBe(
    'kept'
  )
})

it('folds an item a bot moved, leaves the rest of its bookkeeping out, and draws an ask as Needs you', () => {
  const moved = row(
    {
      botItemNote: {
        noteId: 'n',
        by: 'bot',
        entries: [{ ...ITEM, status: 'done', event: 'status', from: 'working', to: 'done' }]
      }
    },
    'system'
  )
  const ownerComment = row(
    {
      botItemNote: {
        noteId: 'n',
        by: 'owner',
        entries: [{ ...ITEM, status: 'working', event: 'commented', text: 'Looks good' }]
      }
    },
    'system'
  )
  const asked = row(
    {
      botItemNote: {
        noteId: 'n',
        by: 'bot',
        entries: [
          { ...ITEM, status: 'working', event: 'commented', text: 'CSV or JSON?' },
          { ...ITEM, status: 'needs_you', event: 'status', from: 'working', to: 'needs_you' }
        ]
      }
    },
    'system'
  )
  expect(nativeChatBotChatRowKind(moved)).toBe('update')
  expect(nativeChatBotChatRowKind(ownerComment)).toBe('hidden')
  expect(nativeChatBotChatRowKind(asked)).toBe('ask')
})

it("never folds an item's move to Needs you, and hides the owner's own moves", () => {
  const move = (by: 'bot' | 'owner', to: 'needs_you' | 'done') =>
    row(
      {
        botItemNote: {
          noteId: 'n',
          by,
          entries: [
            { ...ITEM, status: to, event: 'status', from: 'working', to },
            { ...ITEM, uid: 'v', status: 'done', event: 'status', from: 'working', to: 'done' }
          ]
        }
      },
      'system'
    )
  expect(['ask', 'kept']).toContain(nativeChatBotChatRowKind(move('bot', 'needs_you')))
  expect(nativeChatBotChatRowKind(move('owner', 'done'))).toBe('hidden')
})

const REQUEST = {
  toBotId: 'bot-pip',
  toBotName: 'Pip',
  purpose: 'question',
  subject: 'Which list is newest?'
} as const
const notice = (fields: Partial<NativeChatTextBlock>) =>
  row(
    { blocks: [{ type: 'text', text: 'A line for older clients.', tone: 'notice', ...fields }] },
    'system'
  )

it('folds an edited soul or memory taking effect as an update', () => {
  expect(
    nativeChatBotChatRowKind(notice({ botContext: { botId: 'b', changed: ['soul', 'memory'] } }))
  ).toBe('update')
  // A plain notice still stands on its own.
  expect(nativeChatBotChatRowKind(notice({}))).toBe('kept')
})

it('folds a finished import and a request that went out as updates', () => {
  const importDone = {
    botId: 'b',
    app: 'Fernlog',
    name: 'Moss',
    created: [],
    stayed: [],
    paused: 0
  }
  const sentSessionRequest = {
    purpose: 'handoff',
    recipient: 'Greenhouse plan',
    subject: 'Sort the seed list'
  } as const
  expect(nativeChatBotChatRowKind(notice({ botImportDone: importDone }))).toBe('update')
  expect(nativeChatBotChatRowKind(notice({ sentSessionRequest }))).toBe('update')
  expect(
    nativeChatBotChatRowKind(notice({ botRequest: { ...REQUEST, messageId: 'mail-1' } }))
  ).toBe('update')
})

it('keeps a request that was not sent, and a card that asks, on its own row', () => {
  expect(nativeChatBotChatRowKind(notice({ botRequest: REQUEST }))).toBe('kept')
  expect(
    nativeChatBotChatRowKind(
      notice({ botRequest: { ...REQUEST, messageId: 'mail-1', refusal: 'bot_paused' } })
    )
  ).toBe('kept')
  expect(
    nativeChatBotChatRowKind(
      notice({ botImportPlan: { botId: 'b', app: 'Fernlog', name: 'Moss', items: [] } })
    )
  ).toBe('kept')
})
