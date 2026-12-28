// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import * as botHosts from '@/lib/bot-hosts'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import { BotGroupTranscriptLoadState } from './BotGroupTranscriptLoadState'
import { BotItemUcpLinks, type BotItemUcpPorts } from './items/BotItemUcpLinks'
import { BotShareOfflineRow } from './sharing/BotShareDialog'
import { ComposioAppsErrorRow, ComposioSignInsErrorRow } from './composio/ComposioCatalogStates'
import { BotWslSetupCard } from './BotWslSetupCard'
import { useBotGroupComposerTransport } from './use-bot-group-composer-transport'
import type { BotGroup } from '../../../../shared/bots/bot-group'

describe('Bots empty, loading, and failure states', () => {
  afterEach(() => {
    cleanup()
  })
  it('renders SidebarBotsEmptyState with No bots yet title and real avatar faces', () => {
    const onNewBot = vi.fn()
    render(<SidebarBotsEmptyState onNewBot={onNewBot} />)
    expect(screen.getByText('No bots yet')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'New bot' }))
    expect(onNewBot).toHaveBeenCalledTimes(1)
  })

  it('shows skeleton then sanitized failure with Try again in BotGroupTranscriptLoadState', () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <BotGroupTranscriptLoadState error={null} loading onRetry={onRetry} />
    )
    expect(screen.getByRole('status', { name: 'Loading group…' })).toBeTruthy()

    rerender(
      <BotGroupTranscriptLoadState
        error="ECONNREFUSED 127.0.0.1:4400"
        loading={false}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('Couldn’t load this group')).toBeTruthy()
    expect(screen.queryByText(/ECONNREFUSED/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('sanitizes BotItemUcpLinks checkout failure and retries cleanly', async () => {
    const getCheckout = vi.fn(async () => {
      throw new Error('upstream 502 raw stack detail')
    })
    const ports: BotItemUcpPorts = {
      getCheckout,
      getResource: vi.fn(),
      approveCheckout: vi.fn(),
      declineCheckout: vi.fn()
    }
    render(
      <BotItemUcpLinks
        links={[
          {
            kind: 'ucp_order',
            ref: 'chk_123'
          }
        ]}
        ports={ports}
      />
    )
    await waitFor(() => {
      expect(screen.getByText('Couldn’t load the order')).toBeTruthy()
    })
    expect(screen.queryByText(/upstream 502 raw stack detail/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(getCheckout).toHaveBeenCalledTimes(2)
    })
  })

  it('uses Try again and hides raw error text in BotShareOfflineRow and Composio error rows', () => {
    const onRetry = vi.fn()
    render(
      <div>
        <BotShareOfflineRow error="raw network stack" onRetry={onRetry} />
        <ComposioAppsErrorRow error="raw composio stack" onRetry={onRetry} />
        <ComposioSignInsErrorRow botName="Ada" error="raw signins stack" onRetry={onRetry} />
      </div>
    )
    expect(screen.getByText('Couldn’t check the share link')).toBeTruthy()
    expect(screen.getByText('Couldn’t load Composio’s apps')).toBeTruthy()
    expect(screen.getByText('Couldn’t load Ada’s sign-ins')).toBeTruthy()
    expect(screen.queryByText(/raw network stack|raw composio stack|raw signins stack/)).toBeNull()
    const retryButtons = screen.getAllByRole('button', { name: 'Try again' })
    expect(retryButtons).toHaveLength(3)
    fireEvent.click(retryButtons[0]!)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders both Try again and Choose another computer on BotWslSetupCard failure', () => {
    const onRetry = vi.fn()
    const onChooseAnother = vi.fn()
    render(
      <BotWslSetupCard
        state={{
          phase: 'failed',
          distro: { name: 'Ubuntu', state: 'stopped', version: 2, environmentId: null },
          message: 'wsl exited with code 1',
          detail: 'token=sk-reviewfake0123456789abcdefXYZ'
        }}
        onCancel={() => undefined}
        onRetry={onRetry}
        onChooseAnother={onChooseAnother}
      />
    )
    expect(screen.getByText('Couldn’t set up Ubuntu')).toBeTruthy()
    expect(screen.queryByText(/sk-reviewfake/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose another computer' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onChooseAnother).toHaveBeenCalledTimes(1)
  })

  it('preserves coded bot-host refusals in useBotGroupComposerTransport via botErrorMessage', async () => {
    const onError = vi.fn()
    const rpcSpy = vi.spyOn(botHosts, 'callBotRpc').mockRejectedValue(
      new RuntimeRpcCallError({
        id: 'req-grp-1',
        ok: false,
        error: {
          code: 'invalid_argument',
          message: 'This group is read-only for this computer.'
        }
      })
    )
    const group: BotGroup = {
      id: 'grp-1',
      name: 'Core',
      hostId: 'local',
      revision: 1,
      createdAt: 1,
      folder: 'core',
      folderWorkspaceId: 'fw-core',
      speaking: 'when_mentioned',
      members: [{ botId: 'b1', sessionId: 's1' }]
    }
    let latestSend: ReturnType<typeof useBotGroupComposerTransport>['send'] | null = null
    function Harness() {
      const transport = useBotGroupComposerTransport({
        roomId: 'grp-1',
        threadId: undefined,
        group,
        chosen: undefined,
        onSent: () => undefined,
        onError
      })
      latestSend = transport.send
      return null
    }
    render(<Harness />)
    await act(async () => {
      await latestSend!('hello team', [])
    })
    expect(onError).toHaveBeenCalledWith('This group is read-only for this computer.')
    rpcSpy.mockRestore()
  })
})
