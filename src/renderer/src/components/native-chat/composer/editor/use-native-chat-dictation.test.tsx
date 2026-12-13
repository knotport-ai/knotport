// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import { ContactChatComposer } from '../../../people/ContactChatHeader'
import type { ContactView } from '../../../people/people-view-model'
import { PrivateModeComposer } from '../../../people/private-mode/PrivateModeComposer'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { useNativeChatDictation } from './use-native-chat-dictation'

const PERSON: ContactView = {
  id: AccountIdSchema.parse('acct_shu'),
  name: 'Sam York',
  handle: '@samyork',
  face: { kind: 'generated', seed: 'seed-shu' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
})

describe('useNativeChatDictation and composer mic zero-config readiness', () => {
  it('enables the mic button by default when settings.voice.enabled is false/unset and native speech is available', () => {
    ;(window as { api?: unknown }).api = {
      platform: { get: () => ({ platform: 'darwin' }) },
      voiceTranscribeAudio: vi.fn()
    }
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings,
        voice: { enabled: false, sttModel: '' }
      } as never
    })

    function DictationHookProbe() {
      const ref = useRef<NativeChatComposerInput>(null)
      const dictation = useNativeChatDictation(ref, false)
      return (
        <button type="button" disabled={dictation.dictationDisabled} data-testid="probe-mic">
          {dictation.usesZeroConfigRecorder ? 'zero-config' : 'legacy'}
        </button>
      )
    }

    render(<DictationHookProbe />)
    const probe = screen.getByTestId('probe-mic') as HTMLButtonElement
    expect(probe.disabled).toBe(false)
    expect(probe.textContent).toBe('zero-config')
  })

  it('keeps the mic button enabled in People 1:1 DM and Private Mode composers even when settings.voice.enabled is false', () => {
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings,
        voice: { enabled: false, sttModel: '' }
      } as never
    })

    function DmHarness() {
      const inputRef = useRef<NativeChatComposerInput>(null)
      return (
        <TooltipProvider>
          <ContactChatComposer
            inputRef={inputRef}
            initialValue=""
            accountId={AccountIdSchema.parse('acct_self')}
            person={PERSON}
            peerUnavailable={false}
            canSend={false}
            statusHint={null}
            hintId="h1"
            onClearReply={() => {}}
            onChange={() => {}}
            onKeyDownCapture={() => {}}
            onSubmit={() => {}}
            onSendVoice={() => {}}
            onMention={() => {}}
          />
        </TooltipProvider>
      )
    }

    const { unmount } = render(<DmHarness />)
    const dmMic = screen.getByRole('button', { name: 'Start dictation' }) as HTMLButtonElement
    expect(dmMic.disabled).toBe(false)
    unmount()

    render(
      <TooltipProvider>
        <PrivateModeComposer
          peerName="Sam York"
          draft=""
          canSend={false}
          keyChanged={false}
          activeTransport="stateless_relay"
          onDraftChange={() => {}}
          onSend={() => {}}
          onSendVoice={() => {}}
          onFileSelected={() => {}}
        />
      </TooltipProvider>
    )
    const privateMic = screen.getByRole('button', { name: 'Start dictation' }) as HTMLButtonElement
    expect(privateMic.disabled).toBe(false)
  })
})
