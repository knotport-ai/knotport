import { describe, expect, it } from 'vitest'
import { CLAUDE_SESSION_OPTION_CATALOG } from '../catalog-providers/agent-session-option-catalog-claude-codex'
import { leadingClaudeModelsFirst } from './claude-model-lineup'
import { parseClaudeModelList } from './claude-model-list-probe'
import {
  CLAUDE_2_1_352_ROWS,
  CLAUDE_2_1_354_ROWS,
  claudeListModelsReply,
  newerThanCliRow
} from './claude-model-listings.test-fixture'
import { classifyAgentModels, orderAgentModels } from './legacy-agent-models'

type Row = { id: string; label?: string; isDefault?: boolean; resolvedModel?: string }

/** The current models, the superseded ones, and those shown only while one is the current choice. */
function pickerSections(models: readonly Row[]) {
  const { legacy, hidden } = classifyAgentModels('claude', models)
  const name = ({ id, label }: Row) => label ?? id
  return {
    top: models.filter(({ id }) => !legacy.has(id) && !hidden.has(id)).map(name),
    more: models.filter(({ id }) => legacy.has(id)).map(name),
    hidden: models.filter(({ id }) => hidden.has(id)).map(({ id }) => id)
  }
}

const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id }))

describe('Claude model lineup', () => {
  it('leads with Opus 5.6, Fable 5.2 and Sonnet 5.6 and sorts out every other listed model', () => {
    const listed = parseClaudeModelList(claudeListModelsReply(CLAUDE_2_1_354_ROWS))
    expect(listed.slice(0, 3).map(({ id }) => id)).toEqual([
      'claude-opus-5-6',
      'claude-fable-5-2',
      'claude-sonnet-5-6'
    ])
    expect(pickerSections(listed)).toEqual({
      top: ['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6'],
      more: [
        'Opus 5.5',
        'Sonnet 5.5',
        'Haiku 5.5',
        'Fable 5.1',
        'Haiku 4.5',
        'Sonnet 5',
        'Opus 5',
        'Fable 5',
        'Opus 4.8',
        'Opus 4.7',
        'Opus 4.6'
      ],
      hidden: ['opus', 'fable', 'sonnet', 'haiku']
    })
  })

  it('leads with the same three on a CLI released before 5.6, beside the Opus 5.5 it defaults to', () => {
    const { top, more } = pickerSections(
      parseClaudeModelList(claudeListModelsReply(CLAUDE_2_1_352_ROWS))
    )
    expect(top).toEqual(['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Opus 5.5'])
    expect(more.slice(0, 2)).toEqual(['Sonnet 5.5', 'Haiku 5.5'])
  })

  it('leads with later models as soon as a CLI lists them, and never drops one', () => {
    const later: [string, string][] = [
      ['claude-opus-6', 'Opus 6'],
      ['claude-sonnet-5-7', 'Sonnet 5.7'],
      ['claude-aria-1', 'Aria 1']
    ]
    const known = CLAUDE_2_1_354_ROWS.map((row) => ({ ...row }))
    const enabled = later.map(([id, name]) => ({
      ...newerThanCliRow(id, name),
      description: 'New',
      disabled: false
    }))
    const newer = later.map(([id, name]) => newerThanCliRow(id, name))
    for (const added of [enabled, newer]) {
      const listed = parseClaudeModelList(claudeListModelsReply([...known, ...added]))
      const { top, more } = pickerSections(listed)
      // The default (Opus 5.6) stays until the CLI moves it.
      expect(top).toEqual(['Opus 6', 'Fable 5.2', 'Sonnet 5.7', 'Opus 5.6', 'Aria 1'])
      expect(more).toContain('Sonnet 5.6')
      expect(new Set(listed.map(({ id }) => id))).toEqual(
        new Set([
          ...known.map(({ resolvedModel }) => resolvedModel),
          ...later.map(([id]) => id),
          'opus',
          'fable',
          'sonnet',
          'haiku'
        ])
      )
    }
  })

  it('never folds the account default, such as an organization held on Opus 5.5', () => {
    const models = leadingClaudeModelsFirst<Row>([
      { id: 'claude-opus-5-5', isDefault: true },
      ...rows('claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-sonnet-5-5')
    ])
    expect(pickerSections(models)).toMatchObject({
      top: ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-opus-5-5'],
      more: ['claude-sonnet-5-5']
    })
  })

  it('compares versions as numbers and ignores release dates and context windows', () => {
    const { top, more } = pickerSections(
      rows(
        'claude-opus-5-10',
        'claude-opus-5-6',
        'claude-opus-5-5[1m]',
        'claude-sonnet-5',
        'claude-sonnet-4-20250514',
        'claude-sonnet-4-5-20250929'
      )
    )
    expect(top).toEqual(['claude-opus-5-10', 'claude-sonnet-5'])
    expect(more).toEqual([
      'claude-opus-5-6',
      'claude-opus-5-5[1m]',
      'claude-sonnet-4-20250514',
      'claude-sonnet-4-5-20250929'
    ])
    // One version in two windows is one model generation: neither replaces the other.
    expect(pickerSections(rows('claude-opus-4-6', 'claude-opus-4-6[1m]')).more).toEqual([])
  })

  it('leaves unrecognized ids and families alone, after the lead models', () => {
    const ids = ['team-gateway', 'us.anthropic.claude-opus-5-5', 'claude-mythos-5-2']
    const models = leadingClaudeModelsFirst(rows(...ids, 'claude-sonnet-5-6', 'claude-opus-5-6'))
    expect(models.map(({ id }) => id)).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6', ...ids])
    expect(pickerSections(models).more).toEqual([])
  })

  it('keeps Haiku at the top when it is all the host lists', () => {
    expect(pickerSections(rows('claude-haiku-5-5', 'claude-haiku-4-5-20251001'))).toMatchObject({
      top: ['claude-haiku-5-5'],
      more: ['claude-haiku-4-5-20251001']
    })
  })

  it('orders the built-in aliases the same way, with Opus as the default', () => {
    const { models } = CLAUDE_SESSION_OPTION_CATALOG
    expect(pickerSections(models)).toMatchObject({
      top: ['Opus', 'Fable', 'Sonnet'],
      more: ['Haiku']
    })
    expect(models.filter(({ isDefault }) => isDefault).map(({ id }) => id)).toEqual(['opus'])
  })

  it('orders one flat list newest first without losing a model, whatever order the CLI uses', () => {
    const listed = parseClaudeModelList(claudeListModelsReply(CLAUDE_2_1_354_ROWS))
    const ordered = orderAgentModels('claude', listed)
    expect(new Set(ordered)).toEqual(new Set(listed))
    expect(ordered).toHaveLength(listed.length)
    const { hidden } = classifyAgentModels('claude', listed)
    expect(ordered.filter(({ id }) => !hidden.has(id)).map(({ label }) => label)).toEqual([
      'Opus 5.6',
      'Fable 5.2',
      'Sonnet 5.6',
      'Opus 5.5',
      'Sonnet 5.5',
      'Haiku 5.5',
      'Fable 5.1',
      'Sonnet 5',
      'Opus 5',
      'Fable 5',
      'Opus 4.8',
      'Opus 4.7',
      'Opus 4.6',
      'Haiku 4.5'
    ])
  })

  it('keeps the order other agents list their models in', () => {
    const models = rows(
      'gpt-6.3-astra',
      'gpt-6.2-astra',
      'gpt-6.2-sol',
      'gpt-6-luna',
      'gpt-5.6-luna'
    )
    expect(orderAgentModels('codex', models)).toEqual(models)
  })
})
