// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { empty as bot } from '../bot-connectors-host-fixture'
import { BotDiscussionConsultRow } from './BotDiscussionConsultRow'

afterEach(cleanup)
const name = 'Let my other bots consult this bot during discussions'

it('is off until its owner turns it on', () => {
  const update = vi.fn(async () => null)
  const local = { ...bot, agent: 'claude' as const }
  const { rerender } = render(<BotDiscussionConsultRow bot={local} update={update} />)
  const control = screen.getByRole('switch', { name })
  expect(control.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(control)
  expect(update).toHaveBeenCalledExactlyOnceWith({ allowDiscussionConsult: true })
  rerender(
    <BotDiscussionConsultRow bot={{ ...local, allowDiscussionConsult: true }} update={update} />
  )
  fireEvent.click(screen.getByRole('switch', { name }))
  expect(update).toHaveBeenLastCalledWith({ allowDiscussionConsult: false })
})

it('is absent for an agent that cannot be held to asking first', () => {
  render(<BotDiscussionConsultRow bot={{ ...bot, agent: 'pi' }} update={vi.fn()} />)
  expect(screen.queryByRole('switch')).toBeNull()
})
