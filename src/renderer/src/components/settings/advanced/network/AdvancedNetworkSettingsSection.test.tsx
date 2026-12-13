// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import { AdvancedPane } from '../AdvancedPane'
import { shouldOpenNetworkProxyConfig } from './AdvancedNetworkSettingsSection'

vi.mock('@/components/knotport-profiles/use-knotport-profile-auth-status-refresh', () => ({
  useKnotportProfileAuthStatusRefresh: () => {}
}))
vi.mock('../uninstall/KnotportUninstallSection', () => ({
  KnotportUninstallSection: () => null
}))

afterEach(() => {
  cleanup()
})

describe('AdvancedNetworkSettingsSection', () => {
  it('renders under Proxy & Mirrors instead of Network while matching network, proxy, and mirror queries', () => {
    const { container } = render(
      <AdvancedPane settings={getDefaultSettings('/Users/test')} updateSettings={vi.fn()} />
    )

    expect(screen.getByText('Proxy & Mirrors')).toBeTruthy()
    expect(screen.queryByText('Network')).toBeNull()
    expect(container.querySelector('[data-settings-search-title="Proxy & Mirrors"]')).toBeTruthy()

    expect(shouldOpenNetworkProxyConfig('network')).toBe(true)
    expect(shouldOpenNetworkProxyConfig('proxy')).toBe(true)
    expect(shouldOpenNetworkProxyConfig('mirror')).toBe(true)
  })
})
