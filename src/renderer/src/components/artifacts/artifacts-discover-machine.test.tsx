// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import {
  ArtifactsDiscoverTab,
  buildDiscoverParams,
  DISCOVER_PAGE_SIZE,
  matchesDiscoverFilters
} from './ArtifactsDiscoverTab'
import { DEFAULT_DISCOVER_FILTERS } from './ArtifactsDiscoverFilters'

const handoff = vi.hoisted(() => ({ start: vi.fn().mockResolvedValue({ mode: 'bot_chat' }) }))
vi.mock('../ucp/ucp-bot-handoff', () => ({ startBotWithNetworkResource: handoff.start }))

afterEach(() => {
  cleanup()
  handoff.start.mockClear()
})

function artifactItem(overrides: Partial<DiscoveryItem> = {}): DiscoveryItem {
  return {
    resource_id: 'res_pdf',
    canonical_uri: 'knotport://owner/pdf-tools',
    https_url: 'https://knotport.com/@owner/pdf-tools',
    ucp_profile_url: 'https://knotport.com/@owner/pdf-tools/.well-known/ucp',
    owner_display_name: 'owner',
    resource_kind: 'document_collection',
    title: 'PDF tools',
    summary: '',
    category: null,
    tags: [],
    capabilities: [],
    transports: [],
    currency: null,
    host_online: false,
    latest_version_label: '1.1.0',
    latest_manifest_digest: '3f9a1c0b2d4e'.padEnd(64, '7'),
    artifact_kinds: ['wasm'],
    interface_transports: ['download'],
    input_schema_hash: 'c'.repeat(64),
    output_schema_hash: null,
    risk_tier: 'R2',
    risk_facts: {
      network_egress: false,
      filesystem: false,
      side_effects: false,
      sandbox_required: true
    },
    ...overrides
  }
}

function renderTab(items: DiscoveryItem[]) {
  const discover = vi.fn().mockResolvedValue(items)
  render(
    <I18nProvider>
      <ArtifactsDiscoverTab
        signedIn
        refreshSignal={0}
        onOpenShareLink={vi.fn()}
        onOpenPublish={vi.fn()}
        onAskBot={vi.fn()}
        discoverResources={discover}
      />
    </I18nProvider>
  )
  return discover
}

describe('Discover machine-first cards', () => {
  it('leads with kind, id, version, digest, transports and the risk and I/O line', async () => {
    renderTab([artifactItem()])
    await waitFor(() => expect(document.querySelector('[data-discover-artifact]')).toBeTruthy())
    const card = document.querySelector<HTMLElement>('[data-discover-artifact="pdf-tools"]')!
    expect(card.textContent).toContain('@1.1.0')
    expect(card.querySelector('[data-discover-digest]')?.textContent).toBe('sha256:3f9a1c0b2d4e')
    expect(card.querySelector('[data-discover-kind="wasm"]')?.textContent).toBe('WASM')
    expect(card.querySelector('[data-discover-transport="download"]')?.textContent).toBe('Download')
    const risk = card.querySelector('[data-discover-risk-line="R2"]')?.textContent ?? ''
    expect(risk).toContain('R2 · Runs sandboxed, declares no access')
    expect(risk).toContain('In sha256:cccccccccccc')
    // Nothing to negotiate without a UCP offer.
    expect(card.querySelector('[data-discover-negotiate]')).toBeNull()
  })

  it('briefs the Bot with the machine facts, and asks for a draft when negotiating', async () => {
    renderTab([artifactItem({ capabilities: ['dev.ucp.shopping.checkout'] })])
    await waitFor(() => expect(document.querySelector('[data-discover-artifact]')).toBeTruthy())
    const card = document.querySelector<HTMLElement>('[data-discover-artifact="pdf-tools"]')!
    fireEvent.click(within(card).getByRole('button', { name: 'Ask my Bot' }))
    expect(handoff.start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        uri: 'knotport://owner/pdf-tools',
        artifact: 'pdf-tools · wasm · @1.1.0 · sha256:3f9a1c0b2d4e · R2',
        intent: 'help'
      })
    )
    fireEvent.click(within(card).getByRole('button', { name: 'Negotiate' }))
    expect(handoff.start).toHaveBeenLastCalledWith(expect.objectContaining({ intent: 'negotiate' }))
  })

  it('keeps the listing row for a page or store', async () => {
    renderTab([
      artifactItem({ latest_version_label: null, artifact_kinds: [], title: 'Coffee store' })
    ])
    await waitFor(() => expect(screen.getByText('Coffee store')).toBeTruthy())
    expect(document.querySelector('[data-discover-artifact]')).toBeNull()
  })

  it('sends the machine filters to the search and applies them to what comes back', () => {
    const filters = {
      ...DEFAULT_DISCOVER_FILTERS,
      artifactKind: 'wasm' as const,
      transport: 'mcp' as const,
      maxRisk: 'R1' as const
    }
    expect(buildDiscoverParams('pdf', filters, 0)).toEqual({
      limit: DISCOVER_PAGE_SIZE,
      offset: 0,
      q: 'pdf',
      artifactKind: 'wasm',
      transport: 'mcp',
      maxRiskTier: 'R1'
    })
    expect(matchesDiscoverFilters(artifactItem(), { ...filters, transport: null })).toBe(false)
    expect(
      matchesDiscoverFilters(artifactItem(), { ...filters, transport: null, maxRisk: 'R2' })
    ).toBe(true)
    expect(
      matchesDiscoverFilters(artifactItem({ risk_tier: null }), {
        ...DEFAULT_DISCOVER_FILTERS,
        maxRisk: 'R3'
      })
    ).toBe(false)
    expect(
      matchesDiscoverFilters(artifactItem(), { ...DEFAULT_DISCOVER_FILTERS, transport: 'mcp' })
    ).toBe(false)
  })
})
