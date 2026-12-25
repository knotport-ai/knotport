// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { UcpDeepLinkTarget } from '@/lib/ucp-deep-link'
import { useAppStore } from '@/store'
import { formatUcpAddress, parseUcpAddress } from '../../../../shared/ucp/ucp-address'
import type { NetworkResource, ResolvedResource } from '../../../../shared/ucp/ucp-wire'
import { UcpResourceInspectorDialog } from './UcpResourceInspectorDialog'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial resource with only the fields the Inspector reads.
const RESOURCE = {
  resource_id: 'res_store_01',
  owner_kind: 'account',
  owner_account_id: 'acct_seller',
  resource_slug: 'ceramic-store',
  resource_kind: 'service',
  title: 'Ceramic Store',
  summary: 'Hand-thrown mugs',
  category: 'service',
  tags: ['kp:cat:service', 'kp:type:store', 'kp:iface:ucp'],
  visibility_tier: 'public_discoverable',
  transact_tier: 'authenticated_knotport',
  settlement_policy: 'owner_approval',
  currency: 'USD',
  status: 'active',
  version: 1,
  capabilities: ['dev.ucp.shopping.checkout', 'com.knotport.negotiation'],
  custom_domain_verification_token: 'knotport-verify=leaked'
} as unknown as NetworkResource

function targetOf(uri: string): UcpDeepLinkTarget {
  const parsed = parseUcpAddress(uri)
  if (!parsed.ok) {
    throw new Error(parsed.message)
  }
  return { rawUrl: uri, address: parsed.address, formatted: formatUcpAddress(parsed.address) }
}

const RESOLVED: ResolvedResource = {
  resource: RESOURCE,
  canonical_uri: 'knotport://u/123456789/ceramic-store',
  https_url: 'https://knotport.com/u/123456789/ceramic-store',
  ucp_profile_url: 'https://knotport.com/u/123456789/ceramic-store/.well-known/ucp',
  host_online: true,
  catalog_edge_cache: null
}

beforeEach(() => {
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

afterEach(() => {
  cleanup()
})

describe('UcpResourceInspectorDialog for someone else’s resource', () => {
  it('shows capability chips and hands the resource to a Bot', async () => {
    const onStartWithBot = vi.fn()
    const getAnalytics = vi.fn()
    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          target={targetOf('knotport://u/123456789/ceramic-store')}
          resolveUri={vi.fn().mockResolvedValue(RESOLVED)}
          getResourceAnalytics={getAnalytics}
          onStartWithBot={onStartWithBot}
        />
      </I18nProvider>
    )
    await waitFor(() => {
      expect(
        document.querySelector('[data-ucp-capability="dev.ucp.shopping.checkout"]')
      ).toBeTruthy()
    })
    expect(
      document.querySelector('[data-ucp-capability="com.knotport.negotiation"]')?.textContent
    ).toBe('negotiation')
    // A verification token in a listing is not ownership: no analytics, no domain management.
    expect(getAnalytics).not.toHaveBeenCalled()
    fireEvent.click(document.querySelector('[data-inspector-start-with-bot]')!)
    expect(onStartWithBot).toHaveBeenCalledWith(RESOLVED)
  })

  it('offers no Start with Bot without a handler, instead of a toast that does nothing', async () => {
    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          target={targetOf('knotport://u/123456789/ceramic-store')}
          resolveUri={vi.fn().mockResolvedValue(RESOLVED)}
        />
      </I18nProvider>
    )
    await waitFor(() => {
      expect(screen.getByText('Ceramic Store')).toBeTruthy()
    })
    expect(document.querySelector('[data-inspector-start-with-bot]')).toBeNull()
  })

  it('shows no guessed address for a resource the server sent without one', () => {
    const bare = { ...RESOURCE, canonical_uri: undefined, https_url: undefined }
    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          initialResource={bare}
          isOwner
          getResourceAnalytics={vi.fn().mockResolvedValue(null)}
        />
      </I18nProvider>
    )
    expect(document.body.textContent).not.toContain('knotport://u/ceramic-store')
    expect(document.querySelector('[data-inspector-no-address]')).toBeTruthy()
  })
})
