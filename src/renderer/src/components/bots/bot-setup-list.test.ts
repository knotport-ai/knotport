import { describe, expect, it } from 'vitest'
import type { BotAgent } from '../../../../shared/bot-types'
import {
  addSetup,
  canAddSetup,
  listedSetup,
  moveSetup,
  removeSetup,
  replaceSetup,
  setupRowChoices
} from './bot-setup-list'

const choices: BotAgent[] = ['claude', 'codex', 'gemini', 'cursor', 'opencode', 'pi']

describe('ordered bot setup lists', () => {
  it('adds the first free agent, never the primary or one already listed, up to the max', () => {
    let list = addSetup([], choices, 4, ['claude'])
    expect(list).toEqual([{ agent: 'codex' }])
    list = addSetup(list, choices, 4, ['claude'])
    list = addSetup(list, choices, 4, ['claude'])
    list = addSetup(list, choices, 4, ['claude'])
    expect(list.map((setup) => setup.agent)).toEqual(['codex', 'gemini', 'cursor', 'opencode'])
    expect(canAddSetup(list, choices, 4, ['claude'])).toBe(false)
    expect(addSetup(list, choices, 4, ['claude'])).toEqual(list)
    // No agent left to add, below the max.
    expect(canAddSetup([{ agent: 'codex' }], ['claude', 'codex'], 4, ['claude'])).toBe(false)
  })

  it('offers each row its own agent and those no other row or the primary holds', () => {
    const list = [{ agent: 'codex' as const }, { agent: 'gemini' as const }]
    expect(setupRowChoices(choices, list, 0, ['claude'])).toEqual([
      'codex',
      'cursor',
      'opencode',
      'pi'
    ])
  })

  it('moves a row within the list and leaves the ends in place', () => {
    const list = [{ agent: 'codex' as const }, { agent: 'gemini' as const }]
    expect(moveSetup(list, 1, -1).map((setup) => setup.agent)).toEqual(['gemini', 'codex'])
    expect(moveSetup(list, 0, -1)).toEqual(list)
    expect(moveSetup(list, 1, 1)).toEqual(list)
  })

  it('removes a row, and replaces one keeping each agent once with its own model and effort', () => {
    const list = [
      { agent: 'codex' as const, launch: { model: 'gpt-6.3', options: { effort: 'high' } } },
      { agent: 'gemini' as const }
    ]
    expect(removeSetup(list, 0)).toEqual([{ agent: 'gemini' }])
    expect(replaceSetup(list, 1, { agent: 'codex' })).toEqual([{ agent: 'codex' }])
    expect(replaceSetup(list, 1, { agent: 'gemini', launch: { model: 'gemini-3-pro' } })).toEqual([
      list[0],
      { agent: 'gemini', launch: { model: 'gemini-3-pro' } }
    ])
    // A picker's setup keeps its agent and launch, never the bot's permission.
    const picked = { agent: 'codex' as const, launch: { model: 'gpt-6.3' }, permissionMode: 'auto' }
    expect(listedSetup(picked)).toEqual({ agent: 'codex', launch: { model: 'gpt-6.3' } })
  })
})
