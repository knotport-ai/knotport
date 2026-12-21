import { describe, expect, it } from 'vitest'
import {
  CLAUDE_2_1_352_ROWS,
  CLAUDE_2_1_354_ROWS
} from '../../../../shared/agent-session/options/model-catalog/claude-model-listings.test-fixture'
import { wireClaudeModels } from './claude-structured-catalog-listing'
import { listedModels, matchListedModel, seedModels } from './claude-structured-model-catalog'

describe('listedModels labels', () => {
  it('names aliases and full model ids alike, without the Claude vendor', () => {
    const models = listedModels({
      models: [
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
        { value: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' },
        { value: 'claude-3-5-sonnet-20241022', displayName: 'Claude 3.5 Sonnet' },
        { value: 'my-gateway-model' },
        { value: 'custom-route', displayName: 'Claude via Gateway' }
      ]
    })
    expect(models.map((model) => [model.id, model.label])).toEqual([
      ['claude-opus-5-5', 'Opus 5.5'],
      ['claude-fable-5-2', 'Fable 5.2'],
      ['claude-sonnet-5', 'Sonnet 5'],
      ['claude-opus-4-8', 'Opus 4.8'],
      ['claude-3-5-sonnet-20241022', 'Claude 3.5 Sonnet'],
      ['my-gateway-model', 'my-gateway-model'],
      ['custom-route', 'Claude via Gateway'],
      ['opus', 'Opus']
    ])
  })

  it("names an alias from its own id when the CLI gives it a listed row's name", () => {
    const models = listedModels({
      models: [
        { value: 'claude-opus-5-5', displayName: 'Claude Opus 5.5' },
        { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5' }
      ]
    })
    expect(models.map((model) => [model.id, model.label])).toEqual([
      ['claude-opus-5-5', 'Opus 5.5'],
      ['claude-opus-5', 'Opus 5'],
      ['opus', 'Opus']
    ])
  })
})

describe('listedModels order', () => {
  it('publishes Opus 5.6, Fable 5.2 and Sonnet 5.6 first, then the older models and aliases', () => {
    // agentSession.modelCatalog and agentSession.options carry these rows, in this order, to phones.
    const wire = wireClaudeModels(listedModels({ models: CLAUDE_2_1_354_ROWS }))
    expect(wire.slice(0, 6).map(({ id, label }) => [id, label])).toEqual([
      ['claude-opus-5-6', 'Opus 5.6'],
      ['claude-fable-5-2', 'Fable 5.2'],
      ['claude-sonnet-5-6', 'Sonnet 5.6'],
      ['claude-opus-5-5', 'Opus 5.5'],
      ['claude-sonnet-5-5', 'Sonnet 5.5'],
      ['claude-haiku-5-5', 'Haiku 5.5']
    ])
    expect(wire.slice(-4).map(({ id }) => id)).toEqual(['opus', 'fable', 'sonnet', 'haiku'])
    expect(wire.filter(({ isDefault }) => isDefault).map(({ id }) => id)).toEqual([
      'claude-opus-5-6'
    ])
    for (const model of wire.slice(0, 3)) {
      expect(model.efforts.map(({ value }) => value)).toEqual([
        'low',
        'medium',
        'high',
        'xhigh',
        'max'
      ])
      expect(model.chatEfforts).toEqual([{ value: 'ultracode', label: 'Ultracode' }])
    }
  })

  it('still finds the models that saved chats and bots name', () => {
    const models = listedModels({ models: CLAUDE_2_1_354_ROWS })
    const label = (id: string) => matchListedModel(models, id)?.label
    expect(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map(label)).toEqual([
      'Opus 5.5',
      'Sonnet 5.5',
      'Haiku 5.5'
    ])
    expect(matchListedModel(models, 'opus')?.resolvedModel).toBe('claude-opus-5-6')
    expect(matchListedModel(models, 'default')?.id).toBe('claude-opus-5-6')
  })

  it('leads with 5.6 on a CLI released before it, whose default stays Opus 5.5', () => {
    const models = listedModels({ models: CLAUDE_2_1_352_ROWS })
    expect(models.slice(0, 4).map(({ id }) => id)).toEqual([
      'claude-opus-5-6',
      'claude-fable-5-2',
      'claude-sonnet-5-6',
      'claude-opus-5-5'
    ])
    expect(models[0]).toMatchObject({ label: 'Opus 5.6', supportsFastMode: false })
    expect(models[0]).not.toHaveProperty('description')
    expect(models[0].efforts.map(({ value }) => value)).toContain('max')
    expect(matchListedModel(models, 'default')?.id).toBe('claude-opus-5-5')
    expect(matchListedModel(models, 'opus')?.resolvedModel).toBe('claude-opus-5-5')
  })

  it('leaves out disabled rows that no update would enable', () => {
    const disabled = (value: string, description: string) => ({
      value,
      description,
      disabled: true
    })
    expect(
      listedModels({
        models: [
          { value: 'claude-opus-5-5' },
          disabled('cc-update-required-1', 'Not supported in this version of Claude Code'),
          disabled('claude-sonnet-4-6', 'Not available')
        ]
      }).map(({ id }) => id)
    ).toEqual(['claude-opus-5-5'])
  })

  it('falls back to the family aliases in the same order', () => {
    expect(seedModels().map(({ id, isDefault }) => [id, isDefault])).toEqual([
      ['opus', true],
      ['fable', false],
      ['sonnet', false],
      ['haiku', false]
    ])
  })
})
