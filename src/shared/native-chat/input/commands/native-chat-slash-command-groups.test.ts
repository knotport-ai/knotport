import { describe, expect, it } from 'vitest'
import { structuredSessionSlashCommands } from '../../../agent-session/view/structured-agent-session-slash-menu'
import { buildNativeChatPickerItems } from '../composer/native-chat-picker-items'
import {
  foldNativeChatSlashCommands,
  nativeChatSlashAliasMatch,
  nativeChatSlashCommandGroup,
  orderNativeChatSlashCommands
} from './native-chat-slash-command-groups'
import { classifyNativeChatSend, type SlashCommandSuggestion } from './native-chat-slash-commands'
import { withNativeChatSideChatCommands } from './native-chat-side-chat-command'

const SIDE_COPY = {
  side: 'Ask beside this chat',
  btw: 'Ask beside this chat',
  argumentHint: '<question>',
  unavailableReason: null
}

function codexCatalog(planModeActive = false): SlashCommandSuggestion[] {
  const structured = structuredSessionSlashCommands(
    'codex',
    ['clear', 'compact'],
    [{ name: 'mcp', kind: 'command', description: 'Manage MCP servers' }],
    false,
    true
  )
  return orderNativeChatSlashCommands(
    foldNativeChatSlashCommands(withNativeChatSideChatCommands(structured, SIDE_COPY), {
      planModeActive
    })
  )
}

describe('Bot chat slash groups', () => {
  it('places each known command in Chat, Mode or Account and Tools, and unknown ones in More', () => {
    expect(nativeChatSlashCommandGroup('side')).toBe('chat')
    expect(nativeChatSlashCommandGroup('clear')).toBe('chat')
    expect(nativeChatSlashCommandGroup('plan')).toBe('mode')
    expect(nativeChatSlashCommandGroup('model')).toBe('mode')
    expect(nativeChatSlashCommandGroup('usage')).toBe('tools')
    expect(nativeChatSlashCommandGroup('mcp')).toBe('tools')
    expect(nativeChatSlashCommandGroup('review-pr')).toBe('more')
  })

  it('orders rows by group and keeps a provider’s extras in their own order', () => {
    const ordered = orderNativeChatSlashCommands([
      { name: 'zeta-extra' },
      { name: 'usage' },
      { name: 'alpha-extra' },
      { name: 'plan' },
      { name: 'fork' },
      { name: 'side' }
    ])
    expect(ordered.map((command) => command.name)).toEqual([
      'side',
      'fork',
      'plan',
      'usage',
      'zeta-extra',
      'alpha-extra'
    ])
  })
})

describe('foldNativeChatSlashCommands', () => {
  it('folds /btw into /side and /new into /clear as aliases', () => {
    const names = codexCatalog().map((command) => command.name)
    expect(names).toContain('side')
    expect(names).not.toContain('btw')
    expect(names).toContain('clear')
    expect(names).not.toContain('new')
    const rows = codexCatalog()
    expect(rows.find((row) => row.name === 'side')?.aliases).toContain('btw')
    expect(rows.find((row) => row.name === 'clear')?.aliases).toContain('new')
  })

  it('shows only the mode switch that does something now', () => {
    const building = codexCatalog(false).map((command) => command.name)
    expect(building).toContain('plan')
    expect(building).not.toContain('default')
    const planning = codexCatalog(true).map((command) => command.name)
    expect(planning).toContain('default')
    expect(planning).not.toContain('plan')
  })

  it('never folds a host’s own row away', () => {
    const rows = foldNativeChatSlashCommands([{ name: 'new' }, { name: 'clear' }])
    expect(rows.map((row) => row.name)).toEqual(['new', 'clear'])
  })

  it('keeps folded and hidden names running as commands', () => {
    const rows = codexCatalog()
    expect(classifyNativeChatSend('/btw why?', rows, null, null)).toBe('command')
    expect(classifyNativeChatSend('/new', rows, null, null)).toBe('command')
    expect(classifyNativeChatSend('/usr/local/bin', rows, null, null)).toBe('unknown-token')
    expect(classifyNativeChatSend('and/or', rows, null, null)).toBe('chat')
  })
})

describe('alias matching', () => {
  it('finds a folded row by its old name and says which alias matched', () => {
    const side = codexCatalog().find((row) => row.name === 'side')!
    expect(nativeChatSlashAliasMatch(side, 'bt')).toBe('btw')
    expect(nativeChatSlashAliasMatch(side, 'si')).toBeNull()
    expect(nativeChatSlashAliasMatch(side, '')).toBeNull()
    const items = buildNativeChatPickerItems(codexCatalog(), [], 'btw', '/')
    expect(items.map((item) => item.name)).toEqual(['side'])
  })
})
