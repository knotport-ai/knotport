import { expect, it } from 'vitest'
import { GEMINI_LAUNCH_SPEC } from './gemini-acp-launch-spec'
import { parseGeminiModelListing } from './gemini-model-listing'

it('lists Gemini CLI models without opening an ACP session', () => {
  expect(GEMINI_LAUNCH_SPEC.modelDiscovery).toMatchObject({
    kind: 'command',
    args: ['models', '--output-format', 'json'],
    parse: parseGeminiModelListing,
    listingNamesConfiguredModel: false
  })
})

it('keeps CLI order, descriptions and new IDs without inventing reasoning levels', () => {
  const models = parseGeminiModelListing(
    JSON.stringify([
      { modelId: 'auto', displayName: 'Auto', description: 'Choose a model for the task' },
      { modelId: 'gemini-3.5-flash', displayName: 'gemini-3.5-flash' },
      { modelId: 'gemini-3.1-flash-lite', name: 'gemini-3.1-flash-lite' },
      { id: 'provider/future-model', displayName: 'Future model' },
      { modelId: 'gemini-3.5-flash', name: 'Duplicate' },
      null,
      { name: 'Missing ID' }
    ])
  )
  expect(models).toEqual(
    [
      { id: 'auto', label: 'Auto', description: 'Choose a model for the task' },
      { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
      { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
      { id: 'provider/future-model', label: 'Future model' }
    ].map((row) => ({ ...row, isDefault: false, efforts: [], effortsKnown: false }))
  )
})
