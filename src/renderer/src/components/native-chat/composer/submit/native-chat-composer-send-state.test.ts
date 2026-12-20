import { expect, it } from 'vitest'
import {
  nativeChatComposerAvailability,
  nativeChatComposerSendState
} from './native-chat-composer-send-state'

it('accepts a local draft but blocks terminal writes while a selector owns the input', () => {
  const pane = { targetPtyId: 'terminal', draftOnly: true }
  const available = nativeChatComposerAvailability(pane)
  expect(available).toMatchObject({ disabled: false, inputOwnedByCard: true, attachDisabled: true })
  expect(
    nativeChatComposerSendState({
      agent: 'claude',
      draft: 'Check the schedule.',
      messageDelivery: true,
      imageAttachments: [],
      pastedTextSaving: false,
      disabled: available.disabled,
      structuredTransport: undefined,
      editSession: undefined,
      isWorking: true,
      canStop: false,
      draftOnly: true
    })
  ).toMatchObject({ sendHeld: true, sendButtonDisabled: true, hasDraft: true })
  expect(nativeChatComposerAvailability({ ...pane, canSend: false }).disabled).toBe(true)
  expect(
    nativeChatComposerAvailability({ ...pane, draftOnly: false, inputOwnedByCard: true }).disabled
  ).toBe(true)
  expect(nativeChatComposerAvailability({ targetPtyId: 'terminal' })).toMatchObject({
    inputOwnedByCard: false,
    disabled: false,
    attachDisabled: false
  })
})
