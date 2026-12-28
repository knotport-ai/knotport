// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import { useAppChromeLayout } from './use-app-chrome-layout'

function Host(): React.JSX.Element {
  return <TitlebarLeftControls layout={useAppChromeLayout()} />
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each([true, false])(
  'keeps Back and Forward beside the sidebar toggle (list open: %s)',
  (open) => {
    useAppStore.setState({ activeView: 'terminal', sidebarOpen: open })
    render(
      <TooltipProvider>
        <Host />
      </TooltipProvider>
    )
    const start = screen.getByRole('button', { name: 'Toggle sidebar' }).parentElement!
    const history = screen.getByRole('button', { name: 'Go back' }).parentElement!
    expect(history.contains(screen.getByRole('button', { name: 'Go forward' }))).toBe(true)
    expect(start.nextElementSibling).toBe(history)
    // An auto margin would push the arrows to the far end of the open list, over its own buttons.
    expect(start.className + history.className).not.toMatch(/\bm[lrx]-auto\b|justify-/)
  }
)
