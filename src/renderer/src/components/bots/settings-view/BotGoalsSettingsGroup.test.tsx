// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as catalog from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import {
  docsBot,
  rollupBots,
  superagent
} from '../../native-chat/goal-rollup/goal-rollup.test-fixture'
import { BotGoalsSettingsGroup } from './BotGoalsSettingsGroup'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = (bot: Bot, bots: readonly Bot[] = rollupBots) => {
  vi.spyOn(catalog, 'useBots').mockReturnValue(bots)
  const update = vi.fn(async () => null)
  render(<BotGoalsSettingsGroup bot={bot} update={update} />)
  return update
}
const switches = (): string[] =>
  screen.getAllByRole('switch').map((control) => control.getAttribute('aria-checked') ?? '')

it('sends a bot’s proposals to the Superagent until its owner says otherwise', () => {
  const update = show(docsBot)
  expect(screen.getByText(/^Maple lists them/)).toBeTruthy()
  expect(switches()).toEqual(['true', 'false'])
  fireEvent.click(screen.getByRole('switch', { name: /briefing/ }))
  expect(update).toHaveBeenCalledWith({ goalRollup: 'direct' })
  fireEvent.click(screen.getByRole('switch', { name: 'Urgent ones straight to me' }))
  expect(update).toHaveBeenLastCalledWith({ goalUrgentDirect: true })
})

it('keeps them in the bot’s own chat once turned off, with nothing to say of urgent ones', () => {
  const update = show({ ...docsBot, goalRollup: 'direct' })
  expect(screen.getByText('They come in this bot’s own chat.')).toBeTruthy()
  expect(switches()).toEqual(['false'])
  fireEvent.click(screen.getByRole('switch'))
  expect(update).toHaveBeenCalledWith({ goalRollup: 'superagent' })
})

const WITHOUT: [string, Bot[], RegExp][] = [
  ['no Superagent', [docsBot], /^No Superagent is on/],
  [
    'two of them',
    [docsBot, superagent, { ...superagent, id: 'bot-second' }],
    /^More than one Superagent is on/
  ],
  ['a paused one', [docsBot, { ...superagent, paused: true }], /^No Superagent is on/],
  [
    'one on another computer',
    [docsBot, Object.assign({}, superagent, { hostId: 'runtime:env-1' })],
    /^No Superagent is on/
  ]
]
it.each(WITHOUT)('says why they stay in the bot’s own chat with %s', (_case, bots, line) => {
  show(docsBot, bots)
  expect(screen.getByText(line)).toBeTruthy()
  expect(switches()).toEqual(['true'])
})

it('has nothing to choose for the Superagent itself', () => {
  show(superagent)
  expect(screen.queryByRole('switch')).toBeNull()
})
