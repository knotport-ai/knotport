// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { I18nProvider } from '@/i18n/I18nProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { DiscoveryItem, NetworkResource } from '../../../../shared/ucp/ucp-wire'
import ArtifactsPage, { type ArtifactsPageProps } from './ArtifactsPage'
import { DISCOVER_PAGE_SIZE } from './discover-search-params'
import {
  addExternalArtifactLink,
  EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY
} from './external-artifact-links'

function item(index: number, overrides: Partial<DiscoveryItem> = {}): DiscoveryItem {
  return {
    resource_id: `disc_${index}`,
    canonical_uri: `knotport://u/123456789/item-${index}`,
    https_url: `https://knotport.com/u/123456789/item-${index}`,
    ucp_profile_url: `https://knotport.com/u/123456789/item-${index}/.well-known/ucp`,
    owner_display_name: 'rin',
    resource_kind: 'service',
    title: `Listing ${index}`,
    summary: '',
    category: 'service',
    tags: ['kp:cat:service', 'kp:type:store', 'kp:iface:ucp'],
    capabilities: ['dev.ucp.shopping.checkout'],
    transports: [],
    currency: 'USD',
    host_online: true,
    ...overrides
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial resource with only the fields the Network page reads.
const RESOURCE = {
  resource_id: 'res_mine',
  owner_kind: 'account',
  owner_account_id: 'acct_me',
  resource_slug: 'menu',
  resource_kind: 'document_collection',
  title: 'Weekly Menu',
  summary: '',
  tags: ['kp:cat:content', 'kp:type:docs'],
  visibility_tier: 'unlisted_link',
  transact_tier: 'authenticated_knotport',
  settlement_policy: 'owner_approval',
  currency: 'USD',
  status: 'active',
  canonical_uri: 'knotport://u/123456789/menu',
  updated_at: '2026-12-01T00:00:00Z'
} as unknown as NetworkResource

function renderPage(props: ArtifactsPageProps, confirm = vi.fn().mockResolvedValue(true)) {
  render(
    <I18nProvider>
      <TooltipProvider>
        <ConfirmationDialogContext.Provider value={confirm}>
          <ArtifactsPage
            listArtifacts={async () => ({ status: 'ok', value: { artifacts: [] } })}
            listSkillShares={async () => ({ status: 'ok', value: [] })}
            {...props}
          />
        </ConfirmationDialogContext.Provider>
      </TooltipProvider>
    </I18nProvider>
  )
  return confirm
}

beforeEach(() => {
  window.localStorage.removeItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY)
  useAppStore.setState({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ownership reads only the connected state and the cloud user id.
    knotportProfileAuthStatus: { state: 'connected', cloud: { userId: 'acct_me' } } as never
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.removeItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY)
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

describe('Discover', () => {
  it('pages through results and filters by a capability chip on the server', async () => {
    const firstPage = Array.from({ length: DISCOVER_PAGE_SIZE }, (_, index) => item(index))
    const discover = vi
      .fn()
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([item(DISCOVER_PAGE_SIZE)])
      .mockResolvedValue([item(1)])
    renderPage({ discoverResources: discover, listResources: vi.fn().mockResolvedValue([]) })

    await waitFor(() => expect(screen.getByText('Listing 0')).toBeTruthy())
    const row = document.querySelector('[data-discover-resource-id="disc_0"]')!
    expect(row.querySelector('[data-discover-interface="ucp"]')?.textContent).toBe('UCP')

    fireEvent.click(document.querySelector('[data-artifacts-discover-more]')!)
    await waitFor(() => expect(screen.getByText(`Listing ${DISCOVER_PAGE_SIZE}`)).toBeTruthy())
    expect(discover).toHaveBeenLastCalledWith({
      limit: DISCOVER_PAGE_SIZE,
      offset: DISCOVER_PAGE_SIZE
    })
    expect(document.querySelector('[data-artifacts-discover-more]')).toBeNull()

    fireEvent.click(row.querySelector('[data-ucp-capability="dev.ucp.shopping.checkout"]')!)
    await waitFor(() =>
      expect(discover).toHaveBeenLastCalledWith({
        limit: DISCOVER_PAGE_SIZE,
        offset: 0,
        capability: 'dev.ucp.shopping.checkout'
      })
    )
    expect(document.querySelector('[data-discover-capability-filter]')).toBeTruthy()
  })

  it('stands rows in for the first answer only, and never says "nothing found" before it', async () => {
    let answer: (items: DiscoveryItem[]) => void = () => {}
    const discover = vi.fn(
      () =>
        new Promise<DiscoveryItem[]>((resolve) => {
          answer = resolve
        })
    )
    renderPage({ discoverResources: discover, listResources: vi.fn().mockResolvedValue([]) })
    const waiting = { name: 'Searching Knotport Network…' }
    expect(screen.getByRole('status', waiting)).toBeTruthy()
    expect(document.querySelector('[data-artifacts-discover-empty]')).toBeNull()

    await act(async () => answer([item(1)]))
    expect(screen.queryByRole('status', waiting)).toBeNull()
    expect(screen.getByText('Listing 1')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(discover).toHaveBeenCalledTimes(2)
    // The results stay while the next answer is on its way.
    expect(screen.getByText('Listing 1')).toBeTruthy()
    expect(screen.queryByRole('status', waiting)).toBeNull()
    await act(async () => answer([]))
    expect(document.querySelector('[data-artifacts-discover-empty]')).toBeTruthy()
  })

  it('offers to publish or ask a Bot when nothing matches', async () => {
    renderPage({
      discoverResources: vi.fn().mockResolvedValue([]),
      listResources: vi.fn().mockResolvedValue([])
    })
    await waitFor(() =>
      expect(document.querySelector('[data-artifacts-discover-empty]')).toBeTruthy()
    )
    expect(screen.getByText('Publish something')).toBeTruthy()
    expect(screen.getByText('Ask a Bot')).toBeTruthy()
  })
})

describe('My published', () => {
  it('lists shared artifacts and Skills read-only beside Network resources', async () => {
    renderPage({
      initialTab: 'mine',
      discoverResources: vi.fn().mockResolvedValue([]),
      listResources: vi.fn().mockResolvedValue([RESOURCE]),
      listArtifacts: async () => ({
        status: 'ok',
        value: {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial artifact row with only the fields the aggregate reads.
          artifacts: [
            {
              artifact: {
                slug: 'notes',
                title: 'Launch notes',
                updatedAt: '2026-12-03T00:00:00Z',
                deletedAt: null
              },
              shareUrl: 'https://artifacts.knotport.test/notes'
            }
          ] as never
        }
      }),
      listSkillShares: async () => ({
        status: 'ok',
        value: [
          {
            id: 'share_1',
            url: 'https://skills.knotport.test/s/1',
            packageId: 'pkg_1',
            name: 'Release checklist',
            description: 'Steps',
            createdAt: '2026-12-02T00:00:00Z'
          }
        ]
      })
    })
    await waitFor(() => {
      expect(screen.getByText('Launch notes')).toBeTruthy()
      expect(screen.getByText('Release checklist')).toBeTruthy()
      expect(screen.getByText('Weekly Menu')).toBeTruthy()
    })
    expect(document.querySelector('[data-artifact-row-kind="artifact"]')).toBeTruthy()
    expect(document.querySelector('[data-artifact-row-kind="skill"]')).toBeTruthy()
    expect(document.querySelector('[data-artifacts-mine-count]')?.textContent).toBe('3')
  })

  it('says when Knotport Network could not be reached instead of looking empty', async () => {
    renderPage({
      initialTab: 'mine',
      discoverResources: vi.fn().mockResolvedValue([]),
      listResources: vi.fn().mockRejectedValue(new Error('offline'))
    })
    await waitFor(() => expect(document.querySelector('[data-artifacts-my-error]')).toBeTruthy())
    expect(screen.getByText(/Couldn’t load your published items/)).toBeTruthy()
  })

  it('asks before unpublishing and keeps the resource when the owner cancels', async () => {
    const archive = vi.fn().mockResolvedValue(RESOURCE)
    const confirm = renderPage(
      {
        initialTab: 'mine',
        discoverResources: vi.fn().mockResolvedValue([]),
        listResources: vi.fn().mockResolvedValue([RESOURCE]),
        archiveResource: archive
      },
      vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    )
    await waitFor(() => expect(screen.getByText('Weekly Menu')).toBeTruthy())
    const unpublish = screen.getByLabelText('Unpublish resource')
    fireEvent.click(unpublish)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(archive).not.toHaveBeenCalled()
    fireEvent.click(unpublish)
    await waitFor(() => expect(archive).toHaveBeenCalledWith('res_mine'))
    expect(confirm.mock.calls[1]?.[0]).toMatchObject({ confirmVariant: 'destructive' })
  })

  it('unpublishes the Network resource behind a saved link when the link is removed', async () => {
    const archive = vi.fn().mockResolvedValue(RESOURCE)
    addExternalArtifactLink({
      url: 'https://claude.ai/share/abc',
      title: 'Shared chat',
      publishedResourceId: 'res_linked'
    })
    renderPage({
      initialTab: 'mine',
      discoverResources: vi.fn().mockResolvedValue([]),
      listResources: vi.fn().mockResolvedValue([]),
      archiveResource: archive
    })
    await waitFor(() => expect(screen.getByText('Shared chat')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Remove link'))
    await waitFor(() => expect(archive).toHaveBeenCalledWith('res_linked'))
    await waitFor(() => expect(screen.queryByText('Shared chat')).toBeNull())
  })
})
