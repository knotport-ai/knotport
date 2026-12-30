// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { ArtifactsDiscoverTab } from './ArtifactsDiscoverTab'
import { DEFAULT_DISCOVER_FILTERS } from './ArtifactsDiscoverFilters'
import {
  buildDiscoverParams,
  DISCOVER_PAGE_SIZE,
  matchesDiscoverFilters
} from './discover-search-params'

const handoff = vi.hoisted(() => ({ start: vi.fn().mockResolvedValue({ mode: 'bot_chat' }) }))
vi.mock('../ucp/ucp-bot-handoff', () => ({ startBotWithNetworkResource: handoff.start }))
const grants = vi.hoisted(() => ({
  shareResolve: vi.fn(),
  openNegotiation: vi.fn(),
  connect: vi.fn()
}))
vi.mock('../ucp/grants/network-grant-rpc', () => ({ networkGrantRpc: grants }))

afterEach(() => {
  cleanup()
  handoff.start.mockClear()
  Object.values(grants).forEach((fn) => fn.mockReset())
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
        accountIdentity="acct_me"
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
    const input = card.querySelector('[data-discover-risk-fact="input"]')
    expect(input?.querySelector('dt')?.textContent).toBe('In')
    expect(input?.querySelector('dd')?.textContent).toBe('sha256:cccccccccccc')
    // A published version can always be negotiated on typed, zero-amount terms.
    expect(card.querySelector('[data-discover-negotiate]')).toBeTruthy()
  })

  it('keeps Negotiate off a listing that has neither a version nor a UCP offer', async () => {
    renderTab([artifactItem({ latest_version_label: null })])
    await waitFor(() => expect(document.querySelector('[data-discover-artifact]')).toBeTruthy())
    expect(document.querySelector('[data-discover-negotiate]')).toBeNull()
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
    grants.shareResolve.mockResolvedValue({
      resource_id: 'res_pdf',
      governance_mode: 'ask_every_time',
      caller_can_auto_connect: false,
      active_grant_id: null
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Negotiate' }))
    // Negotiate opens the typed terms form; the Bot can still take it from there.
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Free · $0')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Let my Bot negotiate' }))
    expect(handoff.start).toHaveBeenLastCalledWith(expect.objectContaining({ intent: 'negotiate' }))
  })

  it('opens zero-amount terms for the listed version and waits for the owner', async () => {
    renderTab([artifactItem()])
    await waitFor(() => expect(document.querySelector('[data-discover-artifact]')).toBeTruthy())
    grants.shareResolve.mockResolvedValue({
      resource_id: 'res_pdf',
      governance_mode: 'ask_every_time',
      caller_can_auto_connect: false,
      active_grant_id: null
    })
    grants.openNegotiation.mockResolvedValue({
      created: true,
      negotiation: { state: 'awaiting_signoff', grant_id: null, terms_sha256: 'ab'.repeat(32) }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Negotiate' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Pull and invoke' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }))
    await waitFor(() => expect(dialog.querySelector('[data-negotiate-waiting]')).toBeTruthy())
    expect(grants.openNegotiation).toHaveBeenCalledWith('res_pdf', {
      versionRef: '1.1.0',
      accessMode: 'both',
      quotaRequestsPerDay: 100,
      quotaTotalRequests: null,
      durationSeconds: 86_400,
      dataRetention: 'unspecified',
      priceMinor: 0
    })
    expect(grants.connect).not.toHaveBeenCalled()
  })

  it('connects at once when the owner policy issues the grant', async () => {
    renderTab([artifactItem()])
    await waitFor(() => expect(document.querySelector('[data-discover-artifact]')).toBeTruthy())
    grants.shareResolve.mockResolvedValue({
      resource_id: 'res_pdf',
      governance_mode: 'auto_within_policy',
      caller_can_auto_connect: true,
      active_grant_id: null
    })
    grants.openNegotiation.mockResolvedValue({
      created: true,
      negotiation: { state: 'grant_issued', grant_id: 'grant_1', terms_sha256: 'cd'.repeat(32) }
    })
    grants.connect.mockResolvedValue({ grant: {}, installation: null, runtimeBinding: true })
    fireEvent.click(screen.getByRole('button', { name: 'Negotiate' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(grants.connect).toHaveBeenCalledWith('grant_1'))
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
