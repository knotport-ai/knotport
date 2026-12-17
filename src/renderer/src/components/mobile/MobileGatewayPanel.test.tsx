// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import type { MobileGatewayStatus } from './MobileCloudGatewayManager'
import { MobileGatewayPanel } from './MobileGatewayPanel'

type Request = Parameters<typeof window.api.mobile.gatewayLink>[0]
const current: NonNullable<MobileGatewayStatus['link']> = {
  relayGatewayId: 'current',
  relayLabel: 'lambda-dual',
  url: 'wss://lambda.example.com',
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
  empty = false
}: { refuseSwitch?: boolean; empty?: boolean } = {}) {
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
        ]
  }
  const onChanged = vi.fn()
  const gatewayLink = vi.fn(async (request: Request) => {
    if (request.action === 'use') {
      if (refuseSwitch) {
        return { ok: false }
      }
      status = {
        ...status,
        link: { ...current, relayGatewayId: 'saved', relayLabel: 'Cloud backup' },
        former: [
          {
            gatewayId: 'current',
            label: 'lambda-dual',
            url: current.url,
            state: 'asking',
            otherComputers: 0
          }
        ]
      }
    }
    return status
  })
  vi.stubGlobal('api', {
    mobile: {
      gatewayLink,
      listNetworkInterfaces: async () => ({ interfaces: [] }),
      onCloudGatewayInstallStep: () => () => {}
    },
    ssh: { listTargets: async () => [] }
  })
  render(<MobileGatewayPanel onChanged={onChanged} />)
  return { gatewayLink, onChanged }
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
      expect(within(dialog).getByText('lambda-dual')).toBeDefined()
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

  it('keeps the current gateway visible and shows the failure when switching fails', async () => {
    const { onChanged } = renderPanel({ refuseSwitch: true })
    const dialog = await openManager()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use Cloud backup' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Cloud backup')
    expect(within(dialog).getByText('lambda-dual')).toBeDefined()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('confirms removal from the gateway’s menu in the same dialog', async () => {
    const { gatewayLink } = renderPanel()
    const dialog = await openManager()
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Options for lambda-dual' }), {
      key: 'Enter'
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    expect(within(dialog).getByRole('heading', { name: 'Remove “lambda-dual”?' })).toBeDefined()
    const request = { action: 'settle', gatewayId: 'current', choice: 'remove' }
    expect(gatewayLink).not.toHaveBeenCalledWith(request)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(gatewayLink).toHaveBeenCalledWith(request))
  })

  it.each([
    [false, 'Save gateway', false],
    [true, 'Connect', true]
  ] as const)(
    'chooses the right add action when the list is empty: %s',
    async (empty, submitLabel, activate) => {
      const { gatewayLink } = renderPanel({ empty })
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
    }
  )
})
