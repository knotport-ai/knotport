// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChatVoiceAttachment } from '../../../../../shared/conversations/chat-attachments'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { PrivateModeChatPane } from './PrivateModeChatPane'
import type { PrivateModeClient } from './private-mode-rpc'
import type { PrivatePeerStatus } from './private-mode-types'

vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [] }))

// The real composer records voice with the microphone; this one hands the pane a finished voice note.
vi.mock('./PrivateModeComposer', () => ({
  PrivateModeComposer: (props: {
    draft: string
    onDraftChange: (value: string, caret: number) => void
    onSend: () => void
    onSendVoice?: (voice: ChatVoiceAttachment) => void
  }) => (
    <div>
      <textarea
        aria-label="Message"
        value={props.draft}
        onChange={(event) => props.onDraftChange(event.target.value, event.target.value.length)}
      />
      <button type="button" onClick={props.onSend}>
        Send text
      </button>
      <button
        type="button"
        onClick={() =>
          props.onSendVoice?.({
            id: 'voice-1',
            kind: 'voice',
            mimeType: 'audio/webm',
            dataUrl: 'data:audio/webm;base64,AAAA',
            durationMs: 1200,
            waveform: [0.2, 0.6, 0.4]
          })
        }
      >
        Send voice
      </button>
    </div>
  )
}))

const PEER = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated' as const, seed: 'seed-riya' }
}
const PEER_ENDPOINT = 'person:acct_riya:macbook-pro'
const STATUS: PrivatePeerStatus = {
  localEndpointId: 'person:acct_me:primary',
  peerEndpointId: PEER_ENDPOINT,
  activeTransport: 'stateless_relay',
  trustState: 'TOFU_PINNED',
  pendingOutboxCount: 0
}
const TEXT_FAILED = 'Couldn’t send message'
const VOICE_FAILED = 'The relay dropped the voice note.'

function makeClient(): PrivateModeClient {
  return {
    getStatus: vi.fn<PrivateModeClient['getStatus']>(async () => STATUS),
    listPrivateMessages: vi.fn<PrivateModeClient['listPrivateMessages']>(async () => []),
    listPrivateBots: vi.fn<NonNullable<PrivateModeClient['listPrivateBots']>>(async () => []),
    sendPrivateMessage: vi.fn<PrivateModeClient['sendPrivateMessage']>(async ({ body }) => ({
      message: {
        messageId: 'msg-voice',
        peerEndpointId: PEER_ENDPOINT,
        direction: 'outgoing',
        senderEndpointId: 'person:acct_me:primary',
        recipientEndpointId: PEER_ENDPOINT,
        body,
        replyToMessageId: null,
        senderKind: 'person',
        envelopeId: 'env-1',
        deliveryState: 'sent',
        transport: 'stateless_relay',
        createdAt: '2026-12-08T15:00:00.000Z'
      },
      activeTransport: 'stateless_relay',
      delivered: true
    })),
    sendPrivateFile: vi.fn<PrivateModeClient['sendPrivateFile']>(),
    getSafetyFingerprint: vi.fn<PrivateModeClient['getSafetyFingerprint']>(),
    verifyPeerKey: vi.fn<PrivateModeClient['verifyPeerKey']>()
  }
}

function pane(client: PrivateModeClient, status: PrivatePeerStatus = STATUS): React.JSX.Element {
  return (
    <TooltipProvider>
      <PrivateModeChatPane
        person={PEER}
        peerEndpointId={PEER_ENDPOINT}
        status={status}
        client={client}
        initialMessages={[]}
        safetyDialogOpen={false}
        onSafetyDialogOpenChange={vi.fn()}
      />
    </TooltipProvider>
  )
}

function renderPane(client: PrivateModeClient) {
  return render(pane(client))
}

function sendText(text: string): void {
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send text' }))
}

/** Every announced failure on screen: the refused text row's status and the plain banner's alert. */
function failuresSaid(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="alert"], [role="status"]')]
    .map((el) => el.textContent ?? '')
    .filter((text) => text.includes(TEXT_FAILED) || text.includes(VOICE_FAILED))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PrivateModeChatPane send failures', () => {
  it('shuts a refused text send when a voice message then goes through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = makeClient()
    vi.mocked(client.sendPrivateMessage).mockRejectedValueOnce(new Error('relay closed'))
    const { container } = renderPane(client)

    sendText('Bring the spare bulbs too.')
    const slot = (await screen.findByText(TEXT_FAILED)).closest('[data-slot="collapse"]')
    expect(slot?.getAttribute('data-state')).toBe('open')

    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    await waitFor(() =>
      expect(container.querySelector('[data-private-message="msg-voice"]')).not.toBeNull()
    )
    expect(slot?.getAttribute('data-state')).toBe('closed')
    expect(failuresSaid(container)).toEqual([])
  })

  it('shows only the voice error when a voice send is refused after a refused text send', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = makeClient()
    vi.mocked(client.sendPrivateMessage)
      .mockRejectedValueOnce(new Error('relay closed'))
      .mockRejectedValueOnce(new Error(VOICE_FAILED))
    const { container } = renderPane(client)

    sendText('Bring the spare bulbs too.')
    await screen.findByText(TEXT_FAILED)

    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    await screen.findByText(VOICE_FAILED)
    expect(screen.queryByText(TEXT_FAILED)).toBeNull()
    expect(failuresSaid(container)).toEqual([VOICE_FAILED])
  })

  it('shows only the newest failure as refused voice and text sends alternate', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = makeClient()
    vi.mocked(client.sendPrivateMessage)
      .mockRejectedValueOnce(new Error(VOICE_FAILED))
      .mockRejectedValueOnce(new Error('relay closed'))
      .mockRejectedValueOnce(new Error(VOICE_FAILED))
    const { container } = renderPane(client)

    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    await screen.findByText(VOICE_FAILED)
    expect(failuresSaid(container)).toEqual([VOICE_FAILED])

    sendText('Bring the spare bulbs too.')
    await screen.findByText(TEXT_FAILED)
    expect(screen.queryByText(VOICE_FAILED)).toBeNull()
    expect(failuresSaid(container)).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    await screen.findByText(VOICE_FAILED)
    expect(screen.queryByText(TEXT_FAILED)).toBeNull()
    expect(failuresSaid(container)).toEqual([VOICE_FAILED])
  })

  it('keeps the key-change alert apart from a send failure: both show, and only a send shuts the failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = makeClient()
    vi.mocked(client.sendPrivateMessage).mockRejectedValueOnce(new Error('relay closed'))
    const { container, rerender } = renderPane(client)
    const slotOf = (element: Element | null) => element?.closest('[data-slot="collapse"]')
    const keyAlert = () => container.querySelector('[data-private-key-changed-banner]')

    sendText('Bring the spare bulbs too.')
    const failureSlot = slotOf(await screen.findByText(TEXT_FAILED))
    expect(failureSlot?.getAttribute('data-state')).toBe('open')

    // The safety key changes while the failure shows: each keeps a slot of its own, both open.
    rerender(pane(client, { ...STATUS, trustState: 'KEY_CHANGED' }))
    await waitFor(() => expect(slotOf(keyAlert())?.getAttribute('data-state')).toBe('open'))
    const keySlot = slotOf(keyAlert())
    expect(keySlot).not.toBe(failureSlot)
    expect(failureSlot?.getAttribute('data-state')).toBe('open')
    expect(failuresSaid(container)).toEqual([expect.stringContaining(TEXT_FAILED)])

    // While the key is changed, a send goes nowhere and clears neither.
    sendText('Is the new key yours?')
    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    expect(client.sendPrivateMessage).toHaveBeenCalledTimes(1)
    expect(keySlot?.getAttribute('data-state')).toBe('open')
    expect(failuresSaid(container)).toEqual([expect.stringContaining(TEXT_FAILED)])

    // Trusting the key again shuts its alert and leaves the failure until the next send.
    rerender(pane(client, STATUS))
    await waitFor(() => expect(keySlot?.getAttribute('data-state')).toBe('closed'))
    expect(failureSlot?.getAttribute('data-state')).toBe('open')
    expect(failuresSaid(container)).toEqual([expect.stringContaining(TEXT_FAILED)])

    fireEvent.click(screen.getByRole('button', { name: 'Send voice' }))
    await waitFor(() =>
      expect(container.querySelector('[data-private-message="msg-voice"]')).not.toBeNull()
    )
    expect(failureSlot?.getAttribute('data-state')).toBe('closed')
    expect(keySlot?.getAttribute('data-state')).toBe('closed')
    expect(failuresSaid(container)).toEqual([])
  })
})
