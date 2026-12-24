// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { AppRailFrame } from './AppRailFrame'
import { APP_RAIL_WIDTH } from './app-rail-layout'

afterEach(cleanup)
it('keeps navigation docked on pointer exit and keyboard focus', () => {
  render(
    <AppRailFrame label="Navigation" divided>
      <button type="button">Chat</button>
    </AppRailFrame>
  )
  const nav = screen.getByRole('navigation')
  const chat = screen.getByRole('button', { name: 'Chat' })
  fireEvent.pointerLeave(nav)
  chat.focus()
  expect(document.activeElement).toBe(chat)
  expect(nav.style.width).toBe(`${APP_RAIL_WIDTH}px`)
  expect(nav.querySelectorAll('button')).toHaveLength(1)
  expect(nav.closest('[data-app-rail-auto-hide]')).toBeNull()
})
