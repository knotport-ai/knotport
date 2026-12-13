// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { publishBots, readLocalDefaultsPending } from './bot-catalog-snapshot'

it('holds automatic landing while local default bots are still being added', () => {
  const reply = { threadReplies: false, webhooks: false }
  publishBots([], { ...reply, defaultBotsPending: true })
  expect(readLocalDefaultsPending()).toBe(true)
  publishBots([])
  expect(readLocalDefaultsPending()).toBe(true)
  publishBots([], { ...reply, defaultBotsPending: false })
  expect(readLocalDefaultsPending()).toBe(false)
})
