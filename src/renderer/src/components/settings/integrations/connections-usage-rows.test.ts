import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { translate } from '@/i18n/i18n'
import type { ConnectionPrincipal } from '../../../../../shared/connections/connection-views'
import { refusedModes } from './connection-names'
import { USAGE } from './connections-pane.test-fixture'
import { usageLines, usageNote, usageSummary, type UsageLine } from './connections-usage-rows'

const t: Translate = translate
const alex = { connectorId: 'gmail', accountId: 'alex@example.com' }
const team = { connectorId: 'gmail', accountId: 'team@example.com' }
const github = { connectorId: 'github', accountId: 'octo-owner' }

const line = (access: Partial<ConnectionPrincipal>): UsageLine => ({
  key: 'bot:b',
  principal: { id: 'b', type: 'bot', label: 'B' },
  cells: [
    {
      connectorId: 'github',
      access: { id: 'b', type: 'bot', label: 'B', mode: 'read', isDefault: false, ...access }
    }
  ]
})

describe('usageLines', () => {
  it('lists bots before agents, each in the order the host gave', () => {
    const [first] = USAGE
    const mixed = [{ ...first!, principals: first!.principals.toReversed() }]
    expect(usageLines(mixed, alex).map(({ principal }) => principal.label)).toEqual([
      'Planner',
      'Release Bot',
      'Codex',
      'Claude Code'
    ])
  })

  it('puts the three services of a Google account on one line', () => {
    const planner = usageLines(USAGE, alex).find(({ principal }) => principal.id === 'planner')
    expect(planner?.cells.map(({ connectorId, access }) => [connectorId, access?.mode])).toEqual([
      ['gmail', 'read'],
      ['google_calendar', 'auto_write'],
      ['google_drive', 'read']
    ])
  })

  it('lists a bot limited to one Google account only under that account', () => {
    const ids = (account: typeof alex) =>
      usageLines(USAGE, account).map(({ principal }) => principal.id)
    expect(ids(alex)).not.toContain('inbox')
    expect(ids(team)).toContain('inbox')
  })

  it('keeps a bot without access on the list, as Off', () => {
    const inbox = usageLines(USAGE, github).find(({ principal }) => principal.id === 'inbox')
    expect(inbox?.cells[0]?.access?.mode).toBe('off')
  })
})

describe('usageSummary', () => {
  it('counts only who can reach the account now', () => {
    expect(usageSummary(usageLines(USAGE, github), t)).toBe('2 bots · 1 agent')
    expect(usageSummary([line({ mode: 'read' })], t)).toBe('1 bot')
    expect(usageSummary([line({ mode: 'off' })], t)).toBeNull()
  })
})

describe('usageNote', () => {
  it.each<[Partial<ConnectionPrincipal>, string | null]>([
    [{ isDefault: true }, 'Default'],
    [{ allowedRepos: ['owner/repo'] }, '1 repository'],
    [{ allowedRepos: ['owner/repo', 'owner/site'] }, '2 repositories'],
    [{ allRepos: true, mode: 'auto_write' }, 'All repositories (from before)'],
    [{ accounts: ['a'] }, '1 of 2 accounts'],
    [{ yieldedTo: 'github', isDefault: true }, 'Yielding to its own “github”'],
    [{}, null]
  ])('says %j as %s', (access, note) => {
    expect(usageNote(line(access), 2, false, t)).toBe(note)
  })

  it('says an account is signed out instead of its defaults', () => {
    expect(usageNote(line({ isDefault: true }), 1, true, t)).toBe('Account signed out')
  })
})

it('lets the owner turn Apple data on for an agent, but never unasked', () => {
  for (const source of ['apple-calendar', 'apple-reminders', 'apple-contacts']) {
    expect(Object.keys(refusedModes(source, 'external_client', t))).toEqual(['auto_write'])
  }
})
