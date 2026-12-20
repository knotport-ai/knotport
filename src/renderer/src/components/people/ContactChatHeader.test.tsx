// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ContactChatHeader } from './ContactChatHeader'
import type { ContactView } from './people-view-model'
import { PrivateModeHeaderControl } from './private-mode/PrivateModeHeaderControl'
import type { PrivateModeClient } from './private-mode/private-mode-rpc'
import type { PrivateModePushEvent } from './private-mode/private-mode-types'
import { usePrivateModeChat } from './private-mode/use-private-mode-chat'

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
})

describe('ContactChatHeader layout and Private mode controls', () => {
  it('renders a borderless floating top-right action strip with Private mode and Chat settings, without a Mention a bot button', async () => {
    const onToggle = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <ContactChatHeader
          person={PERSON}
          light
          peerUnavailable={false}
          privateModeControl={
            <PrivateModeHeaderControl
              enabled={false}
              activeTransport="stateless_relay"
              trustState="UNPINNED"
              onToggle={onToggle}
              onOpenSafetyVerification={() => {}}
            />
          }
        />
      </TooltipProvider>
    )

    const header = container.querySelector('[data-contact-chat-header]')
    expect(header).toBeTruthy()
    expect(header?.className).toContain('absolute')
    expect(header?.className).toContain('pointer-events-none')
    expect(header?.className).not.toContain('border-b')
    expect(header?.className).not.toContain('h-10')
    expect(header?.className).not.toContain('pane-title-bar')

    const actions = container.querySelector('[data-floating-chat-actions]')
    expect(actions).toBeTruthy()
    expect(actions?.className).toContain('pointer-events-auto')

    expect(screen.queryByText('Sam York')).toBeNull()
    expect(screen.queryByText('Online')).toBeNull()
    expect(screen.queryByText('@samyork')).toBeNull()
    expect(container.querySelector('.bg-workspace-status-review')).toBeNull()

    const privateSwitch = screen.getByRole('switch', { name: 'Private mode' })
    expect(actions?.contains(privateSwitch)).toBe(true)
    fireEvent.click(privateSwitch)
    expect(onToggle).toHaveBeenCalledWith(true)

    expect(screen.queryByRole('button', { name: 'Mention a bot' })).toBeNull()

    const settingsBtn = screen.getByRole('button', { name: 'Chat settings' })
    expect(actions?.contains(settingsBtn)).toBe(true)
    expect(settingsBtn.className).not.toContain('pane-title-split-trigger')
    fireEvent.keyDown(settingsBtn, { key: 'ArrowDown' })
    expect(await screen.findByRole('menuitemradio', { name: 'Comfortable' })).toBeTruthy()

    expect(screen.queryByRole('button', { name: /Create group/i })).toBeNull()
    expect(container.querySelector('[data-private-mode-incoming-banner]')).toBeNull()
  })

  it('shows incoming Private mode banner above the floating strip with one-click switch when peer is active and local is off', () => {
    const onSwitchToPrivate = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <ContactChatHeader
          person={PERSON}
          light={false}
          peerUnavailable={false}
          privateModeActive={false}
          peerPrivateActive
          onSwitchToPrivate={onSwitchToPrivate}
          privateModeControl={
            <PrivateModeHeaderControl
              enabled={false}
              peerPrivateActive
              activeTransport="stateless_relay"
              trustState="TOFU_PINNED"
              onToggle={onSwitchToPrivate}
              onOpenSafetyVerification={() => {}}
            />
          }
        />
      </TooltipProvider>
    )

    const banner = container.querySelector('[data-private-mode-incoming-banner]')
    const header = container.querySelector('[data-contact-chat-header]')
    expect(banner).toBeTruthy()
    expect(header).toBeTruthy()
    expect(
      Boolean(
        banner &&
        header &&
        banner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(header?.className).not.toContain('border-b')

    expect(screen.getByText('Sam York started Private mode')).toBeTruthy()
    expect(screen.getByText('Private active')).toBeTruthy()
    expect(container.querySelector('[data-private-mode-pulse-dot]')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Private' }))
    expect(onSwitchToPrivate).toHaveBeenCalledTimes(1)
  })

  it('keeps Private mode controls, Safety Number verify, and Chat settings in the floating strip when active without Mention a bot', () => {
    const onOpenSafety = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <ContactChatHeader
          person={PERSON}
          light={false}
          peerUnavailable={false}
          privateModeActive
          peerPrivateActive
          privateModeControl={
            <PrivateModeHeaderControl
              enabled
              peerPrivateActive
              activeTransport="stateless_relay"
              trustState="VERIFIED"
              boundDeviceLabel="primary"
              onToggle={() => {}}
              onOpenSafetyVerification={onOpenSafety}
            />
          }
        />
      </TooltipProvider>
    )

    const header = container.querySelector('[data-contact-chat-header]')
    expect(header?.className).toContain('absolute')
    expect(header?.className).toContain('pointer-events-none')
    expect(header?.className).not.toContain('border-b')

    expect(container.querySelector('[data-private-mode-incoming-banner]')).toBeNull()
    expect(screen.getByText('Private mode · Connected')).toBeTruthy()
    expect(
      container
        .querySelector('[data-private-transport-badge]')
        ?.getAttribute('data-private-transport-badge')
    ).toBe('stateless_relay')
    expect(screen.queryByText('Stateless relay')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create group with Sam York' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mention a bot' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Chat settings' }).className).not.toContain(
      'pane-title-split-trigger'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Verify safety key' }))
    expect(onOpenSafety).toHaveBeenCalledTimes(1)
  })

  it('shows calm secondary Offline · Last seen text when peer is offline and hides it when online', () => {
    const now = Date.parse('2026-12-08T12:00:00Z')
    const offlinePerson: ContactView = {
      ...PERSON,
      presence: { kind: 'offline', lastSeenAt: now - 3 * 60 * 60_000 }
    }
    const { container, rerender } = render(
      <TooltipProvider>
        <ContactChatHeader person={offlinePerson} light peerUnavailable={false} now={now} />
      </TooltipProvider>
    )

    const offlinePill = container.querySelector('[data-contact-chat-presence="offline"]')
    expect(offlinePill).toBeTruthy()
    expect(offlinePill?.textContent).toContain('Offline · Last seen')
    expect(container.querySelector('[data-person-online]')).toBeNull()

    rerender(
      <TooltipProvider>
        <ContactChatHeader person={PERSON} light peerUnavailable={false} now={now} />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-contact-chat-presence="offline"]')).toBeNull()
  })
})

describe('usePrivateModeChat 2-way sync and live presence', () => {
  function Harness({ client }: { client: PrivateModeClient }) {
    const privateMode = usePrivateModeChat(PERSON.id, client)
    return (
      <TooltipProvider>
        <ContactChatHeader
          person={PERSON}
          light={false}
          peerUnavailable={false}
          privateModeActive={privateMode.enabled}
          peerPrivateActive={privateMode.peerPrivateActive}
          onSwitchToPrivate={privateMode.switchToPrivate}
          privateModeControl={<PrivateModeHeaderControl {...privateMode.headerProps} />}
        />
      </TooltipProvider>
    )
  }

  it('automatically enters and exits Private mode when peer toggles Private mode and reflects live relay online status', async () => {
    let emitEvent: ((event: PrivateModePushEvent) => void) | null = null
    const notifySessionOpen = vi.fn<NonNullable<PrivateModeClient['notifySessionOpen']>>(
      async () => ({
        envelopeId: 'env-1',
        delivered: true,
        activeTransport: 'stateless_relay' as const
      })
    )
    const client: PrivateModeClient = {
      getStatus: vi.fn(async () => ({
        localEndpointId: 'person:acct_me:primary',
        peerEndpointId: 'person:acct_shu:primary',
        activeTransport: 'stateless_relay' as const,
        trustState: 'TOFU_PINNED' as const,
        pendingOutboxCount: 0,
        peerPrivateActive: false
      })),
      listPrivateMessages: vi.fn(async () => []),
      sendPrivateMessage: vi.fn(),
      sendPrivateFile: vi.fn(),
      getSafetyFingerprint: vi.fn(),
      verifyPeerKey: vi.fn(),
      notifySessionOpen,
      onEvent: (listener) => {
        emitEvent = listener
        return () => {
          emitEvent = null
        }
      }
    }

    render(<Harness client={client} />)

    await waitFor(() => {
      expect(client.getStatus).toHaveBeenCalledWith('person:acct_shu:primary')
    })

    // Remote peer turns Private mode ON -> local pane immediately enters Private mode connected via relay.
    act(() => {
      emitEvent?.({
        kind: 'session_state',
        peerEndpointId: 'person:acct_shu:primary',
        peerActive: true,
        activeTransport: 'stateless_relay',
        updatedAt: '2026-12-08T20:00:00.000Z'
      })
    })

    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Private mode · Connected')).toBeTruthy()
    expect(screen.queryByText('Private mode · Offline')).toBeNull()

    // Remote peer turns Private mode OFF -> local pane cleanly exits Private mode.
    act(() => {
      emitEvent?.({
        kind: 'session_state',
        peerEndpointId: 'person:acct_shu:primary',
        peerActive: false,
        activeTransport: 'stateless_relay',
        updatedAt: '2026-12-08T20:01:00.000Z'
      })
    })

    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('Private mode · Offline')).toBeNull()

    // Local user toggles Private mode ON -> notifies peer and shows connected without false offline pill.
    fireEvent.click(screen.getByRole('switch', { name: 'Private mode' }))
    await waitFor(() => {
      expect(notifySessionOpen).toHaveBeenCalledWith({
        peerEndpointId: 'person:acct_shu:primary',
        active: true
      })
    })
    expect(screen.getByText('Private mode · Connected')).toBeTruthy()
    expect(screen.queryByText('Private mode · Offline')).toBeNull()

    // Live peer_status offline push accurately reflects genuine offline state.
    act(() => {
      emitEvent?.({
        kind: 'peer_status',
        peerEndpointId: 'person:acct_shu:primary',
        activeTransport: 'offline_queued',
        online: false
      })
    })
    expect(screen.getByRole('switch').getAttribute('data-private-transport-badge')).toBe(
      'offline_queued'
    )

    // Live peer_status online push restores connected relay transport immediately.
    act(() => {
      emitEvent?.({
        kind: 'peer_status',
        peerEndpointId: 'person:acct_shu:primary',
        activeTransport: 'stateless_relay',
        online: true
      })
    })
    expect(screen.getByRole('switch').getAttribute('data-private-transport-badge')).toBe(
      'stateless_relay'
    )
    expect(screen.getByText('Private mode · Connected')).toBeTruthy()
  })
})
