// @vitest-environment happy-dom
import { render, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatKnotportStopContext } from '../messages/notices/native-chat-knotport-stop-context'
import { bindUsageLimitFooter } from '../../status-bar/usage/usage-limit-footer'
import { NativeChatUsageLimitDock } from './NativeChatUsageLimitDock'

vi.mock('./NativeChatUsageLimitCard', () => ({
  NativeChatUsageLimitCard: () => <div data-native-chat-usage-card="" />
}))
afterEach(cleanup)

const context = {
  hostLabel: null,
  remoteHost: false,
  continueAvailable: false,
  offeredTurnItemId: null,
  continueNow: vi.fn(),
  continueUsageLimit: vi.fn(),
  usageLimitTurnItemId: 'legacy:claude:session:turn'
}

it('keeps the composer clean and removes the original provider action after switching', () => {
  const tree = (activeAgent: string) => (
    <>
      <span ref={bindUsageLimitFooter} data-testid="footer" />
      <NativeChatKnotportStopContext.Provider value={context}>
        <NativeChatUsageLimitDock activeAgent={activeAgent} joinTo="composer" messages={[]}>
          <textarea />
        </NativeChatUsageLimitDock>
      </NativeChatKnotportStopContext.Provider>
    </>
  )
  const { container, getByTestId, rerender } = render(tree('claude'))
  expect(getByTestId('footer').textContent).toContain('Claude')
  expect(container.querySelector('[data-native-chat-usage-card]')).toBeNull()
  rerender(tree('codex'))
  expect(getByTestId('footer').textContent).toBe('')
  expect(container.textContent).not.toContain('Codex')
  expect(container.querySelector('textarea')).not.toBeNull()
})
