// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { HOST_LIST_ROW_LIMIT } from '@/components/host-picker/bounded-host-list'
import { DelegationBotPicker } from './DelegationBotPicker'

vi.mock('../BotAvatar', () => ({ BotAvatar: () => null }))
vi.mock('../bot-presentation', () => ({ botAgentLabel: () => 'Agent' }))
afterEach(cleanup)

it('bounds a large Bot catalog and lets the owner select a match beyond the first page', async () => {
  const bots = Array.from({ length: 1000 }, (_, i) =>
    makeTestBot({ id: String(i), name: `Helper ${i}` })
  )
  const change = vi.fn()
  render(
    <DelegationBotPicker
      bots={bots}
      target={bots[0]}
      onChange={change}
      disabled={false}
      ariaLabel="Task Bot"
      placeholder="Choose"
    />
  )
  const trigger = screen.getByRole('combobox', { name: 'Task Bot' })
  expect(screen.queryAllByRole('option')).toHaveLength(0)
  fireEvent.click(trigger)
  const choices = await screen.findAllByRole('option')
  expect(choices.length).toBeLessThanOrEqual(HOST_LIST_ROW_LIMIT + 1)
  fireEvent.change(screen.getByPlaceholderText('Search bots...'), {
    target: { value: 'Helper 999' }
  })
  fireEvent.click(await screen.findByRole('option', { name: /Helper 999/ }))
  expect(change).toHaveBeenCalledWith('999')
})
