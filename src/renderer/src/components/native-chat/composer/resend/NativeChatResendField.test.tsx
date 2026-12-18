// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import {
  NativeChatResendActions,
  NativeChatResendSession,
  type ResendSession
} from './native-chat-resend-context'
import { useResendField } from './NativeChatResendField'

afterEach(cleanup)

function makeSession(): ResendSession {
  const target = { messageId: 'm2', original: 'Original text' }
  return {
    scope: 'pane',
    target,
    agent: 'codex',
    available: true,
    close: vi.fn(),
    transport: {
      capturePresentation: () => () => true,
      send: vi.fn(() => true),
      dispatchCommand: vi.fn(),
      onError: vi.fn(),
      optionsSurface: {
        getSnapshot: () => [],
        setOption: vi.fn(),
        invokeAction: vi.fn(),
        subscribe: () => () => {}
      },
      optionSnapshot: [],
      runtime: 'local',
      sessionId: 'session',
      runtimeEnvironmentId: null,
      sendFollowUp: { action: 'queue', offersChoice: true }
    }
  }
}
function makeActions(target: ResendSession['target']) {
  return {
    start: vi.fn(),
    targets: new Map([
      ['m1', { messageId: 'm1', original: 'First' }],
      ['m2', target]
    ])
  }
}
function setup() {
  const session = makeSession()
  const actions = makeActions(session.target)
  function Field() {
    const ref = useRef<HTMLTextAreaElement>(null)
    const edit = useResendField(true, ref, true)
    return (
      <>
        <textarea aria-label="Draft" ref={ref} defaultValue="Unsent" onKeyDown={edit.shortcut} />
        {edit.editor}
        {edit.primary}
      </>
    )
  }
  const view = (editing: boolean) => (
    <NativeChatResendActions.Provider value={actions}>
      <NativeChatResendSession.Provider value={editing ? session : null}>
        <Field />
      </NativeChatResendSession.Provider>
    </NativeChatResendActions.Provider>
  )
  const rendered = render(view(false))
  const draft = screen.getByLabelText<HTMLTextAreaElement>('Draft')
  draft.setSelectionRange(1, 3)
  const open = () => {
    rendered.rerender(view(true))
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Edit and resend' })
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Edit and resend' })
    return { input, submit }
  }
  return { session, actions, draft, open, restore: () => rendered.rerender(view(false)) }
}

it('reserves only Alt+Up on a collapsed caret and picks the last eligible prompt', () => {
  const { actions, draft } = setup()
  fireEvent.keyDown(draft, { key: 'ArrowUp', altKey: true })
  draft.setSelectionRange(2, 2)
  fireEvent.keyDown(draft, { key: 'ArrowUp' })
  fireEvent.keyDown(draft, { key: 'ArrowDown' })
  fireEvent.keyDown(draft, { key: 'ArrowUp', altKey: true, shiftKey: true })
  fireEvent.keyDown(draft, { key: 'ArrowUp', altKey: true, isComposing: true })
  expect(actions.start).not.toHaveBeenCalled()
  fireEvent.keyDown(draft, { key: 'ArrowUp', altKey: true })
  expect(actions.start).toHaveBeenCalledWith(actions.targets.get('m2'))
})

it('restores the draft and selection on Escape without sending during composition', () => {
  const { session, draft, open, restore } = setup()
  const { input, submit } = open()
  expect(input.value).toBe('Original text')
  expect(submit.disabled).toBe(true)
  fireEvent.change(input, { target: { value: '  ' } })
  expect(submit.disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'Revised' } })
  expect(submit.disabled).toBe(false)
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  fireEvent.compositionStart(input)
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(session.close).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(session.close).toHaveBeenCalledOnce()
  expect(session.transport.send).not.toHaveBeenCalled()
  restore()
  expect(draft.value).toBe('Unsent')
  expect([draft.selectionStart, draft.selectionEnd]).toEqual([1, 3])
})

it('keeps failed edits, sends no stashed content and closes only on a recorded fresh send', async () => {
  const { session, draft, open } = setup()
  const send = vi.mocked(session.transport.send)
  const { input, submit } = open()
  expect(screen.getByText(/Queues as a new message/)).toBeTruthy()
  fireEvent.change(input, { target: { value: 'Updated' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(submit)
  expect(send).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith(
    'Updated',
    [],
    expect.objectContaining({ callerKeepsText: true })
  )
  expect(session.close).not.toHaveBeenCalled()
  await act(async () => send.mock.calls[0]?.[2]?.onSettled?.('returned'))
  expect(input.value).toBe('Updated')
  expect(submit.disabled).toBe(false)
  fireEvent.click(submit)
  await act(async () => send.mock.calls[1]?.[2]?.onSettled?.('recorded'))
  expect(session.close).toHaveBeenCalledOnce()
  expect(session.transport.dispatchCommand).not.toHaveBeenCalled()
  expect(draft.value).toBe('Unsent')
})
