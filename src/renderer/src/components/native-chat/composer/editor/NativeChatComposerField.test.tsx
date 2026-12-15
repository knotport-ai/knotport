// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatComposerField } from './NativeChatComposerField'

afterEach(cleanup)

it('places sign-in inside the composer after starter suggestions and before the editor', () => {
  const signIn = vi.fn()
  const dismiss = vi.fn()
  const noop = () => {}
  const { container } = render(
    <TooltipProvider>
      <NativeChatComposerField
        showStarterPrompts
        draftScopeKey="test:starter-prompts"
        textareaRef={{ current: null }}
        draft=""
        disabled={false}
        hasPty
        canSend
        autocomplete={{ mode: 'none' }}
        mentionFiles={{ files: [], loading: false, failed: false }}
        activeSuggestion={0}
        notices={[
          {
            kind: 'attachment',
            key: 'attachment',
            text: 'Attachment unavailable',
            onDismiss: dismiss
          },
          {
            key: 'auth',
            kind: 'error',
            text: "Codex isn't signed in.",
            signIn: {
              signedIn: false,
              button: {
                label: 'Sign in',
                description: 'Sign in to Codex',
                busy: false,
                onClick: signIn
              }
            }
          }
        ]}
        imageAttachments={[]}
        sendButtonDisabled
        isWorking={false}
        attachDisabled={false}
        dictationDisabled={false}
        isDictating={false}
        isDictationHoldMode={false}
        imeEnterGesture={{
          isComposing: () => false,
          ownsKeyDown: () => false,
          reset: noop,
          setComposing: noop
        }}
        onDraftChange={noop}
        onTextareaSelect={noop}
        onKeyDown={noop}
        onImeSettled={noop}
        onPaste={noop}
        pickerListboxId="test-picker"
        onChoosePickerItem={noop}
        onRetrySkills={noop}
        onChooseMentionFile={noop}
        onRemoveImageAttachment={noop}
        onAttach={noop}
        onDictationToggle={noop}
        onDictationHoldStart={noop}
        onDictationHoldEnd={noop}
        onSend={noop}
        sessionOptionsSurface={null}
        sessionOptionsSnapshot={[]}
      />
    </TooltipProvider>
  )
  const suggestions = container.querySelector('[data-native-chat-starter-prompts]')
  const notice = screen.getByText("Codex isn't signed in.")
  const editor = screen.getByRole('textbox')
  expect(suggestions?.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(notice.compareDocumentPosition(editor)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const card = editor.closest('[data-native-chat-dock-pinned]')
  expect(card?.contains(notice)).toBe(true)
  expect(card?.contains(screen.getByText('Attachment unavailable'))).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(dismiss).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(signIn).toHaveBeenCalledOnce()
})
