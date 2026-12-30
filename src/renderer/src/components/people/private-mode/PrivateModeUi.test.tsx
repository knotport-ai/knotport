// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotSchema, type Bot } from '../../../../../shared/bot-types'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { WORKING_RUN_EXIT_DURATION_MS } from '../ChatBotWorkingRunList'
import { PrivateModeChatPane } from './PrivateModeChatPane'
import { PrivateModeHeaderControl } from './PrivateModeHeaderControl'
import { PrivateSafetyNumberDialog } from './PrivateSafetyNumberDialog'
import type { PrivateModeClient } from './private-mode-rpc'
import {
  MAX_RELAY_FILE_BYTES,
  type PrivateModePushEvent,
  type PrivatePeerStatus,
  type PrivateSafetyFingerprint
} from './private-mode-types'

const mockOwnBots: { value: Bot[] } = { value: [] }

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mockOwnBots.value
}))

const PEER = {
  id: AccountIdSchema.parse('acct_riya'),
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated' as const, seed: 'seed-riya' }
}

const PEER_ENDPOINT = 'person:acct_riya:macbook-pro'

const SAMPLE_FINGERPRINT: PrivateSafetyFingerprint = {
  localEndpointId: 'person:acct_me:primary',
  peerEndpointId: PEER_ENDPOINT,
  safetyNumber: '12345 67890 11223 44556 77889 90011 22334 55667 88990 10203 40506 70809',
  hexFingerprint: 'a1b2 c3d4 e5f6 0718 293a 4b5c 6d7e 8f90',
  peerFingerprint: 'peer-fp-123',
  trustState: 'TOFU_PINNED',
  verifiedAt: null
}

function makeLocalBot(id: string, name: string): Bot {
  return BotSchema.parse({
    id,
    hostId: LOCAL_EXECUTION_HOST_ID,
    name,
    avatar: null,
    agent: 'claude',
    folder: id.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
    folderWorkspaceId: 'fw-1',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: 1_765_216_800_000,
    updatedAt: 1_765_216_800_000
  })
}

function makeMockClient(overrides?: Partial<PrivateModeClient>): PrivateModeClient {
  return {
    getStatus: vi.fn<PrivateModeClient['getStatus']>(async () => ({
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'stateless_relay',
      trustState: 'TOFU_PINNED',
      pendingOutboxCount: 0
    })),
    listPrivateMessages: vi.fn<PrivateModeClient['listPrivateMessages']>(async () => []),
    listPrivateBots: vi.fn<NonNullable<PrivateModeClient['listPrivateBots']>>(async () => []),
    setPrivateBotPermission: vi.fn<NonNullable<PrivateModeClient['setPrivateBotPermission']>>(
      async (params) => ({
        bot: {
          peerEndpointId: params.peerEndpointId,
          botId: params.botId,
          ownerEndpointId: 'person:acct_me:primary',
          botName: params.botName,
          mentionableBy: params.mentionableBy,
          avatar: params.avatar ?? null,
          updatedAt: '2026-12-08T15:00:00.000Z'
        },
        delivered: true,
        activeTransport: 'stateless_relay'
      })
    ),
    sendPrivateMessage: vi.fn<PrivateModeClient['sendPrivateMessage']>(
      async ({ body, mentions }) => ({
        message: {
          messageId: 'msg-1',
          peerEndpointId: PEER_ENDPOINT,
          direction: 'outgoing',
          senderEndpointId: 'person:acct_me:primary',
          recipientEndpointId: PEER_ENDPOINT,
          body,
          replyToMessageId: null,
          senderKind: 'person',
          ...(mentions ? { mentions } : {}),
          envelopeId: 'env-1',
          deliveryState: 'queued_offline',
          transport: 'offline_queued',
          createdAt: '2026-12-08T15:00:00.000Z'
        },
        activeTransport: 'offline_queued',
        delivered: false
      })
    ),
    sendPrivateFile: vi.fn<PrivateModeClient['sendPrivateFile']>(async () => ({
      transferId: 'file-1',
      totalChunks: 1,
      fileSha256: 'a'.repeat(64),
      activeTransport: 'stateless_relay',
      delivered: true
    })),
    getSafetyFingerprint: vi.fn<PrivateModeClient['getSafetyFingerprint']>(
      async () => SAMPLE_FINGERPRINT
    ),
    verifyPeerKey: vi.fn<PrivateModeClient['verifyPeerKey']>(async () => ({
      peer: { trustState: 'VERIFIED', verifiedAt: '2026-12-08T15:05:00.000Z' }
    })),
    ...overrides
  }
}

afterEach(() => {
  cleanup()
  mockOwnBots.value = []
  vi.restoreAllMocks()
})

describe('PrivateModeHeaderControl', () => {
  it('collapses transport metadata onto a single compact control and triggers safety key verification', () => {
    const onToggle = vi.fn()
    const onOpenSafety = vi.fn()

    const { rerender, container } = render(
      <TooltipProvider>
        <PrivateModeHeaderControl
          enabled={false}
          activeTransport="direct_lan"
          trustState="TOFU_PINNED"
          boundDeviceLabel="macbook-pro"
          onToggle={onToggle}
          onOpenSafetyVerification={onOpenSafety}
        />
      </TooltipProvider>
    )

    const toggle = screen.getByRole('switch', { name: 'Private mode' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(container.querySelector('[data-private-transport-badge]')).toBeNull()

    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledWith(true)

    const states: { transport: PrivatePeerStatus['activeTransport']; expectedText: string }[] = [
      { transport: 'direct_lan', expectedText: 'Private mode · Connected' },
      { transport: 'direct_wan', expectedText: 'Private mode · Connected' },
      { transport: 'stateless_relay', expectedText: 'Private mode · Connected' },
      { transport: 'offline_queued', expectedText: 'Private mode · Offline' }
    ]

    for (const { transport, expectedText } of states) {
      rerender(
        <TooltipProvider>
          <PrivateModeHeaderControl
            enabled
            activeTransport={transport}
            trustState="TOFU_PINNED"
            boundDeviceLabel="macbook-pro"
            onToggle={onToggle}
            onOpenSafetyVerification={onOpenSafety}
          />
        </TooltipProvider>
      )
      expect(screen.getByText(expectedText)).toBeTruthy()
      const badgeEl = container.querySelector('[data-private-transport-badge]')
      expect(badgeEl?.getAttribute('data-private-transport-badge')).toBe(transport)
    }

    fireEvent.click(screen.getByRole('button', { name: 'Verify safety key' }))
    expect(onOpenSafety).toHaveBeenCalledTimes(1)
  })
})

describe('PrivateModeChatPane', () => {
  it('renders NO separate green banner row, shows offline queued status, and rejects > 100 MiB files over relay', async () => {
    const client = makeMockClient()
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'stateless_relay',
      trustState: 'TOFU_PINNED',
      pendingOutboxCount: 0
    }

    const { container } = render(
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

    expect(container.querySelector('[data-private-mode-banner]')).toBeNull()
    expect(
      screen.queryByText('Private mode · Zero server storage · Device-bound end-to-end encryption')
    ).toBeNull()

    const textarea = screen.getByPlaceholderText('Send a private message to Riya Patel')
    fireEvent.change(textarea, { target: { value: 'Secret update for offline peer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send private message' }))

    await waitFor(() => {
      expect(
        screen.getByText('Queued locally · delivers when peer is online (zero server storage)')
      ).toBeTruthy()
    })
    expect(screen.getByText('Secret update for offline peer')).toBeTruthy()

    const fileInput = container.querySelector('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const oversizedFile = new File(['x'], 'archive-dump.tar.zst', { type: 'application/zstd' })
    Object.defineProperty(oversizedFile, 'size', { value: MAX_RELAY_FILE_BYTES + 1024 })
    fireEvent.change(fileInput!, { target: { files: [oversizedFile] } })

    await waitFor(() => {
      expect(
        screen.getByText(
          'Files over 100 MiB require a direct peer-to-peer connection. Stateless relay is capped at 100 MiB.'
        )
      ).toBeTruthy()
    })
    expect(client.sendPrivateFile).not.toHaveBeenCalled()
  })

  it('supports @Bot picker, permission prompt, encrypted @Bot send, working status, and Bot Markdown reply inside Private Mode', async () => {
    mockOwnBots.value = [makeLocalBot('bot_atlas', 'Atlas')]
    let emitEvent: ((event: PrivateModePushEvent) => void) | null = null
    const client = makeMockClient({
      onEvent: (listener) => {
        emitEvent = listener
        return () => {
          emitEvent = null
        }
      },
      sendPrivateMessage: vi.fn<PrivateModeClient['sendPrivateMessage']>(
        async ({ body, mentions }) => ({
          message: {
            messageId: 'msg-bot-prompt',
            peerEndpointId: PEER_ENDPOINT,
            direction: 'outgoing',
            senderEndpointId: 'person:acct_me:primary',
            recipientEndpointId: PEER_ENDPOINT,
            body,
            replyToMessageId: null,
            senderKind: 'person',
            mentions,
            envelopeId: 'env-bot-prompt',
            deliveryState: 'sent',
            transport: 'stateless_relay',
            createdAt: '2026-12-08T15:01:00.000Z'
          },
          activeTransport: 'stateless_relay',
          delivered: true
        })
      )
    })
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'stateless_relay',
      trustState: 'VERIFIED',
      pendingOutboxCount: 0
    }

    render(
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

    // Open @ mention picker via the composer @ button
    fireEvent.click(screen.getByRole('button', { name: 'Mention' }))
    expect(screen.getByTestId('direct-chat-bot-mention-picker')).toBeTruthy()
    expect(screen.getByText('@Atlas')).toBeTruthy()

    // Select Atlas -> triggers first-bring permission prompt
    fireEvent.click(screen.getByText('@Atlas'))
    expect(screen.getByTestId('direct-chat-bot-permission-prompt')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Allow Riya Patel to mention it' }))

    await waitFor(() => {
      expect(client.setPrivateBotPermission).toHaveBeenCalledWith(
        expect.objectContaining({
          peerEndpointId: PEER_ENDPOINT,
          botId: 'bot_atlas',
          botName: 'Atlas',
          mentionableBy: 'members'
        })
      )
    })

    // Send prompt mentioning @Atlas
    const textarea = screen.getByPlaceholderText('Send a private message to Riya Patel')
    fireEvent.change(textarea, {
      target: { value: '@Atlas summarize our rotation plan', selectionStart: 34 }
    })
    expect(screen.queryByTestId('direct-chat-bot-mention-picker')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send private message' }))

    await waitFor(() => {
      expect(client.sendPrivateMessage).toHaveBeenCalledWith({
        peerEndpointId: PEER_ENDPOINT,
        body: '@Atlas summarize our rotation plan',
        mentions: [{ kind: 'bot', botId: 'bot_atlas', label: 'Atlas' }]
      })
    })

    // Stream live Bot working status over encrypted P2P
    act(() => {
      emitEvent?.({
        kind: 'bot_run_status',
        peerEndpointId: PEER_ENDPOINT,
        run: {
          runId: 'run-1',
          botId: 'bot_atlas',
          botName: 'Atlas',
          ownerEndpointId: 'person:acct_me:primary',
          avatar: { source: 'generated', seed: 'bot_atlas' },
          state: 'working',
          stepLabel: 'Reading conversation',
          startedAt: Date.now(),
          updatedAt: '2026-12-08T15:01:02.000Z'
        }
      })
    })
    expect(screen.getByText('Reading conversation')).toBeTruthy()

    // Deliver Bot Markdown reply and complete status
    act(() => {
      emitEvent?.({
        kind: 'message_received',
        peerEndpointId: PEER_ENDPOINT,
        activeTransport: 'stateless_relay',
        message: {
          messageId: 'msg-bot-reply',
          peerEndpointId: PEER_ENDPOINT,
          direction: 'outgoing',
          senderEndpointId: 'person:acct_me:primary',
          recipientEndpointId: PEER_ENDPOINT,
          body: 'Here is the **encrypted** summary.',
          replyToMessageId: 'msg-bot-prompt',
          senderKind: 'bot',
          botMeta: {
            botId: 'bot_atlas',
            botName: 'Atlas',
            ownerEndpointId: 'person:acct_me:primary',
            avatar: { source: 'generated', seed: 'bot_atlas' },
            runId: 'run-1'
          },
          envelopeId: 'env-bot-reply',
          deliveryState: 'sent',
          transport: 'stateless_relay',
          createdAt: '2026-12-08T15:01:05.000Z'
        }
      })
      emitEvent?.({
        kind: 'bot_run_status',
        peerEndpointId: PEER_ENDPOINT,
        run: {
          runId: 'run-1',
          botId: 'bot_atlas',
          botName: 'Atlas',
          ownerEndpointId: 'person:acct_me:primary',
          state: 'completed',
          stepLabel: null,
          startedAt: Date.now(),
          updatedAt: '2026-12-08T15:01:05.000Z'
        }
      })
    })

    expect(screen.getByText('Atlas')).toBeTruthy()
    expect(screen.getByText('Owner · You')).toBeTruthy()
    expect(screen.getByText('encrypted')).toBeTruthy()
    expect(screen.queryByText('Reading conversation')).toBeNull()
  })

  it('blocks sending behind PrivateKeyChangedBanner when peer trustState is KEY_CHANGED', () => {
    const onOpenSafety = vi.fn()
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'direct_wan',
      trustState: 'KEY_CHANGED',
      pendingOutboxCount: 0
    }

    render(
      <TooltipProvider>
        <PrivateModeChatPane
          person={PEER}
          peerEndpointId={PEER_ENDPOINT}
          status={status}
          client={makeMockClient()}
          initialMessages={[]}
          safetyDialogOpen={false}
          onSafetyDialogOpenChange={onOpenSafety}
        />
      </TooltipProvider>
    )

    expect(screen.getByText('Safety key changed for Riya Patel')).toBeTruthy()
    const textarea = screen.getByPlaceholderText(
      'Verify the changed safety key before sending private messages.'
    )
    expect(textarea.hasAttribute('disabled')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Review and verify new key' }))
    expect(onOpenSafety).toHaveBeenCalledWith(true)
  })

  it('opens a refused send in the notice slot and shuts it when the next send goes through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = makeMockClient()
    vi.mocked(client.sendPrivateMessage).mockRejectedValueOnce(
      new Error('The relay closed the connection.')
    )
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'stateless_relay',
      trustState: 'TOFU_PINNED',
      pendingOutboxCount: 0
    }
    render(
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
    const textarea = screen.getByPlaceholderText('Send a private message to Riya Patel')
    fireEvent.change(textarea, { target: { value: 'Bring the spare bulbs too.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send private message' }))

    const title = await screen.findByText('Couldn’t send message')
    const slot = title.closest('[data-slot="collapse"]')
    expect(slot?.getAttribute('data-state')).toBe('open')
    // The slot's slide is the only motion: the row inside it does not animate in as well.
    expect(title.closest('[data-empty-state]')?.classList.contains('empty-state-enter')).toBe(false)

    // The draft stays after a refusal, so sending again needs no retyping.
    fireEvent.click(screen.getByRole('button', { name: 'Send private message' }))
    await waitFor(() => expect(slot?.getAttribute('data-state')).toBe('closed'))
    expect(client.sendPrivateMessage).toHaveBeenCalledTimes(2)
  })

  it('keeps tight consecutive bubble spacing without dead vertical footer height and renders forwarded Markdown cards', () => {
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_me:primary',
      peerEndpointId: PEER_ENDPOINT,
      activeTransport: 'direct_lan',
      trustState: 'VERIFIED',
      pendingOutboxCount: 0
    }

    const { container } = render(
      <TooltipProvider>
        <PrivateModeChatPane
          person={PEER}
          peerEndpointId={PEER_ENDPOINT}
          status={status}
          client={makeMockClient()}
          initialMessages={[
            {
              messageId: 'm-1',
              peerEndpointId: PEER_ENDPOINT,
              direction: 'outgoing',
              senderEndpointId: 'person:acct_me:primary',
              recipientEndpointId: PEER_ENDPOINT,
              body: 'hi',
              replyToMessageId: null,
              senderKind: 'person',
              envelopeId: 'env-1',
              deliveryState: 'sent',
              transport: 'direct_lan',
              createdAt: '2026-12-08T15:00:00.000Z'
            },
            {
              messageId: 'm-2',
              peerEndpointId: PEER_ENDPOINT,
              direction: 'outgoing',
              senderEndpointId: 'person:acct_me:primary',
              recipientEndpointId: PEER_ENDPOINT,
              body: 'whia',
              replyToMessageId: null,
              senderKind: 'person',
              envelopeId: 'env-2',
              deliveryState: 'sent',
              transport: 'direct_lan',
              createdAt: '2026-12-08T15:00:05.000Z'
            },
            {
              messageId: 'm-3',
              peerEndpointId: PEER_ENDPOINT,
              direction: 'incoming',
              senderEndpointId: PEER_ENDPOINT,
              recipientEndpointId: 'person:acct_me:primary',
              body: 'Forwarded from kordi (Riya Patel):\n### Status\n- **Build:** `green`',
              replyToMessageId: null,
              senderKind: 'person',
              envelopeId: 'env-3',
              deliveryState: 'received',
              transport: 'direct_lan',
              createdAt: '2026-12-08T15:00:10.000Z'
            }
          ]}
          safetyDialogOpen={false}
          onSafetyDialogOpenChange={vi.fn()}
        />
      </TooltipProvider>
    )

    const row1 = container.querySelector<HTMLElement>('[data-private-message="m-1"]')
    const row2 = container.querySelector<HTMLElement>('[data-private-message="m-2"]')
    const row3 = container.querySelector<HTMLElement>('[data-private-message="m-3"]')
    expect(row1?.className).toContain('mt-3')
    expect(row2?.className).toContain('-mt-0.5')
    expect(row3?.className).toContain('mt-3')
    // Sent messages keep delivery meta inline inside the bubble flex row (only 1 child in the row column).
    expect(row1?.children).toHaveLength(1)
    expect(row2?.children).toHaveLength(1)

    // Forwarded message inside Private Mode renders highlighted card + rendered Markdown HTML.
    const forwardedCard = row3?.querySelector<HTMLElement>('[data-forwarded-message-card]')
    expect(forwardedCard).not.toBeNull()
    expect(forwardedCard?.querySelector('h3')?.textContent).toBe('Status')
    expect(forwardedCard?.querySelector('strong')?.textContent).toBe('Build:')
    expect(forwardedCard?.querySelector('code')?.textContent).toBe('green')

    // Transcript & composer follow configurable chat width and scalable text size,
    // while hover delivery pills stay out-of-flow so narrow panes never crush bubbles.
    const transcriptCol = container.querySelector<HTMLElement>('[data-private-transcript-column]')
    const composerCol = container.querySelector<HTMLElement>('[data-private-composer-column]')
    expect(transcriptCol?.className).toContain('max-w-(--chat-content-max-width)')
    expect(composerCol?.className).toContain('max-w-(--chat-content-max-width)')
    expect(transcriptCol?.className).not.toContain('max-w-[800px]')
    expect(composerCol?.className).not.toContain('max-w-[800px]')
    expect(
      container.querySelector<HTMLTextAreaElement>('[data-private-composer-input]')?.className
    ).toContain('text-sm')
    const hoverDelivery = row1?.querySelector<HTMLElement>('[data-message-hover-actions]')
    expect(hoverDelivery?.className).toContain('absolute')
    expect(hoverDelivery?.className).not.toContain('shrink-0')
    expect(container.innerHTML).not.toContain('max-w-[78%]')
  })

  it('keeps multi-Bot Private Mode runs stably ordered across heartbeats, collapses completed rows smoothly, and sorts replies chronologically', () => {
    vi.useFakeTimers()
    try {
      let emitEvent: ((event: PrivateModePushEvent) => void) | null = null
      const client = makeMockClient({
        onEvent: (listener) => {
          emitEvent = listener
          return () => {
            emitEvent = null
          }
        }
      })
      const status: PrivatePeerStatus = {
        localEndpointId: 'person:acct_me:primary',
        peerEndpointId: PEER_ENDPOINT,
        activeTransport: 'direct_lan',
        trustState: 'VERIFIED',
        pendingOutboxCount: 0
      }

      const { container } = render(
        <TooltipProvider>
          <PrivateModeChatPane
            person={PEER}
            peerEndpointId={PEER_ENDPOINT}
            status={status}
            client={client}
            initialMessages={[
              {
                messageId: 'pm-trigger',
                peerEndpointId: PEER_ENDPOINT,
                direction: 'outgoing',
                senderEndpointId: 'person:acct_me:primary',
                recipientEndpointId: PEER_ENDPOINT,
                body: '@Atlas @Kordi status',
                replyToMessageId: null,
                senderKind: 'person',
                envelopeId: 'env-trigger',
                deliveryState: 'sent',
                transport: 'direct_lan',
                createdAt: '2026-12-08T15:00:00.000Z'
              }
            ]}
            safetyDialogOpen={false}
            onSafetyDialogOpenChange={vi.fn()}
          />
        </TooltipProvider>
      )

      act(() => {
        emitEvent?.({
          kind: 'bot_run_status',
          peerEndpointId: PEER_ENDPOINT,
          run: {
            runId: 'pm-run-1',
            botId: 'bot_atlas',
            botName: 'Atlas',
            ownerEndpointId: 'person:acct_me:primary',
            state: 'queued',
            stepLabel: null,
            startedAt: 1_000,
            updatedAt: '2026-12-08T15:00:01.000Z'
          }
        })
        emitEvent?.({
          kind: 'bot_run_status',
          peerEndpointId: PEER_ENDPOINT,
          run: {
            runId: 'pm-run-2',
            botId: 'bot_kordi',
            botName: 'Kordi',
            ownerEndpointId: PEER_ENDPOINT,
            state: 'working',
            stepLabel: 'Checking logs',
            startedAt: 2_000,
            updatedAt: '2026-12-08T15:00:02.000Z'
          }
        })
        // Heartbeat for pm-run-1 transitions queued -> working and must NOT jump behind pm-run-2.
        emitEvent?.({
          kind: 'bot_run_status',
          peerEndpointId: PEER_ENDPOINT,
          run: {
            runId: 'pm-run-1',
            botId: 'bot_atlas',
            botName: 'Atlas',
            ownerEndpointId: 'person:acct_me:primary',
            state: 'working',
            stepLabel: 'Working',
            startedAt: 2_500,
            updatedAt: '2026-12-08T15:00:02.500Z'
          }
        })
      })

      const items = [...container.querySelectorAll<HTMLElement>('[data-agent-run-item]')]
      expect(items.map((el) => el.getAttribute('data-agent-run-item'))).toEqual([
        'pm-run-1',
        'pm-run-2'
      ])
      expect(items[0]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 1')
      expect(items[1]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 2')
      expect(items[0]?.querySelector('[data-native-chat-step-label]')).toBeNull()

      // Bot #2 finishes before Bot #1.
      act(() => {
        emitEvent?.({
          kind: 'message_received',
          peerEndpointId: PEER_ENDPOINT,
          activeTransport: 'direct_lan',
          message: {
            messageId: 'pm-reply-2',
            peerEndpointId: PEER_ENDPOINT,
            direction: 'incoming',
            senderEndpointId: PEER_ENDPOINT,
            recipientEndpointId: 'person:acct_me:primary',
            body: 'Kordi finished first',
            replyToMessageId: 'pm-trigger',
            senderKind: 'bot',
            botMeta: {
              botId: 'bot_kordi',
              botName: 'Kordi',
              ownerEndpointId: PEER_ENDPOINT,
              runId: 'pm-run-2'
            },
            envelopeId: 'env-reply-2',
            deliveryState: 'received',
            transport: 'direct_lan',
            createdAt: '2026-12-08T15:00:04.000Z'
          }
        })
        emitEvent?.({
          kind: 'bot_run_status',
          peerEndpointId: PEER_ENDPOINT,
          run: {
            runId: 'pm-run-2',
            botId: 'bot_kordi',
            botName: 'Kordi',
            ownerEndpointId: PEER_ENDPOINT,
            state: 'completed',
            stepLabel: null,
            startedAt: 2_000,
            updatedAt: '2026-12-08T15:00:04.000Z'
          }
        })
      })

      expect(
        container
          .querySelector('[data-agent-run-exiting="true"]')
          ?.getAttribute('data-agent-run-item')
      ).toBe('pm-run-2')
      act(() => {
        vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
      })
      expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
      expect(container.querySelector('[data-agent-run-item="pm-run-1"]')).not.toBeNull()

      // Earlier-timestamped message arriving late still sorts chronologically.
      act(() => {
        emitEvent?.({
          kind: 'message_received',
          peerEndpointId: PEER_ENDPOINT,
          activeTransport: 'direct_lan',
          message: {
            messageId: 'pm-reply-1',
            peerEndpointId: PEER_ENDPOINT,
            direction: 'outgoing',
            senderEndpointId: 'person:acct_me:primary',
            recipientEndpointId: PEER_ENDPOINT,
            body: 'Atlas reply created earlier',
            replyToMessageId: 'pm-trigger',
            senderKind: 'bot',
            botMeta: {
              botId: 'bot_atlas',
              botName: 'Atlas',
              ownerEndpointId: 'person:acct_me:primary',
              runId: 'pm-run-1'
            },
            envelopeId: 'env-reply-1',
            deliveryState: 'sent',
            transport: 'direct_lan',
            createdAt: '2026-12-08T15:00:03.000Z'
          }
        })
      })

      const msgIds = [...container.querySelectorAll<HTMLElement>('[data-private-message]')].map(
        (el) => el.getAttribute('data-private-message')
      )
      expect(msgIds).toEqual(['pm-trigger', 'pm-reply-1', 'pm-reply-2'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('PrivateSafetyNumberDialog', () => {
  it('displays the 60-digit safety number grid, encryption summary, and triggers verifyPeerKey', () => {
    const onVerify = vi.fn()

    render(
      <TooltipProvider>
        <PrivateSafetyNumberDialog
          open
          peerName="Riya Patel"
          peerEndpointId={PEER_ENDPOINT}
          activeTransport="stateless_relay"
          fingerprint={SAMPLE_FINGERPRINT}
          onOpenChange={vi.fn()}
          onVerify={onVerify}
        />
      </TooltipProvider>
    )

    expect(screen.getByText('Safety number')).toBeTruthy()
    expect(screen.getByText('Bound device: macbook-pro · Stateless relay')).toBeTruthy()
    expect(
      screen.getByText('Zero server storage · Device-bound end-to-end encryption')
    ).toBeTruthy()
    expect(screen.getByText('12345')).toBeTruthy()
    expect(screen.getByText('70809')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Mark as verified' }))
    expect(onVerify).toHaveBeenCalledWith({ acceptKeyChange: false })
  })
})
