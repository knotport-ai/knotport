// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type {
  ArtifactVersion,
  ArtifactVersionSummary
} from '../../../../../shared/network/artifact-registry-wire'
import type { NetworkResource, ResourceAnalytics } from '../../../../../shared/ucp/ucp-wire'
import { UcpResourceInspectorDialog } from '../UcpResourceInspectorDialog'

afterEach(() => {
  cleanup()
})

const DIGEST = '3f9a1c0b2d4e'.padEnd(64, '7')

const RESOURCE: NetworkResource = {
  resource_id: 'res_pdf_tools',
  owner_kind: 'account',
  owner_account_id: 'acct_owner',
  owner_conversation_id: null,
  resource_slug: 'pdf-tools',
  resource_kind: 'document_collection',
  title: 'pdf-tools',
  summary: '',
  category: null,
  tags: [],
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
  canonical_uri: 'knotport://owner/pdf-tools',
  https_url: 'https://knotport.com/@owner/pdf-tools',
  ucp_profile_url: 'https://knotport.com/@owner/pdf-tools/.well-known/ucp',
  custom_domain: null,
  custom_domain_status: 'none',
  custom_domain_verification_token: null,
  custom_domain_verified_at: null,
  dns_target: null,
  view_count: 0,
  published_at: '2026-12-20T10:00:00Z'
}

const SUMMARIES: ArtifactVersionSummary[] = [
  {
    id: 'ver_2',
    version_label: '1.1.0',
    manifest_digest: DIGEST,
    risk_tier: 'R2',
    publication_state: 'published',
    created_at: '2026-12-20T10:00:00Z',
    deprecated_at: null
  },
  {
    id: 'ver_1',
    version_label: '1.0.0',
    manifest_digest: 'b'.repeat(64),
    risk_tier: 'R2',
    publication_state: 'deprecated',
    created_at: '2026-12-10T10:00:00Z',
    deprecated_at: '2026-12-20T10:00:00Z'
  }
]

const VERSION: ArtifactVersion = {
  ...SUMMARIES[0]!,
  resource_id: 'res_pdf_tools',
  envelope: {
    schema: 'com.knotport.artifact/1',
    artifact_id: 'pdf-tools',
    version_label: '1.1.0',
    artifact_kinds: ['wasm'],
    blobs: [
      {
        role: 'module',
        logical_path: 'pdf-tools.wasm',
        sha256: 'a'.repeat(64),
        media_type: 'application/wasm',
        byte_length: 2048
      }
    ],
    capabilities: [{ id: 'wasm.exports', operations: [{ id: 'merge_pdf' }, { id: 'split_pdf' }] }]
  },
  lens: null,
  risk_facts: {
    network_egress: false,
    filesystem: false,
    side_effects: false,
    sandbox_required: true
  },
  publisher_signature: null,
  blobs: []
}

const NO_ANALYTICS: ResourceAnalytics = {
  resource_id: 'res_pdf_tools',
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

function openSection(name: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
}

function renderInspector(isOwner: boolean, overrides: Record<string, unknown> = {}) {
  const deprecateVersion = vi.fn().mockResolvedValue({
    ...VERSION,
    publication_state: 'deprecated',
    deprecated_at: '2026-12-25T10:00:00Z'
  })
  const shareLinks = {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({
      token_id: 'tok_1',
      resource_id: 'res_pdf_tools',
      label: '',
      token: 'secret-token',
      share_uri: 'knotport://owner/pdf-tools?t=secret-token',
      share_https_url: 'https://knotport.com/@owner/pdf-tools?t=secret-token',
      can_read: true,
      can_negotiate: false,
      can_order: false,
      max_order_amount: null,
      max_uses: null,
      expires_at: null,
      created_at: '2026-12-25T10:00:00Z'
    }),
    revoke: vi.fn()
  }
  render(
    <I18nProvider>
      <UcpResourceInspectorDialog
        open
        initialResource={RESOURCE}
        isOwner={isOwner}
        listVersions={vi.fn().mockResolvedValue({ versions: SUMMARIES })}
        getVersion={vi.fn().mockResolvedValue(VERSION)}
        deprecateVersion={deprecateVersion}
        shareLinks={shareLinks}
        getResourceAnalytics={vi.fn().mockResolvedValue(NO_ANALYTICS)}
        {...overrides}
      />
    </I18nProvider>
  )
  return { deprecateVersion, shareLinks }
}

describe('Manifest Inspector sections', () => {
  it('shows five sections, the Lens on Overview and the canonical JSON on Contract', async () => {
    renderInspector(false)
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Contract',
      'Access & terms',
      'Versions',
      'Activity'
    ])
    await waitFor(() => expect(document.querySelector('[data-artifact-lens]')).toBeTruthy())
    expect(document.querySelector('[data-artifact-lens]')?.textContent).toContain('R2')

    openSection('Contract')
    expect(document.querySelector('[data-inspector-operation="merge_pdf"]')).toBeTruthy()
    expect(document.querySelector('[data-inspector-raw-manifest="closed"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Canonical JSON' }))
    const raw =
      document.querySelector('[data-inspector-raw-manifest="open"] pre')?.textContent ?? ''
    expect(JSON.parse(raw)).toMatchObject({
      schema: 'com.knotport.artifact/1',
      artifact_id: 'pdf-tools',
      publisher_signature: null
    })
    // Canonical order: keys sorted, so `artifact_id` comes before `schema`.
    expect(raw.indexOf('"artifact_id"')).toBeLessThan(raw.indexOf('"schema"'))
  })

  it('lists versions with digests and lets only the owner deprecate, after a confirm', async () => {
    const { deprecateVersion } = renderInspector(true)
    openSection('Versions')
    await waitFor(() =>
      expect(document.querySelector('[data-inspector-version="1.1.0"]')).toBeTruthy()
    )
    const current = document.querySelector<HTMLElement>('[data-inspector-version="1.1.0"]')!
    expect(current.textContent).toContain('sha256:3f9a1c0b2d4e')
    expect(document.querySelector('[data-inspector-deprecate="ver_1"]')).toBeNull()

    fireEvent.click(within(current).getByRole('button', { name: 'Deprecate' }))
    expect(deprecateVersion).not.toHaveBeenCalled()
    fireEvent.click(within(current).getByRole('button', { name: 'Deprecate 1.1.0' }))
    await waitFor(() => expect(deprecateVersion).toHaveBeenCalledWith('res_pdf_tools', 'ver_2'))
    await waitFor(() =>
      expect(current.querySelector('[data-inspector-version-state="deprecated"]')).toBeTruthy()
    )

    cleanup()
    renderInspector(false)
    openSection('Versions')
    await waitFor(() =>
      expect(document.querySelector('[data-inspector-version="1.1.0"]')).toBeTruthy()
    )
    expect(document.querySelector('[data-inspector-deprecate]')).toBeNull()
  })

  it('makes a share link for the owner and shows it once', async () => {
    const { shareLinks } = renderInspector(true)
    openSection('Access & terms')
    await waitFor(() => expect(shareLinks.list).toHaveBeenCalledWith('res_pdf_tools'))
    fireEvent.click(screen.getByRole('button', { name: 'New link' }))
    await waitFor(() =>
      expect(screen.getByText('https://knotport.com/@owner/pdf-tools?t=secret-token')).toBeTruthy()
    )
    expect(shareLinks.create).toHaveBeenCalledWith('res_pdf_tools', { canNegotiate: false })
  })

  it('shows a listing without versions as having no manifest', async () => {
    renderInspector(false, {
      listVersions: vi.fn().mockResolvedValue({ versions: [] })
    })
    openSection('Contract')
    await waitFor(() =>
      expect(screen.getByText(/This listing has no artifact manifest/)).toBeTruthy()
    )
    expect(document.querySelector('[data-artifact-lens]')).toBeNull()
  })
})
