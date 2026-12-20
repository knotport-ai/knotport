import { describe, expect, it } from 'vitest'
import { structuredChatDisplayName } from '../agent-session/view/structured-chat-row-name'
import { conversationNameSeed } from '../source-control/ai/generation/conversation-name-generation'
import { botChatPreviewText } from './bot-chat-preview-text'
import { chatPaneKey } from '../agent-session/view/chat-pane-address'
import { selectBotRowLine } from './bot-row-line'

describe('botChatPreviewText', () => {
  it('drops single * and _ emphasis marks like ** and __', () => {
    expect(botChatPreviewText('All *unit* tests pass, see _notes_ and **details**.')).toBe(
      'All unit tests pass, see notes and details.'
    )
  })

  it('keeps asterisks and underscores that do not mark emphasis', () => {
    expect(botChatPreviewText('2 * 3 * 4 in snake_case_name')).toBe('2 * 3 * 4 in snake_case_name')
    expect(botChatPreviewText('Run `*.ts` and `_private_` now')).toBe('Run *.ts and _private_ now')
  })

  it('strips <frozen_turn_identity> and leading internal XML tags across previews, seeds, titles, and bot row lines', () => {
    const truncated =
      '<frozen_turn_identity> conversation_id: 0193a600-0000-7000-8000-000000000001 conversation_kind: direct'
    const fullSharedTurn = [
      '<frozen_turn_identity>',
      'conversation_id: 0193a600-0000-7000-8000-000000000001',
      '</frozen_turn_identity>',
      '',
      '<conversation_memory_scope>',
      'scope_dir: /tmp/scope',
      '</conversation_memory_scope>',
      '',
      'Trigger message (0193a600-0000-7000-8000-000000000002):',
      '@Remember anything summarize today'
    ].join('\n')

    expect(botChatPreviewText(truncated)).toBe('')
    expect(botChatPreviewText(fullSharedTurn)).toBe('@Remember anything summarize today')
    expect(botChatPreviewText('<conversation_memory_scope> scope_dir: /tmp/x')).toBe('')
    expect(conversationNameSeed(truncated)).toBeNull()
    expect(conversationNameSeed(fullSharedTurn)).toBe('@Remember anything summarize today')
    expect(structuredChatDisplayName(null, truncated, 'Claude')).toBe('Claude')

    const line = selectBotRowLine(
      {
        paused: false,
        rows: [{ paneKey: 'chat:s1', updatedAt: 100, status: 'Working on notes' }],
        chatSessionId: null,
        links: [],
        chats: [{ paneKey: 'chat:s1', title: truncated }],
        waits: [],
        now: 200
      },
      {
        paneKey: (r) => r.paneKey,
        subagent: () => false,
        live: () => true,
        needsYou: () => false,
        updatedAt: (r) => r.updatedAt,
        status: (r) => r.status,
        at: () => 100
      }
    )
    expect(line).toEqual({ kind: 'activity', place: null, text: 'Working on notes', at: 100 })
  })
})

it('uses the Home ask count when a waiting chat has no current reply', () => {
  const input = {
    paused: false,
    rows: [chatPaneKey('home')],
    chatSessionId: 'home',
    links: [],
    waits: [],
    now: 1,
    needsYou: 4
  }
  const reader = {
    paneKey: (key: string) => key,
    subagent: () => false,
    live: () => true,
    needsYou: () => true,
    updatedAt: () => 1,
    status: () => null,
    at: () => null
  }
  expect(selectBotRowLine(input, reader)).toEqual({ kind: 'needYouElsewhere', count: 4 })
  expect(selectBotRowLine({ ...input, needsYou: 0 }, { ...reader, needsYou: () => false })).toEqual(
    { kind: 'replying', place: null }
  )
})
