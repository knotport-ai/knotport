// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { WslHostsSection } from './WslHostsSection'

const initial = useAppStore.getState()
const EMPTY = 'No WSL hosts yet'

beforeEach(() => {
  vi.stubGlobal('api', { ...window.api, runtimeEnvironments: { wslHosts: {} } })
  useAppStore.setState({ runtimeEnvironments: [] })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

const show = (listKnown: boolean): ReturnType<typeof render> =>
  render(
    <TooltipProvider>
      <WslHostsSection onChanged={() => {}} listKnown={listKnown} />
    </TooltipProvider>
  )

it('says nothing about having no WSL hosts until the server list answers, then says it once', () => {
  const view = show(false)
  const held = screen.getByText(EMPTY).closest('[aria-hidden="true"]')
  expect(held?.className).toContain('invisible')
  expect(held?.hasAttribute('inert')).toBe(true)
  expect(
    screen.queryAllByRole('status').filter((node) => node.textContent?.includes(EMPTY))
  ).toHaveLength(0)

  act(() =>
    view.rerender(
      <TooltipProvider>
        <WslHostsSection onChanged={() => {}} listKnown />
      </TooltipProvider>
    )
  )
  expect(screen.getByText(EMPTY).closest('[aria-hidden="true"]')).toBeNull()
  expect(
    screen.getAllByRole('status').filter((node) => node.textContent?.includes(EMPTY))
  ).toHaveLength(1)
})
