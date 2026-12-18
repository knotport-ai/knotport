import { expect, it } from 'vitest'
import { agentPickerSearchPattern, filterAgentPickerEntries } from './agent-launch-picker-search'

const matched = (label: string, query: string) =>
  [...label.matchAll(agentPickerSearchPattern(query) ?? /$^/g)].map((match) => match[0])

it('highlights the words search matched, however the query is punctuated', () => {
  expect(matched('Opus 5.5', 'opus-5.5')).toEqual(['Opus', '5.5'])
  expect(matched('GPT-6.2-Sol', 'gpt 6.2')).toEqual(['GPT', '6.2'])
  expect(matched('Claude (a+b)', 'a+b')).toEqual(['a+b'])
  expect(agentPickerSearchPattern('  - ')).toBeNull()
})

it('matches terminal names in the shared picker even with an abbreviated label', () => {
  const entry = {
    agent: 'codebuddy' as const,
    label: 'CodeBuddy',
    rows: [],
    surfaces: ['chat' as const],
    defaultSurface: 'chat' as const,
    terminal: {},
    structured: {},
    catalog: { origin: 'probe' as const, fetchedAt: 1, models: [] },
    catalogRead: 'settled' as const
  }
  for (const query of ['workbuddy', 'cbc', 'codebuddy-code']) {
    expect(filterAgentPickerEntries([entry], query)).toEqual([entry])
  }
})
