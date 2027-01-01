import { expect, it } from 'vitest'
import { botCodeWork, BotCodeWorkSchema } from './bot-code-work'

it("takes the bot's own answer, then its computer's, then workers", () => {
  expect(botCodeWork(undefined, undefined)).toBe('workers')
  expect(botCodeWork({}, { botCodeWork: 'self' })).toBe('self')
  expect(botCodeWork({ codeWork: 'workers' }, { botCodeWork: 'self' })).toBe('workers')
  expect(botCodeWork({ codeWork: 'self' }, {})).toBe('self')
})

it('reads a value a newer build saved as unset, and never accepts it over RPC', () => {
  const later: Record<string, unknown> = { codeWork: 'later' }
  expect(botCodeWork(later, { botCodeWork: 'self' })).toBe('self')
  expect(BotCodeWorkSchema.safeParse('later').success).toBe(false)
  expect(BotCodeWorkSchema.safeParse('self').success).toBe(true)
})
