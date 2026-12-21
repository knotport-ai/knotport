// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { bindUsageLimitFooter } from '../../status-bar/usage/usage-limit-footer'
import { NativeChatKnotportStopContext } from '../messages/notices/native-chat-knotport-stop-context'
import { NativeChatUsageLimitDock } from './NativeChatUsageLimitDock'

const openUrl = vi.fn(async () => undefined)
const LINK = 'Check usage and free resets on claude.ai'
const HOUR = 60 * 60 * 1000

beforeEach(() => {
  openUrl.mockClear()
  Object.assign(window, { api: { shell: { openUrl } } })
})
afterEach(cleanup)

type LimitedChatProps = { agent: 'claude' | 'codex'; continueAt: number }

function LimitedChat({ agent, continueAt }: LimitedChatProps): React.JSX.Element {
  const stop = useMemo(
    () => ({
      hostLabel: null,
      remoteHost: false,
      continueAvailable: false,
      offeredTurnItemId: null,
      continueNow: () => {},
      continueUsageLimit: () => {},
      usageLimitTurnItemId: `legacy:${agent}:session:turn`,
      usageLimitContinueAt: continueAt
    }),
    [agent, continueAt]
  )
  return (
    <TooltipProvider>
      <span ref={bindUsageLimitFooter} />
      <NativeChatKnotportStopContext.Provider value={stop}>
        <NativeChatUsageLimitDock activeAgent={agent} joinTo="composer" messages={[]}>
          <textarea />
        </NativeChatUsageLimitDock>
      </NativeChatKnotportStopContext.Provider>
    </TooltipProvider>
  )
}

/** The chat's real limit card, opened from the status bar as a person opens it. */
function openLimitCard(agent: LimitedChatProps['agent'], continueAt: number): void {
  render(<LimitedChat agent={agent} continueAt={continueAt} />)
  fireEvent.click(screen.getByRole('button', { name: /limit options/ }))
  expect(document.querySelector('[data-native-chat-usage-card]')).not.toBeNull()
}

it("points a limited Claude chat to Claude's usage page and /limit-reset", () => {
  openLimitCard('claude', Date.now() + HOUR)
  const link = screen.getByRole('button', { name: LINK })
  expect(link.closest('p')?.textContent).toBe(
    `${LINK}, or redeem one with /limit-reset in a Claude terminal.`
  )
  expect(screen.getByText('/limit-reset').tagName).toBe('CODE')
  fireEvent.click(link)
  expect(openUrl.mock.calls).toEqual([['https://claude.ai/settings/usage']])
})

it('leaves it out for other agents and once Claude can continue', () => {
  openLimitCard('codex', Date.now() + HOUR)
  expect(screen.queryByRole('button', { name: LINK })).toBeNull()
  cleanup()
  openLimitCard('claude', Date.now() - HOUR)
  expect(screen.queryByRole('button', { name: LINK })).toBeNull()
})
