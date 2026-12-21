import { expect, it } from 'vitest'
import bundled from './agent-cli-model-requirements.json'
import { modelsNeedingCliUpdate } from './agent-cli-model-requirements'

const needed = (installed: string, latest: string) =>
  modelsNeedingCliUpdate(bundled, 'claude', installed, latest)

it('offers the Claude Code update that brings Opus 5.6 and Sonnet 5.6', () => {
  expect(needed('2.1.352', '2.1.354')).toEqual([
    { id: 'claude-opus-5-6', name: 'Opus 5.6', minVersion: '2.1.354' },
    { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', minVersion: '2.1.354' }
  ])
})

it('offers nothing once installed, or while no release brings the models', () => {
  expect(needed('2.1.354', '2.1.354')).toEqual([])
  expect(needed('2.1.352', '2.1.353')).toEqual([])
})
