// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatStructuredAsyncQuestion } from './NativeChatStructuredAsyncQuestion'
import { registerNativeChatComposerDestination } from '../composer/focus/native-chat-composer-destination'
import {
  resetNativeChatReplyTargetsForTests,
  readNativeChatReplyTarget,
  setNativeChatReplyTarget
} from '../composer/reply/native-chat-reply-target'
import { withNativeChatReplyContext } from '../composer/reply/native-chat-reply-quote'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'
import { clearNativeChatComposerDraftsForTests } from '../drafts/native-chat-draft-reset'
import { projectStructuredAgentSessionMessages } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'

const scope = 'agent-session:approval-test'
const title =
  'Apply both changes?\n\nNo release.\n\n---\n\nInspect before pushing.\n\n```text\nlocal\n```'
const choices = [{ title, options: ['Keep local', 'Apply both'] }]
const send = vi.fn(() => true)
const focus = vi.fn(() => true)
const select = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-native-chat-question-option]'))
const click = (text: string) => fireEvent.click(screen.getByText(text))
let unregister: () => void
beforeEach(() => {
  send.mockClear()
  focus.mockClear()
  resetNativeChatReplyTargetsForTests()
  clearNativeChatComposerDraftsForTests()
  vi.useFakeTimers()
})
afterEach(() => {
  unregister?.()
  cleanup()
  vi.useRealTimers()
})
function card(
  questions: { title: string; options?: string[] }[] = choices,
  queued?: string,
  available = true
) {
  const messages = projectStructuredAgentSessionMessages(
    [
      {
        itemId: 'ask',
        revision: 1,
        sequence: 1,
        observedAt: 1,
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [
            {
              type: 'tool-call',
              name: 'request_user_input_async',
              callId: 'call',
              input: { questions }
            }
          ]
        }
      }
    ],
    [],
    []
  )
  return (
    <TooltipProvider>
      <div data-native-chat-root>
        <NativeChatStructuredAsyncQuestion
          paneKey="pane"
          sourceKey="source"
          sourceScope="scope"
          composerScope={available ? scope : undefined}
          session={{ messages, readPhase: 'ready' }}
          send={send}
          working
          queuedCards={queued ? [{ messageId: 'q', text: queued, hold: 'turn' }] : []}
        />
        <textarea aria-label="Editor" />
      </div>
    </TooltipProvider>
  )
}
function mount() {
  const view = render(card())
  unregister = registerNativeChatComposerDestination(
    screen.getByLabelText('Editor'),
    {
      current: {
        insertAgentReferences: () => false,
        focus,
        insertTypedText: () => false,
        acceptsText: () => true,
        appendText: () => {},
        handlePasteEvent: () => {},
        pasteFromClipboard: () => {},
        contains: () => false
      }
    },
    true,
    scope
  )
  return view
}
const advance = () =>
  act(() => {
    vi.advanceTimersByTime(250)
  })
it('uses the existing composer and keeps the exact question and choice, even with disclosure and code buttons', () => {
  mount()
  expect(screen.getAllByRole('textbox')).toHaveLength(1)
  expect(screen.getByText('No release.')).toBeTruthy()
  expect(screen.queryByText('Inspect before pushing.')).toBeNull()
  click('View details')
  expect(screen.getByText('Inspect before pushing.')).toBeTruthy()
  const details = screen.getByRole('region')
  expect(fireEvent.keyDown(details, { key: 'ArrowDown' })).toBe(true)
  fireEvent.keyDown(details, { key: '1' })
  fireEvent.keyDown(screen.getByLabelText('Editor'), { key: '2' })
  fireEvent.keyDown(document.body, { key: '1' })
  advance()
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByText('Skip'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(select()[0])
  fireEvent.keyDown(select()[0], { key: '2' })
  advance()
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(
    `> ${title.replaceAll(/\n+/g, ' ')}\n\nApply both`,
    [],
    expect.anything()
  )
})
it('cancels delayed picks on review, Escape and Skip', () => {
  mount()
  fireEvent.click(select()[0])
  click('View details')
  advance()
  fireEvent.click(select()[1])
  fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
  advance()
  expect(screen.queryByRole('region')).toBeNull()
  expect(document.activeElement).toBe(screen.getByText('View details'))
  fireEvent.click(select()[1])
  click('Skip')
  advance()
  expect(send).not.toHaveBeenCalled()
  expect(select()).toHaveLength(0)
})
it('only binds a draft on request, prevents duplicate choices, and matches a queued answer by its original quote', () => {
  const draft = 'Already typed'
  updateNativeChatComposerDraft(scope, { text: draft }, 'immediate')
  const view = mount()
  expect(readNativeChatReplyTarget(scope)).toBeNull()
  click('View details')
  click('Use draft as answer')
  expect(focus).toHaveBeenCalledOnce()
  expect(readNativeChatComposerDraft(scope).text).toBe(draft)
  expect(select()[0].disabled).toBe(true)
  fireEvent.keyDown(screen.getByText('Skip'), { key: '1' })
  advance()
  expect(send).not.toHaveBeenCalled()
  const text = withNativeChatReplyContext(draft, readNativeChatReplyTarget(scope), 'Codex')
  expect(text).toBe(`> ${title.replaceAll(/\n+/g, ' ')}\n\n${draft}`)
  view.rerender(card(choices, text))
  expect(select()).toHaveLength(0)
  expect(readNativeChatReplyTarget(scope)).toBeNull()
  view.rerender(card())
  expect(select()[0].disabled).toBe(false)
})
it('retains drafts when custom reply is cancelled and never overwrites another reply', () => {
  const view = mount()
  click('Custom answer')
  act(() => updateNativeChatComposerDraft(scope, { text: 'draft' }, 'immediate'))
  click('Cancel reply')
  expect(readNativeChatReplyTarget(scope)).toBeNull()
  expect(readNativeChatComposerDraft(scope).text).toBe('draft')
  click('Use draft as answer')
  const other = { author: 'user' as const, id: 'different', messageId: 'x', excerpt: 'Keep' }
  act(() => setNativeChatReplyTarget(scope, other))
  expect(screen.getByText('Use draft as answer').closest('button')?.disabled).toBe(true)
  view.unmount()
  expect(readNativeChatReplyTarget(scope)?.id).toBe('different')
  expect(send).not.toHaveBeenCalled()
})
it('shows all unstructured words, and keeps typed-only, multi-step and unavailable-composer forms intact', () => {
  const raw = `${'Long unstructured consent '.repeat(50)}include signature and release?`
  const view = render(card([{ title: raw, options: ['Yes', 'No'] }]))
  expect(document.body.textContent).toContain('include signature and release?')
  expect(screen.queryByText('View details')).toBeNull()
  view.rerender(card([{ title: 'Name' }]))
  expect(document.querySelector('[data-native-chat-answer-field]')).not.toBeNull()
  view.rerender(card([...choices, { title: 'Name' }]))
  expect(document.querySelector('[data-native-chat-answer-field]')).not.toBeNull()
  view.rerender(card(choices, undefined, false))
  expect(document.querySelector('[data-native-chat-answer-field]')).not.toBeNull()
})
