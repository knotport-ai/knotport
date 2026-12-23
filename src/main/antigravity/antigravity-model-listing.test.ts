import { expect, it, vi } from 'vitest'
import { parseAgyModelListing, supplementAgySessionModels } from './antigravity-model-listing'
import { agySessionModelDiscovery } from './agy-session-model-discovery'

const AGY_LISTING = [
  'gemini-4-neon\tGemini Neon',
  'gemini-4-carbon\tGemini Carbon',
  'gemini-helium\tGemini Helium',
  'gemini-4-hydrogen\tGemini Hydrogen'
]
  .flatMap((row) => {
    const [id, label] = row.split('\t')
    const levels =
      id === 'gemini-4-carbon' ? ['medium', 'high', 'low'] : ['high', 'xhigh', 'medium', 'low']
    return levels.map((effort) => `${id}-${effort}\t${label} (${effort})`)
  })
  .concat(
    'gemini-future\tGemini Future',
    'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    'gemini-pro-orchestrator-carbon\tOrchestrator (Carbon)'
  )
  .join('\n')

it('keeps the Antigravity CLI order and displays only the effort variants each family lists', () => {
  expect(
    parseAgyModelListing(AGY_LISTING).map((row) => [
      row.id,
      row.label,
      row.efforts.map(({ value }) => value)
    ])
  ).toEqual([
    ['gemini-4-neon', 'Gemini Neon', ['low', 'medium', 'high', 'xhigh']],
    ['gemini-4-carbon', 'Gemini Carbon', ['low', 'medium', 'high']],
    ['gemini-helium', 'Gemini Helium', ['low', 'medium', 'high', 'xhigh']],
    ['gemini-4-hydrogen', 'Gemini Hydrogen', ['low', 'medium', 'high', 'xhigh']],
    ['gemini-future', 'Gemini Future', []],
    ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)', []],
    ['gemini-pro-orchestrator-carbon', 'Orchestrator (Carbon)', []]
  ])
})

it('fills missing models and unobserved efforts without overriding the session menu', async () => {
  const helium = {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    isDefault: false,
    efforts: [],
    effortsKnown: false as const
  }
  const carbon = {
    id: 'gemini-4-carbon',
    label: 'Gemini Carbon',
    isDefault: false,
    efforts: [{ value: 'high', label: 'High' }]
  }
  const runAgent = vi.fn().mockResolvedValue(AGY_LISTING)
  const result = await supplementAgySessionModels({
    models: [helium, carbon],
    runAgent,
    antigravityChatAuth: undefined
  })
  expect(runAgent).toHaveBeenCalledWith(['models'])
  expect(result.map(({ id }) => id)).toEqual([
    'gemini-helium',
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-4-hydrogen',
    'gemini-future',
    'gemini-pro-orchestrator-neon',
    'gemini-pro-orchestrator-carbon'
  ])
  expect(result[0].efforts.map(({ value }) => value)).toEqual(['low', 'medium', 'high', 'xhigh'])
  expect(result[0].effortsKnown).toBeUndefined()
  expect(result[1]).toBe(carbon)
})

it('keeps the host CLI out of other account menus and handles command failure', async () => {
  const runAgent = vi.fn().mockRejectedValue(new Error('The CLI listing failed'))
  expect(agySessionModelDiscovery('/pinned').supplementModels).toBeUndefined()
  await expect(
    supplementAgySessionModels({
      models: [],
      runAgent,
      antigravityChatAuth: { method: 'gemini-api-key' }
    })
  ).resolves.toEqual([])
  expect(runAgent).not.toHaveBeenCalled()
  const models = parseAgyModelListing(AGY_LISTING)
  await expect(
    supplementAgySessionModels({ models, runAgent, antigravityChatAuth: undefined })
  ).resolves.toEqual(models)
})
