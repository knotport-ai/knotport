// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatPaneHeader } from './NativeChatPaneHeader'

const split = vi.hoisted(() => vi.fn())
vi.mock('./use-structured-chat-pane-actions', () => ({
  useStructuredChatPaneActions: (_tabId: string, _worktreeId: string, groupId: string) => ({
    onSplitRight: () => split(groupId)
  })
}))
vi.mock('./ConversationWorkspaceActions', () => ({ ConversationWorkspaceActions: () => null }))
vi.mock('../../../bots/bot-workspace', () => ({ useBotForChatTab: () => null }))

afterEach(cleanup)

it('keeps floating actions with their own pane without a tab strip or a second title', () => {
  render(
    <TooltipProvider>
      {['left', 'right'].map((groupId) => (
        <section key={groupId} aria-label={groupId}>
          <NativeChatPaneHeader
            tabId={groupId}
            worktreeId="project"
            groupId={groupId}
            nativeChat={{ sessionId: groupId, agent: 'claude' }}
            focused={groupId === 'right'}
            colorScheme="light"
          />
        </section>
      ))}
    </TooltipProvider>
  )
  const buttons = screen.getAllByRole('button', { name: 'Split right' })
  expect(buttons).toHaveLength(2)
  for (const button of buttons) {
    const overlay = button.closest('[data-native-chat-floating-actions][data-chromeless]')
    expect(overlay).not.toBeNull()
    expect(overlay?.querySelector('.pane-title-text')).toBeNull()
    fireEvent.click(button)
    expect(split).toHaveBeenLastCalledWith(button.closest('section')?.getAttribute('aria-label'))
  }
})
