import { expect, it, vi } from 'vitest'
import { botUsedWorker, ownerChoseCodeWork } from './bot-workers-intro'

type Settings = Record<string, unknown>

function host(settings: Settings = {}) {
  const updateSettings = vi.fn((updates: Settings) => Object.assign(settings, updates))
  const store = { getSettings: () => settings, updateSettings }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the intro reads and writes only the settings.
  const runtime = { requireStore: () => store } as unknown as Parameters<typeof botUsedWorker>[0]
  return { runtime, settings, updateSettings }
}

it("owes the card from a bot's first worker, once", () => {
  const { runtime, settings, updateSettings } = host()
  botUsedWorker(runtime, {})
  expect(settings.botWorkersIntro).toBe('due')
  botUsedWorker(runtime, {})
  expect(updateSettings).toHaveBeenCalledTimes(1)
  ownerChoseCodeWork(runtime)
  expect(settings.botWorkersIntro).toBe('told')
  botUsedWorker(runtime, {})
  expect(settings.botWorkersIntro).toBe('told')
})

it('owes nothing to an owner who already chose, for the bot or for every bot', () => {
  const own = host()
  botUsedWorker(own.runtime, { codeWork: 'workers' })
  const every = host({ botCodeWork: 'workers' })
  botUsedWorker(every.runtime, {})
  for (const { updateSettings } of [own, every]) {
    expect(updateSettings).not.toHaveBeenCalled()
  }
  ownerChoseCodeWork(own.runtime)
  expect(own.settings.botWorkersIntro).toBe('told')
})
