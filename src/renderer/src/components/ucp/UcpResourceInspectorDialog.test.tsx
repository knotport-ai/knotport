// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type {
  NetworkResource,
  ResourceAnalytics,
  VerifyCustomDomainResult
} from '../../../../shared/ucp/ucp-wire'
import { UcpResourceInspectorDialog } from './UcpResourceInspectorDialog'

afterEach(() => {
  cleanup()
})

/** No artifact versions and no share links, so a listing test never reaches the runtime. */
const LISTING_ONLY = {
  listVersions: vi.fn().mockResolvedValue({ versions: [] }),
  getVersion: vi.fn(),
  shareLinks: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), revoke: vi.fn() }
}

/** Radix tabs switch on pointer down, not on click. */
function openSection(name: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
}

const SAMPLE_RESOURCE: NetworkResource = {
  resource_id: 'res_coffee_01',
  owner_kind: 'account',
  owner_account_id: 'acct_shu',
  owner_conversation_id: null,
  resource_slug: 'coffee-shop',
  resource_kind: 'database',
  title: 'Single Origin Espresso',
  summary: 'Direct trade specialty coffee beans.',
  category: 'food',
  tags: ['coffee'],
  assigned_bot_ids: [],
  visibility_tier: 'public_discoverable',
  transact_tier: 'verified_ucp_platform',
  settlement_policy: 'owner_approval',
  auto_accept_max_amount: null,
  currency: 'USD',
  payment_mode: 'test_mock',
  catalog_edge_cache_enabled: false,
  status: 'active',
  version: 1,
  canonical_uri: 'knotport://shu/coffee-shop',
  https_url: 'https://knotport.com/@shu/coffee-shop',
  ucp_profile_url: 'https://knotport.com/@shu/coffee-shop/.well-known/ucp',
  custom_domain: 'coffee.myshop.com',
  custom_domain_status: 'pending',
  custom_domain_verification_token: 'knotport-verify=tok987654',
  custom_domain_verified_at: null,
  dns_target: 'network.knotport.ai',
  view_count: 42,
  published_at: '2026-12-08T10:00:00Z'
}

const SAMPLE_ANALYTICS: ResourceAnalytics = {
  resource_id: 'res_coffee_01',
  days: 7,
  summary: {
    total_views: 42,
    unique_visitors: 19,
    search_appearances: 128,
    domain_hits: 11,
    agent_calls: 6,
    human_views: 31,
    bot_views: 11,
    anonymous_views: 6,
    last_24h_views: 9
  },
  daily: [
    { date: '2026-12-03', views: 2, search_appearances: 10, invocations: 0 },
    { date: '2026-12-04', views: 5, search_appearances: 14, invocations: 1 },
    { date: '2026-12-05', views: 6, search_appearances: 20, invocations: 1 },
    { date: '2026-12-06', views: 8, search_appearances: 24, invocations: 1 },
    { date: '2026-12-07', views: 7, search_appearances: 18, invocations: 1 },
    { date: '2026-12-08', views: 5, search_appearances: 22, invocations: 1 },
    { date: '2026-12-09', views: 9, search_appearances: 20, invocations: 1 }
  ],
  recent_events: [
    {
      id: 'evt_1',
      event_kind: 'domain_hit',
      actor_kind: 'human',
      referrer_domain: 'google.com',
      created_at: '2026-12-09T12:00:00.000Z'
    },
    {
      id: 'evt_2',
      event_kind: 'invoke',
      actor_kind: 'bot',
      referrer_domain: null,
      created_at: '2026-12-09T12:00:00.000Z'
    }
  ]
}

describe('UcpResourceInspectorDialog', () => {
  it('renders publisher access analytics KPIs, SVG trend chart, timeframe switcher, custom domain verify, and Agent DNS delegation', async () => {
    const getAnalytics = vi.fn().mockImplementation(async (_id: string, days: number) => ({
      ...SAMPLE_ANALYTICS,
      days
    }))
    const verifyDomain = vi.fn().mockResolvedValue({
      resource_id: 'res_coffee_01',
      custom_domain: 'coffee.myshop.com',
      custom_domain_status: 'verified',
      custom_domain_verified_at: '2026-12-09T11:00:00Z',
      verified: true,
      txt_verified: true,
      cname_verified: true,
      dns_target: 'network.knotport.ai',
      verification_token: 'knotport-verify=tok987654',
      txt_record_host: '_knotport.coffee.myshop.com',
      message: 'DNS verified for coffee.myshop.com. Custom domain routing is active.'
    } satisfies VerifyCustomDomainResult)
    const delegateDns = vi.fn()
    const onResourceUpdated = vi.fn()

    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          {...LISTING_ONLY}
          initialResource={SAMPLE_RESOURCE}
          isOwner
          initialSection="activity"
          getResourceAnalytics={getAnalytics}
          verifyDomain={verifyDomain}
          onDelegateDnsToAgent={delegateDns}
          onResourceUpdated={onResourceUpdated}
        />
      </I18nProvider>
    )

    // KPI tiles and SVG trend chart render after analytics loads
    await waitFor(() => {
      expect(
        document.querySelector('[data-kpi-views] [data-settings-stat-value]')?.textContent
      ).toBe('42')
      expect(
        document.querySelector('[data-kpi-unique-visitors] [data-settings-stat-value]')?.textContent
      ).toBe('19')
      expect(
        document.querySelector('[data-kpi-search-impressions] [data-settings-stat-value]')
          ?.textContent
      ).toBe('128')
      expect(
        document.querySelector('[data-kpi-agent-calls] [data-settings-stat-value]')?.textContent
      ).toBe('6')
    })
    expect(document.querySelector('[data-ucp-analytics-chart] svg')).toBeTruthy()
    expect(document.querySelector('[data-ucp-analytics-actors]')).toBeTruthy()
    expect(screen.getByText('google.com')).toBeTruthy()

    // Switching timeframe to 30d re-fetches analytics
    fireEvent.click(screen.getByRole('button', { name: '30d' }))
    await waitFor(() => {
      expect(getAnalytics).toHaveBeenCalledWith('res_coffee_01', 30)
    })

    // Delegate DNS setup to Agent passes exact domain, CNAME, TXT verification token, and verify command
    openSection('Access & terms')
    fireEvent.click(screen.getByRole('button', { name: 'Let Agent configure DNS' }))
    await waitFor(() => {
      expect(delegateDns).toHaveBeenCalledTimes(1)
    })
    const payload = delegateDns.mock.calls[0]?.[0]
    expect(payload.domain).toBe('coffee.myshop.com')
    expect(payload.records.cnameTarget).toBe('network.knotport.ai')
    expect(payload.records.txtHost).toBe('_knotport.coffee.myshop.com')
    expect(payload.records.txtValue).toBe('knotport-verify=tok987654')
    expect(payload.brief).toContain('knotport network verify-domain res_coffee_01')

    // Verify DNS button triggers verification and updates status badge to Verified
    fireEvent.click(screen.getByRole('button', { name: 'Verify DNS' }))
    await waitFor(() => {
      expect(verifyDomain).toHaveBeenCalledWith('res_coffee_01')
      expect(screen.getByText('Verified')).toBeTruthy()
      expect(onResourceUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          custom_domain_status: 'verified'
        })
      )
    })
  })

  it('renders calm empty state when resource has zero visits', async () => {
    const emptyAnalytics: ResourceAnalytics = {
      resource_id: 'res_coffee_01',
      days: 7,
      summary: {
        total_views: 0,
        unique_visitors: 0,
        search_appearances: 0,
        domain_hits: 0,
        agent_calls: 0,
        human_views: 0,
        bot_views: 0,
        anonymous_views: 0,
        last_24h_views: 0
      },
      daily: [{ date: '2026-12-09', views: 0, search_appearances: 0, invocations: 0 }],
      recent_events: []
    }

    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          {...LISTING_ONLY}
          initialResource={{
            ...SAMPLE_RESOURCE,
            custom_domain: null,
            custom_domain_status: 'none'
          }}
          isOwner
          initialSection="activity"
          getResourceAnalytics={vi.fn().mockResolvedValue(emptyAnalytics)}
        />
      </I18nProvider>
    )

    await waitFor(() => {
      expect(
        screen.getByText(
          'No visits yet — share your Knotport address or custom domain to start tracking visits.'
        )
      ).toBeTruthy()
    })
    openSection('Access & terms')
    expect(screen.getByRole('button', { name: 'Add custom domain' })).toBeTruthy()
  })

  it('displays unified Content/Service taxonomy and enabled Skill/MCP/Web interfaces and never shows Database', async () => {
    const emptyAnalytics: ResourceAnalytics = {
      resource_id: 'res_skill_01',
      days: 7,
      summary: {
        total_views: 0,
        unique_visitors: 0,
        search_appearances: 0,
        domain_hits: 0,
        agent_calls: 0,
        human_views: 0,
        bot_views: 0,
        anonymous_views: 0,
        last_24h_views: 0
      },
      daily: [],
      recent_events: []
    }

    const { unmount } = render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          {...LISTING_ONLY}
          initialResource={{
            ...SAMPLE_RESOURCE,
            resource_id: 'res_skill_01',
            resource_kind: 'bot_capability',
            tags: [
              'kp:cat:service',
              'kp:type:skill_mcp',
              'kp:iface:skill',
              'kp:iface:mcp',
              'kp:iface:web'
            ]
          }}
          isOwner
          getResourceAnalytics={vi.fn().mockResolvedValue(emptyAnalytics)}
        />
      </I18nProvider>
    )

    expect(
      document.querySelector('[data-inspector-taxonomy="service:skill_mcp"]')?.textContent
    ).toBe('Service · Skill & MCP')
    expect(document.querySelector('[data-inspector-interface="skill"]')?.textContent).toBe('Skill')
    expect(document.querySelector('[data-inspector-interface="mcp"]')?.textContent).toBe('MCP')
    expect(document.querySelector('[data-inspector-interface="web"]')?.textContent).toBe('Web')
    expect(document.body.textContent ?? '').not.toMatch(/database/i)
    unmount()

    // Legacy `database` resource resolves cleanly to Service · Skill & MCP with MCP + Checkout & Orders.
    render(
      <I18nProvider>
        <UcpResourceInspectorDialog
          open
          {...LISTING_ONLY}
          initialResource={SAMPLE_RESOURCE}
          isOwner
          getResourceAnalytics={vi.fn().mockResolvedValue(emptyAnalytics)}
        />
      </I18nProvider>
    )

    expect(
      document.querySelector('[data-inspector-taxonomy="service:skill_mcp"]')?.textContent
    ).toBe('Service · Skill & MCP')
    expect(document.querySelector('[data-inspector-interface="mcp"]')?.textContent).toBe('MCP')
    expect(document.body.textContent ?? '').not.toMatch(/database/i)
  })
})
