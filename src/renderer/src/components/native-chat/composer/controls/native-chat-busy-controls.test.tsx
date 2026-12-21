// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatComposerActions } from './NativeChatComposerActions'
import { dispatchNativeChatStructuredComposerText } from '../submit/native-chat-structured-composer-dispatch'

afterEach(cleanup)

it('keeps Stop and Send independent with a draft during work, even when sending is held', () => {
  const onSend = vi.fn()
  const onStop = vi.fn()
  const actions = (hasDraft: boolean, sendDisabled = false) => (
    <NativeChatComposerActions
      agent="codex"
      attachDisabled={false}
      dictationDisabled={false}
      sendDisabled={sendDisabled}
      isWorking
      hasDraft={hasDraft}
      isDictating={false}
      isDictationHoldMode={false}
      onAttach={vi.fn()}
      onDictationToggle={vi.fn()}
      onDictationHoldStart={vi.fn()}
      onDictationHoldEnd={vi.fn()}
      onSend={onSend}
      onStop={onStop}
      sessionOptionsSurface={null}
      sessionOptionsSnapshot={[]}
    />
  )
  const v = render(actions(true), { wrapper: TooltipProvider })
  fireEvent.click(v.getByRole('button', { name: 'Send' }), { detail: 2 })
  expect(onSend).toHaveBeenCalledOnce()
  expect(onStop).not.toHaveBeenCalled()
  v.rerender(actions(true, true))
  fireEvent.click(v.getByRole('button', { name: 'Stop the agent' }))
  expect(onStop).toHaveBeenCalledOnce()
  v.rerender(actions(false))
  fireEvent.click(v.getByRole('button', { name: 'Stop the agent' }), { detail: 2 })
  expect(onStop).toHaveBeenCalledOnce()
})

it('keeps the draft with a visible notice on local refusal and admits the next send', async () => {
  const send = vi
    .fn()
    .mockReturnValueOnce(false)
    .mockReturnValueOnce('queued')
    .mockReturnValueOnce(true)
  const follow = vi.fn()
  const submit = () =>
    dispatchNativeChatStructuredComposerText(
      {
        send,
        dispatchCommand: async () => ({ handled: false, accepted: false, error: null })
      },
      'New message',
      [],
      [],
      {},
      undefined,
      follow
    )
  expect(await submit()).toMatchObject({ accepted: false, error: expect.any(String) })
  expect(follow).not.toHaveBeenCalled()
  expect(await submit()).toMatchObject({ accepted: true, error: null, revealsTranscript: false })
  expect(follow).toHaveBeenCalledOnce()
  expect(await submit()).toMatchObject({ accepted: true, error: null, revealsTranscript: true })
  expect(follow).toHaveBeenCalledTimes(2)
})
