// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nProvider } from '@/i18n/I18nProvider'
import { emitNetworkAccessChangedWindowEvent } from '@/lib/network-access-changed-window-event'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  leaveNetworkSignIn,
  pairBrowserWith,
  signInHere,
  streamFrom
} from '@/components/ucp/grants/network-sign-in.test-fixture'
import { useAppStore } from '@/store'
import type { DiscoveryItem, NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  addExternalArtifactLink,
  detectExternalLinkProvider,
  EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY
} from './external-artifact-links'
import ArtifactsPage, { type ArtifactsPageProps } from './ArtifactsPage'

function makeResource(overrides: Partial<NetworkResource> = {}): NetworkResource {
  return {
    resource_id: 'res_01',
    owner_kind: 'account',
    owner_account_id: 'acct_01',
    owner_conversation_id: null,
    resource_slug: 'ceramic-studio',
    resource_kind: 'website',
    title: 'Ceramic Studio Site',
    summary: 'Handmade stoneware showcase',
    category: null,
    tags: [],
    assigned_bot_ids: [],
    visibility_tier: 'public_discoverable',
    transact_tier: 'authenticated_knotport',
    settlement_policy: 'owner_approval',
    auto_accept_max_amount: null,
    currency: 'USD',
    payment_mode: 'test_mock',
    catalog_edge_cache_enabled: false,
    status: 'active',
    version: 1,
    canonical_uri: 'knotport://shu/ceramic-studio',
    https_url: 'https://knotport.com/u/shu/ceramic-studio',
    published_at: '2026-12-08T00:00:00.000Z',
    ...overrides
  }
}

function makeDiscoveryItem(overrides: Partial<DiscoveryItem> = {}): DiscoveryItem {
  return {
    resource_id: 'disc_01',
    canonical_uri: 'knotport://maya/espresso-guide',
    https_url: 'https://knotport.com/u/maya/espresso-guide',
    ucp_profile_url: 'https://knotport.com/u/maya/espresso-guide/.well-known/ucp',
    owner_display_name: 'maya',
    resource_kind: 'document_collection',
    title: 'Espresso Dial-In Dataset',
    summary: 'Extraction logs and roast profiles',
    category: 'coffee',
    tags: ['espresso'],
    capabilities: [],
    transports: ['rest'],
    currency: 'USD',
    host_online: true,
    ...overrides
  }
}

function renderPage(props: ArtifactsPageProps = {}) {
  return render(
    <I18nProvider>
      <TooltipProvider>
        <ArtifactsPage
          listArtifacts={async () => ({ status: 'ok', value: { artifacts: [] } })}
          listSkillShares={async () => ({ status: 'ok', value: [] })}
          {...props}
        />
      </TooltipProvider>
    </I18nProvider>
  )
}

beforeEach(() => {
  window.localStorage.removeItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY)
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

afterEach(() => {
  cleanup()
  leaveNetworkSignIn()
  window.localStorage.removeItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY)
})

describe('detectExternalLinkProvider', () => {
  it('identifies OpenAI, Claude, GitHub, and generic web URLs and rejects invalid URLs', () => {
    expect(detectExternalLinkProvider('https://chatgpt.com/share/abc-123')).toBe('openai')
    expect(detectExternalLinkProvider('https://chat.openai.com/share/def-456')).toBe('openai')
    expect(detectExternalLinkProvider('https://platform.openai.com/docs')).toBe('openai')
    expect(detectExternalLinkProvider('https://claude.ai/share/xyz-789')).toBe('claude')
    expect(detectExternalLinkProvider('https://my-app.claude.site/demo')).toBe('claude')
    expect(detectExternalLinkProvider('https://www.anthropic.com/news')).toBe('claude')
    expect(detectExternalLinkProvider('https://github.com/knotport/app')).toBe('github')
    expect(detectExternalLinkProvider('https://gist.github.com/shu/1234')).toBe('github')
    expect(detectExternalLinkProvider('https://example.org/notes')).toBe('web')
    expect(detectExternalLinkProvider('javascript:alert(1)')).toBeNull()
    expect(detectExternalLinkProvider('not a url')).toBeNull()
    expect(detectExternalLinkProvider('')).toBeNull()
  })
})

describe('ArtifactsPage unified with Knotport Network', () => {
  it('renders the plain Network title without a header icon, defaults to Discover tab first, and switches to My published', async () => {
    const discoverMock = vi.fn().mockResolvedValue([makeDiscoveryItem()])
    const listResources = vi.fn().mockResolvedValue([makeResource()])

    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile_cloud',
        state: 'connected',
        configured: true,
        persistence: 'encrypted',
        cloud: {
          cloudProfileId: 'cloud_01',
          userId: 'user_01',
          displayName: 'Shu',
          email: 'shu@example.com',
          linkedAt: Date.now()
        }
      }
    })

    renderPage({ listResources, discoverResources: discoverMock })

    const heading = screen.getByRole('heading', { name: 'Network' })
    expect(heading).toBeTruthy()
    expect(heading.textContent).toBe('Network')
    expect(heading.querySelector('svg')).toBeNull()

    const tabs = screen.getAllByRole('tab')
    expect(tabs[0]?.textContent).toBe('Discover')
    expect(tabs[1]?.textContent).toContain('My published')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false')

    await waitFor(() => {
      expect(screen.getByText('Espresso Dial-In Dataset')).toBeTruthy()
      expect(tabs[1]?.querySelector('[data-artifacts-mine-count]')?.textContent).toBe('1')
    })
    expect(screen.getByPlaceholderText('Search by title, tag, or custom domain…')).toBeTruthy()

    fireEvent.mouseDown(tabs[1]!, { button: 0 })
    fireEvent.click(tabs[1]!)

    await waitFor(() => {
      expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
      expect(screen.getByText('Ceramic Studio Site')).toBeTruthy()
    })
  })

  it('keeps the Network header structure and tablist stable when switching tabs by placing the count inside the My published tab', async () => {
    const discoverMock = vi.fn().mockResolvedValue([])
    const listResources = vi.fn().mockResolvedValue([])

    renderPage({ listResources, discoverResources: discoverMock })

    const header = document.querySelector<HTMLElement>('[data-rail-page-header]')
    expect(header).not.toBeNull()

    const heading = screen.getByRole('heading', { name: 'Network' })
    const tablist = screen.getByRole('tablist')
    const [discoverTab, mineTab] = screen.getAllByRole('tab')

    const headerLeftChildrenSnapshot = (): string[] =>
      Array.from(heading.parentElement?.children ?? []).map((el) => el.tagName)
    const headerActionLabelsSnapshot = (): string[] =>
      Array.from(header?.lastElementChild?.querySelectorAll('button') ?? []).map(
        (btn) => btn.getAttribute('aria-label') ?? ''
      )

    await waitFor(() => {
      expect(listResources).toHaveBeenCalledTimes(1)
    })

    // Discover active: no header count pill between Network heading and tablist; count is inside My published tab.
    expect(header?.querySelector('[data-rail-page-count]')).toBeNull()
    expect(heading.nextElementSibling?.contains(tablist)).toBe(true)
    expect(mineTab?.querySelector('[data-artifacts-mine-count]')?.textContent).toBe('0')
    const initialLeftStructure = headerLeftChildrenSnapshot()
    const initialActions = headerActionLabelsSnapshot()

    // Switch to My published: header left structure, tablist slot, count, and right actions stay identical.
    fireEvent.mouseDown(mineTab!, { button: 0 })
    fireEvent.click(mineTab!)
    await waitFor(() => {
      expect(mineTab?.getAttribute('aria-selected')).toBe('true')
    })

    expect(header?.querySelector('[data-rail-page-count]')).toBeNull()
    expect(heading.nextElementSibling?.contains(tablist)).toBe(true)
    expect(mineTab?.querySelector('[data-artifacts-mine-count]')?.textContent).toBe('0')
    expect(headerLeftChildrenSnapshot()).toEqual(initialLeftStructure)
    expect(headerActionLabelsSnapshot()).toEqual(initialActions)

    // Switch back to Discover: still identical.
    fireEvent.mouseDown(discoverTab!, { button: 0 })
    fireEvent.click(discoverTab!)
    await waitFor(() => {
      expect(discoverTab?.getAttribute('aria-selected')).toBe('true')
    })

    expect(header?.querySelector('[data-rail-page-count]')).toBeNull()
    expect(heading.nextElementSibling?.contains(tablist)).toBe(true)
    expect(mineTab?.querySelector('[data-artifacts-mine-count]')?.textContent).toBe('0')
    expect(headerLeftChildrenSnapshot()).toEqual(initialLeftStructure)
    expect(headerActionLabelsSnapshot()).toEqual(initialActions)
  })

  it('starts over for another account on the same tab, and drops what was still read of the last one', async () => {
    const reads: ((found: NetworkResource[]) => void)[] = []
    const listResources = vi.fn(
      () => new Promise<NetworkResource[]>((resolve) => reads.push(resolve))
    )
    await signInHere('user_a')
    renderPage({ initialTab: 'mine', listResources, discoverResources: async () => [] })
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0]!([makeResource()]))
    expect(screen.getByText('Ceramic Studio Site')).toBeTruthy()

    await signInHere('user_b')
    expect(screen.queryByText('Ceramic Studio Site')).toBeNull()
    expect(screen.getAllByRole('tab')[1]?.getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(reads).toHaveLength(2))

    // Back to the first one before the second one's list has come.
    await signInHere('user_a')
    await waitFor(() => expect(reads).toHaveLength(3))
    await act(async () => reads[2]!([]))
    await act(async () => reads[1]!([makeResource({ title: 'Somebody else’s site' })]))
    expect(screen.queryByText('Somebody else’s site')).toBeNull()

    // The same account signing in again leaves the page, and what is being written on it, alone.
    await act(async () => emitNetworkAccessChangedWindowEvent('local', true))
    expect(reads).toHaveLength(3)
  })

  it('starts over in a browser when its server says that the sign-in is another one', async () => {
    pairBrowserWith('server-1')
    const listResources = vi.fn().mockResolvedValue([makeResource()])
    renderPage({ initialTab: 'mine', listResources, discoverResources: async () => [] })
    expect(await screen.findByText('Ceramic Studio Site')).toBeTruthy()
    listResources.mockReturnValue(new Promise(() => {}))
    await act(async () => emitNetworkAccessChangedWindowEvent('runtime:server-1', true))
    expect(screen.queryByText('Ceramic Studio Site')).toBeNull()
    expect(listResources).toHaveBeenCalledTimes(2)
  })

  it('shows a browser the account its server went over to while they were not connected', async () => {
    pairBrowserWith('server-1')
    const connected = await streamFrom('server-1')
    await connected('new')
    let published = makeResource()
    const listResources = vi.fn(async () => [published])
    renderPage({ initialTab: 'mine', listResources, discoverResources: async () => [] })
    expect(await screen.findByText('Ceramic Studio Site')).toBeTruthy()

    published = makeResource({ title: 'The next account’s site' })
    await connected('again')
    expect(screen.queryByText('Ceramic Studio Site')).toBeNull()
    expect(await screen.findByText('The next account’s site')).toBeTruthy()
    expect(listResources).toHaveBeenCalledTimes(2)
  })

  it('renders both Knotport Network resources and external links with zero error banner when offline/signed out', async () => {
    addExternalArtifactLink({
      title: 'Prompt Engineering Notes',
      url: 'https://chatgpt.com/share/prompt-notes',
      summary: 'Shared ChatGPT thread'
    })

    const failingList = vi.fn().mockRejectedValue(new Error('offline'))
    renderPage({ initialTab: 'mine', listResources: failingList })

    await waitFor(() => {
      expect(screen.getByText('Prompt Engineering Notes')).toBeTruthy()
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/Could not load artifacts/i)).toBeNull()
    expect(document.querySelector('[data-artifact-provider="openai"]')?.textContent).toContain(
      'OpenAI'
    )

    cleanup()

    const listResources = vi.fn().mockResolvedValue([makeResource()])
    renderPage({ initialTab: 'mine', listResources })

    await waitFor(() => {
      expect(screen.getByText('Ceramic Studio Site')).toBeTruthy()
      expect(screen.getByText('Prompt Engineering Notes')).toBeTruthy()
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('adds a Claude share link through ShareExternalLinkDialog and displays its Claude badge', async () => {
    renderPage({ initialTab: 'mine', listResources: vi.fn().mockResolvedValue([]) })

    fireEvent.click(screen.getByRole('button', { name: 'Share link' }))

    const urlInput = screen.getByLabelText('Share link URL')
    fireEvent.change(urlInput, {
      target: { value: 'https://claude.ai/public/artifacts/design-system' }
    })

    expect(document.querySelector('[data-external-provider-badge="claude"]')?.textContent).toBe(
      'Claude'
    )

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Design System Artifact' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save link' }))

    await waitFor(() => {
      expect(screen.getByText('Design System Artifact')).toBeTruthy()
    })
    expect(document.querySelector('[data-artifact-provider="claude"]')?.textContent).toContain(
      'Claude'
    )
  })

  it('sends a valid UUID client_operation_id when ShareExternalLinkDialog also publishes to Knotport Network', async () => {
    const publishMock = vi.fn().mockResolvedValue({
      resource: makeResource({
        resource_id: 'res_ext_uuid_01',
        resource_slug: 'design-system-artifact',
        title: 'Design System Artifact',
        visibility_tier: 'unlisted_link'
      }),
      binding: null
    })
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile_cloud',
        state: 'connected',
        configured: true,
        persistence: 'encrypted',
        cloud: {
          cloudProfileId: 'cloud_01',
          userId: 'user_01',
          displayName: 'Shu',
          email: 'shu@example.com',
          linkedAt: Date.now()
        }
      }
    })

    renderPage({
      initialTab: 'mine',
      listResources: vi.fn().mockResolvedValue([]),
      publishResource: publishMock
    })

    fireEvent.click(screen.getByRole('button', { name: 'Share link' }))
    fireEvent.change(screen.getByLabelText('Share link URL'), {
      target: { value: 'https://claude.ai/public/artifacts/design-system' }
    })
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Design System Artifact' }
    })
    fireEvent.click(screen.getByRole('switch', { name: /Also publish to Knotport Network/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Save & publish' }))

    await waitFor(() => {
      expect(publishMock).toHaveBeenCalledWith(
        expect.objectContaining({
          client_operation_id: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          ),
          owner_kind: 'account',
          title: 'Design System Artifact'
        })
      )
    })
  })

  it('gates Discover behind Knotport sign-in while offering external link sharing, and queries discoverResources when signed in', async () => {
    const discoverMock = vi.fn().mockResolvedValue([makeDiscoveryItem()])
    const openSettingsPage = vi.fn()
    const connect = vi.fn(async () => null)
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile_local',
        state: 'local',
        configured: true,
        persistence: 'none'
      },
      openSettingsPage,
      connectCurrentKnotportProfile: connect
    })

    renderPage({
      initialTab: 'discover',
      listResources: vi.fn().mockResolvedValue([]),
      discoverResources: discoverMock
    })

    expect(document.querySelector('[data-artifacts-discover-gate]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in or create account' })).toBeTruthy()
    expect(screen.getByText('Google, Apple, GitHub or email')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Share an OpenAI or Claude link' })).toBeTruthy()
    expect(discoverMock).not.toHaveBeenCalled()

    // Sign-in starts right here instead of detouring through Settings.
    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    expect(connect).toHaveBeenCalledTimes(1)
    expect(openSettingsPage).not.toHaveBeenCalled()

    cleanup()

    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile_cloud',
        state: 'connected',
        configured: true,
        persistence: 'encrypted',
        cloud: {
          cloudProfileId: 'cloud_01',
          userId: 'user_01',
          displayName: 'Shu',
          email: 'shu@example.com',
          linkedAt: Date.now()
        }
      }
    })

    renderPage({
      initialTab: 'discover',
      listResources: vi.fn().mockResolvedValue([]),
      discoverResources: discoverMock
    })

    await waitFor(() => {
      expect(discoverMock).toHaveBeenCalledWith({ limit: 30, offset: 0 })
      expect(screen.getByText('Espresso Dial-In Dataset')).toBeTruthy()
    })
    expect(screen.getByText('@maya')).toBeTruthy()
  })

  it('sanitizes raw UCP/RPC errors in Discover UI and never exposes internal method names', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      useAppStore.setState({
        knotportProfileAuthStatus: {
          activeProfileId: 'profile_cloud',
          state: 'connected',
          configured: true,
          persistence: 'encrypted',
          cloud: {
            cloudProfileId: 'cloud_01',
            userId: 'user_01',
            displayName: 'Shu',
            email: 'shu@example.com',
            linkedAt: Date.now()
          }
        }
      })

      const failingDiscover = vi
        .fn()
        .mockRejectedValue(new Error('Unknown method: ucp.resources.discover'))

      renderPage({
        initialTab: 'discover',
        listResources: vi.fn().mockResolvedValue([]),
        discoverResources: failingDiscover
      })

      await waitFor(() => {
        expect(
          screen.getByText("Couldn't load Knotport Network right now. Please try again.")
        ).toBeTruthy()
      })
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
      expect(document.body.textContent ?? '').not.toMatch(/ucp|unknown method/i)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('filters Discover and My published by Content vs Services and subtypes with Skill/MCP chips and zero Database pill', async () => {
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile_cloud',
        state: 'connected',
        configured: true,
        persistence: 'encrypted',
        cloud: {
          cloudProfileId: 'cloud_01',
          userId: 'user_01',
          displayName: 'Shu',
          email: 'shu@example.com',
          linkedAt: Date.now()
        }
      }
    })

    const discoveredItems: DiscoveryItem[] = [
      makeDiscoveryItem({
        resource_id: 'disc_doc',
        resource_kind: 'document_collection',
        title: 'Studio Handbook',
        tags: ['kp:cat:content', 'kp:type:docs']
      }),
      makeDiscoveryItem({
        resource_id: 'disc_store',
        canonical_uri: 'knotport://maya/ceramic-shop',
        https_url: 'https://knotport.com/u/maya/ceramic-shop',
        ucp_profile_url: 'https://knotport.com/u/maya/ceramic-shop/.well-known/ucp',
        resource_kind: 'service',
        title: 'Ceramic Shop',
        tags: ['kp:cat:service', 'kp:type:store', 'kp:iface:ucp', 'kp:iface:mcp', 'kp:iface:skill']
      }),
      makeDiscoveryItem({
        resource_id: 'disc_legacy_db',
        canonical_uri: 'knotport://maya/legacy-inventory',
        https_url: 'https://knotport.com/u/maya/legacy-inventory',
        ucp_profile_url: 'https://knotport.com/u/maya/legacy-inventory/.well-known/ucp',
        resource_kind: 'database',
        title: 'Legacy Inventory Tool',
        tags: []
      })
    ]

    const myResources: NetworkResource[] = [
      makeResource({
        resource_id: 'res_page',
        resource_kind: 'website',
        title: 'Landing Page',
        tags: ['kp:cat:content', 'kp:type:page']
      }),
      makeResource({
        resource_id: 'res_skill',
        resource_slug: 'deploy-skill',
        resource_kind: 'bot_capability',
        title: 'Deploy Workflow Skill',
        tags: ['kp:cat:service', 'kp:type:skill_mcp', 'kp:iface:skill', 'kp:iface:mcp']
      })
    ]

    const discover = vi.fn().mockResolvedValue(discoveredItems)
    renderPage({
      initialTab: 'discover',
      discoverResources: discover,
      listResources: vi.fn().mockResolvedValue(myResources)
    })

    await waitFor(() => {
      expect(screen.getByText('Studio Handbook')).toBeTruthy()
      expect(screen.getByText('Ceramic Shop')).toBeTruthy()
      expect(screen.getByText('Legacy Inventory Tool')).toBeTruthy()
    })

    // Zero "Database" filter pill or card label anywhere.
    expect(document.body.textContent ?? '').not.toMatch(/database/i)

    // Service card displays quiet Skill and MCP chips.
    const storeRow = document.querySelector('[data-discover-resource-id="disc_store"]')!
    expect(storeRow.querySelector('[data-discover-interface="skill"]')?.textContent).toBe('Skill')
    expect(storeRow.querySelector('[data-discover-interface="mcp"]')?.textContent).toBe('MCP')

    // Filter Discover by Services -> hides Content doc, keeps Store and legacy database (resolved to Skill & MCP).
    fireEvent.click(document.querySelector('[data-discover-filter="service"]')!)
    expect(screen.queryByText('Studio Handbook')).toBeNull()
    await waitFor(() => {
      expect(discover).toHaveBeenLastCalledWith({ limit: 30, offset: 0, category: 'service' })
    })
    expect(screen.getByText('Ceramic Shop')).toBeTruthy()
    expect(screen.getByText('Legacy Inventory Tool')).toBeTruthy()

    // Narrow to Skill & MCP subtype -> shows legacy database item cleanly under Skill & MCP.
    fireEvent.click(document.querySelector('[data-discover-subtype-filter="skill_mcp"]')!)
    expect(screen.queryByText('Ceramic Shop')).toBeNull()
    await waitFor(() => {
      expect(discover).toHaveBeenLastCalledWith({
        limit: 30,
        offset: 0,
        category: 'service',
        tag: 'kp:type:skill_mcp'
      })
    })
    expect(screen.getByText('Legacy Inventory Tool')).toBeTruthy()

    // Switch to My published and filter by Services.
    const [, mineTab] = screen.getAllByRole('tab')
    fireEvent.mouseDown(mineTab!, { button: 0 })
    fireEvent.click(mineTab!)

    await waitFor(() => {
      expect(screen.getByText('Landing Page')).toBeTruthy()
      expect(screen.getByText('Deploy Workflow Skill')).toBeTruthy()
    })

    fireEvent.click(document.querySelector('[data-my-filter="service"]')!)
    expect(screen.queryByText('Landing Page')).toBeNull()
    expect(screen.getByText('Deploy Workflow Skill')).toBeTruthy()
    const skillRow = document.querySelector('[data-resource-subtype="skill_mcp"]')!
    expect(skillRow.querySelector('[data-resource-interface="skill"]')?.textContent).toBe('Skill')
    expect(skillRow.querySelector('[data-resource-interface="mcp"]')?.textContent).toBe('MCP')
  })
})
