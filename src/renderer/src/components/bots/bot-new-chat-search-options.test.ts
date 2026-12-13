import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { findMatchingTabAgentLaunchOptions } from '../tab-bar/create-entry/tab-agent-launch-options'
import { buildBotNewChatSearchOptions } from './bot-new-chat-search-options'

const bot: Bot = {
  id: 'release-helper',
  name: 'Release helper',
  hostId: 'local',
  folder: 'release-helper',
  folderWorkspaceId: 'fw-release-helper',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'release-helper-chat',
  createdAt: 0,
  updatedAt: 0
}

const options = buildBotNewChatSearchOptions(bot, [
  { agent: 'claude' },
  { agent: 'codex' },
  { agent: 'cursor', unavailable: 'not-on-host' },
  { agent: 'grok' }
])

const search = (query: string): string[] =>
  findMatchingTabAgentLaunchOptions(query, options).map((option) => option.label)

describe('buildBotNewChatSearchOptions', () => {
  it('finds only the side chat on the agent typed', () => {
    expect(search('codex')).toEqual(['New Codex chat'])
    expect(search('Codex')).toEqual(['New Codex chat'])
    // A shared prefix lists every chat it starts a word of, in the list's order.
    expect(search('cod')).toEqual(['New chat', 'New Codex chat'])
    expect(search('grok')).toEqual(['New Grok chat'])
  })

  it('finds the bot’s default new chat by the agent’s names without Home Chat wording', () => {
    expect(search('claude')).toEqual(['New chat'])
    expect(search('claude code')).toEqual(['New chat'])
    expect(search('claude')).not.toContain('Reset chat')
  })

  it('finds Reset chat by its own name or starts fresh alias', () => {
    expect(search('reset')).toEqual(['Reset chat'])
    expect(search('starts fresh')).toEqual(['Reset chat'])
  })

  it('lists every chat for a word they share, an unavailable one last', () => {
    expect(search('chat')).toEqual([
      'New chat',
      'New Codex chat',
      'New Grok chat',
      'Reset chat',
      'New Cursor chat'
    ])
  })

  it('finds nothing for a word no chat has', () => {
    expect(search('readme')).toEqual([])
    // One keystroke is too little to pick an agent, as in any other workspace.
    expect(search('c')).toEqual([])
  })

  it('launches through the bot and says why a chat cannot start', () => {
    const [claude, , cursor, , reset] = options
    expect(claude?.botChat).toEqual({ bot, agent: 'claude', home: false })
    expect(reset?.botChat).toEqual({ bot, agent: 'claude', home: true })
    expect(cursor).toMatchObject({ disabled: true, botChat: { agent: 'cursor', home: false } })
    expect(cursor?.reason).toBeTruthy()
  })
})
