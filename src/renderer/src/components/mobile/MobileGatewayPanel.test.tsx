// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import type { GatewayLinkFailureReason } from '../../../../shared/gateway/gateway-link-v1'
import type { MobileGatewayStatus } from './MobileCloudGatewayManager'
import { MobileGatewayPanel } from './MobileGatewayPanel'

type Request = Parameters<typeof window.api.mobile.gatewayLink>[0]
const current: NonNullable<MobileGatewayStatus['link']> = {
  relayGatewayId: 'current',
  relayLabel: 'office-gateway',
  url: 'wss://office.example.com',
  connected: true,
  phones: 1,
  open: false
}

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await setRendererUiLanguage('en')
})

function renderPanel({
  refuseSwitch = false,
  empty = false,
  joinFailureReason,
  initialStatus,
  interfaces = [],
  sshTargets = []
}: {
  refuseSwitch?: boolean
  empty?: boolean
  joinFailureReason?: GatewayLinkFailureReason
  initialStatus?: Partial<MobileGatewayStatus>
  interfaces?: { name: string; address: string }[]
  sshTargets?: {
    id: string
    label: string
    host: string
    port: number
    username: string
    source: 'manual'
  }[]
} = {}) {
  let status: MobileGatewayStatus = {
    ok: true,
    link: empty ? null : current,
    publicAccess: false,
    publicRelayConfigured: false,
    offlineAlertsEnrolled: false,
    publicUrl: null,
    former: empty
      ? []
      : [
          {
            gatewayId: 'saved',
            label: 'Cloud backup',
            url: 'wss://backup.example.com',
            state: 'kept',
            otherComputers: null
          }
        ],
    ...initialStatus
  }
  const onChanged = vi.fn()
  const installCloudGateway = vi.fn(async () => ({
    ok: true as const,
    address: 'wss://new.example.com'
  }))
  const gatewayLink = vi.fn(async (request: Request) => {
    if (request.action === 'join' && joinFailureReason) {
      return { ok: false as const, reason: joinFailureReason }
    }
    if (request.action === 'use') {
      if (refuseSwitch) {
        return { ok: false as const }
      }
      status = {
        ...status,
        link: { ...current, relayGatewayId: 'saved', relayLabel: 'Cloud backup' },
        former: [
          {
            gatewayId: 'current',
            label: 'office-gateway',
            url: current.url,
            state: 'asking',
            otherComputers: 0
          }
        ]
      }
    } else if (request.action === 'settle' && request.choice === 'keep') {
      const currentLink = status.link
      status =
        currentLink?.relayGatewayId === request.gatewayId
          ? {
              ...status,
              link: null,
              former: [
                ...status.former,
                {
                  gatewayId: currentLink.relayGatewayId,
                  label: currentLink.relayLabel,
                  url: currentLink.url,
                  state: 'kept',
                  otherComputers: null
                }
              ]
            }
          : {
              ...status,
              former: status.former.map((entry) =>
                entry.gatewayId === request.gatewayId ? { ...entry, state: 'kept' } : entry
              )
            }
    } else if (request.action === 'public') {
      status = {
        ...status,
        publicAccess: request.enabled,
        publicUrl: request.address ?? status.publicUrl,
        publicRelayConfigured: (request.address ?? status.publicUrl) !== null
      }
    }
    return status
  })
  vi.stubGlobal('api', {
    mobile: {
      gatewayLink,
      installCloudGateway,
      listNetworkInterfaces: async () => ({ interfaces }),
      onCloudGatewayInstallStep: () => () => {},
      getRelayStatus: async () => ({ status: 'offline' as const }),
      onRelayStatusChanged: () => () => {}
    },
    ssh: { listTargets: async () => sshTargets }
  })
  render(<MobileGatewayPanel onChanged={onChanged} />)
  return { gatewayLink, installCloudGateway, onChanged }
}

async function openManager(name = 'Manage gateways') {
  fireEvent.click(await screen.findByRole('button', { name }))
  return screen.getByRole('dialog')
}

describe('cloud gateway management', () => {
  it.each([
    ['en', 'Manage gateways', 'Use Cloud backup', 'Add gateway', 'Install on a server'],
    ['zh', '管理网关', '使用 Cloud backup', '新增网关', '安装到服务器']
  ] as const)(
    'switches directly from the list and separates setup in %s',
    async (language, manage, use, add, install) => {
      if (language === 'zh') {
        i18n.addResourceBundle('zh', 'translation', zh)
      }
      await setRendererUiLanguage(language)
      const { gatewayLink, onChanged } = renderPanel()
      const dialog = await openManager(manage)
      expect(within(dialog).getByText('office-gateway')).toBeDefined()
      expect(within(dialog).queryByRole('button', { name: install })).toBeNull()
      fireEvent.click(within(dialog).getByRole('button', { name: use }))
      await waitFor(() =>
        expect(gatewayLink).toHaveBeenCalledWith({ action: 'use', gatewayId: 'saved' })
      )
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())

      fireEvent.click(within(dialog).getByRole('button', { name: add }))
      expect(within(dialog).getByRole('button', { name: new RegExp(install) })).toBeDefined()
    }
  )

  it('shows the person’s own gateways with the server icon', async () => {
    renderPanel()
    const dialog = await openManager()
    for (const name of ['office-gateway', 'Cloud backup']) {
      const row = within(dialog).getByText(name).closest('li')
      expect(row?.querySelector('svg')?.classList.contains('lucide-server')).toBe(true)
    }
  })

  it('keeps the current gateway visible and shows the failure when switching fails', async () => {
    const { onChanged } = renderPanel({ refuseSwitch: true })
    const dialog = await openManager()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use Cloud backup' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Cloud backup')
    expect(within(dialog).getByText('office-gateway')).toBeDefined()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('confirms removal from the gateway’s menu in the same dialog', async () => {
    const { gatewayLink } = renderPanel()
    const dialog = await openManager()
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Options for office-gateway' }), {
      key: 'Enter'
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    expect(within(dialog).getByRole('heading', { name: 'Remove “office-gateway”?' })).toBeDefined()
    const request = { action: 'settle', gatewayId: 'current', choice: 'remove' }
    expect(gatewayLink).not.toHaveBeenCalledWith(request)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(gatewayLink).toHaveBeenCalledWith(request))
  })

  it('disconnects the active gateway and settles an asking former gateway as kept', async () => {
    const { gatewayLink } = renderPanel({
      initialStatus: {
        former: [
          {
            gatewayId: 'asking-gw',
            label: 'Old relay',
            url: 'wss://old.example.com',
            state: 'asking',
            otherComputers: 0
          }
        ]
      }
    })
    const dialog = await openManager()
    expect(within(dialog).getByText('No other device is using this gateway.')).toBeDefined()

    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Options for Old relay' }), {
      key: 'Enter'
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Keep saved' }))
    await waitFor(() =>
      expect(gatewayLink).toHaveBeenCalledWith({
        action: 'settle',
        gatewayId: 'asking-gw',
        choice: 'keep'
      })
    )

    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Options for office-gateway' }), {
      key: 'Enter'
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect' }))
    await waitFor(() =>
      expect(gatewayLink).toHaveBeenCalledWith({
        action: 'settle',
        gatewayId: 'current',
        choice: 'keep'
      })
    )
    expect(within(dialog).getByRole('status').textContent).toContain('Disconnected')
  })

  it('renders localized failure reasons instead of blaming code expiry for every error', async () => {
    const { gatewayLink } = renderPanel({ empty: true, joinFailureReason: 'invalid_code' })
    const dialog = await openManager()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add gateway' }))
    fireEvent.click(within(dialog).getByRole('button', { name: /Use a link code/ }))
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Link code' }), {
      target: { value: 'not-a-code' }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'not a valid gateway link code'
    )
    expect(gatewayLink).toHaveBeenCalledWith({
      action: 'join',
      code: 'not-a-code',
      activate: true
    })
  })

  it('supports address-route editing and dialing states and lists reachable network addresses', async () => {
    const { gatewayLink } = renderPanel({
      empty: true,
      initialStatus: {
        publicAccess: false,
        publicUrl: 'wss://public.example.com',
        publicRelayConfigured: true
      },
      interfaces: [
        { name: 'en0', address: '192.168.1.8' },
        { name: 'utun2', address: '100.64.0.5' }
      ]
    })
    expect(await screen.findByText('Network addresses')).toBeDefined()
    expect(screen.getByText('192.168.1.8')).toBeDefined()
    expect(screen.getByText('Tailscale')).toBeDefined()

    const dialog = await openManager()
    expect(within(dialog).getByText('Address connection')).toBeDefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use Connect by address' }))
    await waitFor(() =>
      expect(gatewayLink).toHaveBeenCalledWith({ action: 'public', enabled: true })
    )
    expect(within(dialog).getByText('Connecting…')).toBeDefined()
  })

  it('propagates activate=false to server installation when a gateway is already active', async () => {
    const { installCloudGateway } = renderPanel({
      sshTargets: [
        {
          id: 'srv-1',
          label: 'Linux box',
          host: '203.0.113.10',
          port: 22,
          username: 'root',
          source: 'manual'
        }
      ]
    })
    const dialog = await openManager()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add gateway' }))
    fireEvent.click(within(dialog).getByRole('button', { name: /Install on a server/ }))
    const serverSelect = await within(dialog).findByLabelText('Server')
    fireEvent.change(serverSelect, { target: { value: 'srv-1' } })
    expect(
      within(dialog).getByRole('button', { name: 'Use 203-0-113-10.sslip.io for HTTPS' })
    ).toBeDefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Install and save' }))
    await waitFor(() =>
      expect(installCloudGateway).toHaveBeenCalledWith({ targetId: 'srv-1', activate: false })
    )
  })

  it.each([
    [false, 'Save gateway', false],
    [true, 'Connect', true]
  ] as const)(
    'chooses the right add action when the list is empty: %s',
    async (empty, submitLabel, activate) => {
      const { gatewayLink, onChanged } = renderPanel({ empty })
      const dialog = await openManager()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add gateway' }))
      fireEvent.click(within(dialog).getByRole('button', { name: /Use a link code/ }))
      fireEvent.change(within(dialog).getByRole('textbox', { name: 'Link code' }), {
        target: { value: 'code' }
      })
      fireEvent.click(within(dialog).getByRole('button', { name: submitLabel }))
      await waitFor(() =>
        expect(gatewayLink).toHaveBeenCalledWith({ action: 'join', code: 'code', activate })
      )
      await within(dialog).findByRole('button', { name: 'Add gateway' })
      expect(onChanged).toHaveBeenCalledTimes(activate ? 1 : 0)
    }
  )
})
