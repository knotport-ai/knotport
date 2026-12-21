import { describe, expect, it } from 'vitest'
import { parseClaudeModelList } from './claude-model-list-probe'
import {
  CLAUDE_2_1_352_ROWS,
  CLAUDE_2_1_354_ROWS,
  claudeListModelsReply
} from './claude-model-listings.test-fixture'

function listing(models: unknown[]): string {
  return `${JSON.stringify({
    type: 'control_response',
    response: { subtype: 'success', response: { models } }
  })}\n`
}

describe('parseClaudeModelList labels', () => {
  it('names aliases and full model ids alike, without the Claude vendor', () => {
    const rows = parseClaudeModelList(
      listing([
        {
          value: 'default',
          displayName: 'Default (recommended)',
          resolvedModel: 'claude-sonnet-5'
        },
        { value: 'opus', displayName: 'Opus', resolvedModel: 'claude-opus-5-5' },
        {
          value: 'claude-fable-5-2',
          displayName: 'Claude Fable 5.2',
          resolvedModel: 'claude-fable-5-2'
        },
        { value: 'claude-sonnet-5', displayName: 'Claude Sonnet 5' },
        { value: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' }
      ])
    )
    expect(rows.map((row) => [row.id, row.label])).toEqual([
      ['claude-opus-5-5', 'Opus 5.5'],
      ['claude-fable-5-2', 'Fable 5.2'],
      ['claude-sonnet-5', 'Sonnet 5'],
      ['claude-opus-4-8', 'Opus 4.8'],
      ['opus', 'Opus']
    ])
  })

  it('keeps version-first legacy names and labels without a vendor as the CLI wrote them', () => {
    const rows = parseClaudeModelList(
      listing([
        { value: 'claude-3-5-sonnet-20241022', displayName: 'Claude 3.5 Sonnet' },
        { value: 'my-gateway-model', displayName: 'Team Gateway' },
        { value: 'custom-route', displayName: 'Claude via Gateway' }
      ])
    )
    expect(rows.map((row) => row.label)).toEqual([
      'Claude 3.5 Sonnet',
      'Team Gateway',
      'Claude via Gateway'
    ])
  })

  it("names an alias from its own id when the CLI gives it a listed row's name", () => {
    const rows = parseClaudeModelList(
      listing([
        { value: 'claude-opus-5-5', displayName: 'Claude Opus 5.5' },
        { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5' }
      ])
    )
    expect(rows.map((row) => [row.id, row.label])).toEqual([
      ['claude-opus-5-5', 'Opus 5.5'],
      ['claude-opus-5', 'Opus 5'],
      ['opus', 'Opus']
    ])
  })
})

describe('parseClaudeModelList for Claude Code 2.1.354', () => {
  const rows = parseClaudeModelList(claudeListModelsReply(CLAUDE_2_1_354_ROWS))
  const find = (id: string) => rows.find((row) => row.id === id)

  it('keys the aliases by the versions they run and marks the default', () => {
    expect(
      ['opus', 'fable', 'sonnet', 'haiku'].map((alias) => [alias, find(alias)?.resolvedModel])
    ).toEqual([
      ['opus', 'claude-opus-5-6'],
      ['fable', 'claude-fable-5-2'],
      ['sonnet', 'claude-sonnet-5-6'],
      ['haiku', 'claude-haiku-5-5']
    ])
    expect(rows.filter((row) => row.isDefault).map((row) => row.id)).toEqual(['claude-opus-5-6'])
  })

  it('takes effort levels and Fast from the CLI, which offers no Fast on Opus 5.6', () => {
    const all = ['low', 'medium', 'high', 'xhigh', 'max']
    for (const id of ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6']) {
      expect(find(id)?.effortLevels).toEqual(all)
    }
    expect(find('claude-opus-4-6')?.effortLevels).toEqual(['low', 'medium', 'high', 'max'])
    expect(
      ['claude-opus-5-6', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-6'].map(
        (id) => find(id)?.supportsFastMode
      )
    ).toEqual([false, true, true, false])
  })
})

describe('parseClaudeModelList for a CLI older than a listed model', () => {
  const rows = parseClaudeModelList(claudeListModelsReply(CLAUDE_2_1_352_ROWS))
  const find = (id: string) => rows.find((row) => row.id === id)

  it('offers the newer models without the refusal text, or Fast the CLI only guesses at', () => {
    for (const [id, label] of [
      ['claude-opus-5-6', 'Opus 5.6'],
      ['claude-sonnet-5-6', 'Sonnet 5.6']
    ]) {
      expect(find(id)).toEqual({
        id,
        label,
        resolvedModel: id,
        effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
        supportsFastMode: false,
        supportsAutoMode: true
      })
    }
  })

  it('leaves the default and the aliases on the models that CLI runs for them', () => {
    expect(rows.filter((row) => row.isDefault).map((row) => row.id)).toEqual(['claude-opus-5-5'])
    expect(find('opus')?.resolvedModel).toBe('claude-opus-5-5')
    expect(find('sonnet')?.resolvedModel).toBe('claude-sonnet-5-5')
  })

  it('still leaves out placeholders and models the account cannot use', () => {
    const row = (value: string, description: string) => ({
      value,
      displayName: value,
      description,
      disabled: true
    })
    expect(
      parseClaudeModelList(
        listing([
          { value: 'claude-opus-5-5', displayName: 'Opus 5.5' },
          row('cc-update-required-1', 'Not supported in this version of Claude Code'),
          row('claude-sonnet-4-6', 'Not available'),
          row('claude-opus-5-6', 'Disabled by your organization')
        ])
      ).map(({ id }) => id)
    ).toEqual(['claude-opus-5-5'])
  })

  it('reads the listing around the unrecognized-model notice', () => {
    const notice =
      '[claude-code:unrecognized_model] {"model":"claude-opus-5-6","query_source":"sdk"}\n'
    const reply = claudeListModelsReply(CLAUDE_2_1_352_ROWS)
    expect(parseClaudeModelList(`${notice}${reply}${notice}`)).toEqual(rows)
  })
})
