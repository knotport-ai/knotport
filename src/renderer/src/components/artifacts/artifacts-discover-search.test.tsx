// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { emitNetworkAccessChangedWindowEvent } from '@/lib/network-access-changed-window-event'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import type { UcpDiscoverRpcParams } from '../ucp/ucp-rpc'
import { ArtifactsDiscoverTab } from './ArtifactsDiscoverTab'
import ArtifactsPage from './ArtifactsPage'
import { DISCOVER_PAGE_SIZE } from './discover-search-params'

function item(name: string): DiscoveryItem {
  return {
    resource_id: `disc_${name}`,
    canonical_uri: `knotport://u/123456789/${name}`,
    https_url: `https://knotport.com/u/123456789/${name}`,
    ucp_profile_url: `https://knotport.com/u/123456789/${name}/.well-known/ucp`,
    owner_display_name: 'rin',
    resource_kind: 'service',
    title: name,
    summary: '',
    category: 'service',
    tags: ['kp:cat:service', 'kp:type:store'],
    capabilities: [],
    transports: [],
    currency: 'USD',
    host_online: true
  }
}

const fullPage = (name: string): DiscoveryItem[] =>
  Array.from({ length: DISCOVER_PAGE_SIZE }, (_, index) => item(`${name}-${index}`))

/** Each request waits until the test answers it, in any order. */
function heldRequests() {
  const requests: {
    params: UcpDiscoverRpcParams | undefined
    answer: (items: DiscoveryItem[]) => Promise<void>
    fail: () => Promise<void>
  }[] = []
  const discover = (params?: UcpDiscoverRpcParams): Promise<DiscoveryItem[]> =>
    new Promise((resolve, reject) => {
      requests.push({
        params,
        answer: (items) => act(async () => resolve(items)),
        fail: () => act(async () => reject(new Error('offline')))
      })
    })
  return { discover, requests }
}

const signIn = (userId: string | null, activeOrgId = 'home'): void =>
  act(() =>
    useAppStore.setState({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the page reads only the state and the ids that name the account.
      knotportProfileAuthStatus: (userId === null
        ? { activeProfileId: 'profile', state: 'local' }
        : {
            activeProfileId: 'profile',
            state: 'connected',
            cloud: { userId, activeOrgId }
          }) as never
    })
  )

const searchField = (): HTMLInputElement => screen.getByRole('searchbox')
const loadMore = (): HTMLButtonElement | null =>
  document.querySelector<HTMLButtonElement>('[data-artifacts-discover-more]')
const waiting = (): HTMLElement | null =>
  screen.queryByRole('status', { name: 'Searching Knotport Network…' })
const nothingFound = (): Element | null => document.querySelector('[data-artifacts-discover-empty]')
const refreshBusy = (): boolean =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh' }).disabled

/** Enter searches at once, past the pause that waits for more typing. */
function searchFor(words: string): void {
  fireEvent.change(searchField(), { target: { value: words } })
  fireEvent.keyDown(searchField(), { key: 'Enter' })
}

beforeEach(() => signIn('ada'))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

describe('Discover belongs to the account that searched', () => {
  function openPage() {
    const held = heldRequests()
    render(
      <I18nProvider>
        <TooltipProvider>
          <ArtifactsPage
            discoverResources={held.discover}
            listResources={async () => []}
            listArtifacts={async () => ({ status: 'ok', value: { artifacts: [] } })}
            listSkillShares={async () => ({ status: 'ok', value: [] })}
          />
        </TooltipProvider>
      </I18nProvider>
    )
    return held.requests
  }

  it('starts over when another account signs in directly', async () => {
    const requests = openPage()
    await requests[0].answer([item('for-ada')])
    searchFor('private words')
    expect(requests[1].params?.q).toBe('private words')

    signIn('ben')
    expect(screen.queryByText('for-ada')).toBeNull()
    expect(searchField().value).toBe('')
    expect(waiting()).toBeTruthy()
    expect(requests).toHaveLength(3)
    expect(requests[2].params?.q).toBeUndefined()

    // What the first account asked for comes too late to be shown to the second.
    await requests[1].answer([item('late-for-ada')])
    expect(screen.queryByText('late-for-ada')).toBeNull()
    expect(waiting()).toBeTruthy()
    expect(refreshBusy()).toBe(true)

    await requests[2].answer([item('for-ben')])
    expect(screen.getByText('for-ben')).toBeTruthy()
    expect(refreshBusy()).toBe(false)
  })

  it('starts over when the same person moves to another organization', async () => {
    const requests = openPage()
    await requests[0].answer([item('for-home')])
    signIn('ada', 'work')
    expect(screen.queryByText('for-home')).toBeNull()
    await requests[1].answer([item('for-work')])
    expect(screen.getByText('for-work')).toBeTruthy()
  })

  it('starts over when the same person signs in again without being seen signed out', async () => {
    const requests = openPage()
    await requests[0].answer([item('before')])
    searchFor('private words')

    act(() => emitNetworkAccessChangedWindowEvent(LOCAL_EXECUTION_HOST_ID, true))
    expect(document.querySelector('[data-artifacts-discover-gate]')).toBeNull()
    expect(screen.queryByText('before')).toBeNull()
    expect(searchField().value).toBe('')
    expect(waiting()).toBeTruthy()
    expect(requests).toHaveLength(3)
    expect(requests[2].params?.q).toBeUndefined()

    await requests[1].answer([item('late')])
    expect(screen.queryByText('late')).toBeNull()
    expect(refreshBusy()).toBe(true)
    await requests[2].answer([item('after')])
    expect(screen.getByText('after')).toBeTruthy()
    expect(refreshBusy()).toBe(false)
  })

  it('drops a page that was still loading for the account before', async () => {
    const requests = openPage()
    await requests[0].answer(fullPage('ada'))
    fireEvent.click(loadMore()!)
    signIn('ben')
    await requests[2].answer([item('for-ben')])
    await requests[1].answer([item('more-for-ada')])
    expect(screen.queryByText('more-for-ada')).toBeNull()
    expect(screen.getByText('for-ben')).toBeTruthy()
  })

  it.each([
    ['another account', 'ben'],
    ['the same account', 'ada']
  ])('keeps nothing from before a sign-out for %s', async (_who, next) => {
    const requests = openPage()
    await requests[0].answer([item('before')])
    searchFor('private words')

    signIn(null)
    expect(document.querySelector('[data-artifacts-discover-gate]')).toBeTruthy()
    await requests[1].answer([item('late')])
    expect(screen.queryByText('late')).toBeNull()

    signIn(next)
    expect(screen.queryByText('before')).toBeNull()
    expect(screen.queryByText('late')).toBeNull()
    expect(searchField().value).toBe('')
    expect(waiting()).toBeTruthy()
    await requests[2].answer([item('after')])
    expect(screen.getByText('after')).toBeTruthy()
    expect(refreshBusy()).toBe(false)
  })
})

describe('Discover pages through the search it shows', () => {
  function openTab() {
    const held = heldRequests()
    const onLoadingChange = vi.fn<(loading: boolean) => void>()
    const tab = (refreshSignal: number, accountIdentity = 'ada'): React.JSX.Element => (
      <I18nProvider>
        <ArtifactsDiscoverTab
          accountIdentity={accountIdentity}
          refreshSignal={refreshSignal}
          onOpenShareLink={vi.fn()}
          onOpenPublish={vi.fn()}
          onAskBot={vi.fn()}
          discoverResources={held.discover}
          onLoadingChange={onLoadingChange}
        />
      </I18nProvider>
    )
    const view = render(tab(0))
    return {
      requests: held.requests,
      busy: () => onLoadingChange.mock.lastCall?.[0],
      refresh: () => view.rerender(tab(1)),
      signInAs: (accountIdentity: string) => view.rerender(tab(0, accountIdentity)),
      close: () => view.unmount()
    }
  }

  it('starts over for another account without relying on the page around it', async () => {
    const { requests, busy, signInAs } = openTab()
    await requests[0].answer(fullPage('for-ada'))
    searchFor('private words')
    signInAs('ben')
    expect(screen.queryByText('for-ada-0')).toBeNull()
    expect(searchField().value).toBe('')
    await requests[1].answer([item('late-for-ada')])
    expect(screen.queryByText('late-for-ada')).toBeNull()
    expect(busy()).toBe(true)
    expect(requests[2].params?.q).toBeUndefined()
    await requests[2].answer([item('for-ben')])
    expect(screen.getByText('for-ben')).toBeTruthy()
    expect(busy()).toBe(false)
  })

  it('cannot load more of the old list while a new search is on its way', async () => {
    const { requests, busy } = openTab()
    await requests[0].answer(fullPage('first'))
    expect(busy()).toBe(false)

    searchFor('second')
    expect(busy()).toBe(true)
    expect(screen.getByText('first-0')).toBeTruthy()
    expect(loadMore()?.disabled).toBe(true)
    fireEvent.click(loadMore()!)
    expect(requests).toHaveLength(2)

    await requests[1].answer(fullPage('second'))
    expect(screen.queryByText('first-0')).toBeNull()
    expect(screen.getByText('second-0')).toBeTruthy()
    expect(busy()).toBe(false)

    fireEvent.click(loadMore()!)
    expect(requests[2].params).toMatchObject({ q: 'second', offset: DISCOVER_PAGE_SIZE })
    await requests[2].answer([item('second-last')])
    expect(screen.getByText('second-0')).toBeTruthy()
    expect(screen.getByText('second-last')).toBeTruthy()
    expect(loadMore()).toBeNull()
  })

  it.each(['answers', 'fails'] as const)(
    'ends the search cleanly when a page asked for before it %s late',
    async (outcome) => {
      const complain = vi.spyOn(toast, 'error')
      const { requests, busy } = openTab()
      await requests[0].answer(fullPage('first'))
      fireEvent.click(loadMore()!)
      expect(loadMore()?.getAttribute('aria-busy')).toBe('true')

      searchFor('second')
      expect(loadMore()?.getAttribute('aria-busy')).toBeNull()
      await (outcome === 'answers' ? requests[1].answer([item('first-more')]) : requests[1].fail())
      expect(screen.queryByText('first-more')).toBeNull()
      expect(complain).not.toHaveBeenCalled()
      expect(busy()).toBe(true)

      await requests[2].answer(fullPage('second'))
      expect(busy()).toBe(false)
      expect(screen.queryByText('first-0')).toBeNull()
      expect(screen.queryByText('first-more')).toBeNull()
      expect(loadMore()?.disabled).toBe(false)
    }
  )

  it('continues the listed search while other words are still being typed', async () => {
    const { requests } = openTab()
    await requests[0].answer(fullPage('first'))
    fireEvent.change(searchField(), { target: { value: 'sec' } })
    fireEvent.click(loadMore()!)
    expect(requests[1].params).toEqual({ limit: DISCOVER_PAGE_SIZE, offset: DISCOVER_PAGE_SIZE })
  })

  it('reports itself idle when it closes or a refresh overtakes a search', async () => {
    const { requests, busy, refresh, close } = openTab()
    refresh()
    expect(busy()).toBe(true)
    await requests[1].answer([item('newer')])
    expect(busy()).toBe(false)
    await requests[0].answer([item('older')])
    expect(screen.getByText('newer')).toBeTruthy()
    expect(screen.queryByText('older')).toBeNull()

    searchFor('again')
    expect(busy()).toBe(true)
    close()
    expect(busy()).toBe(false)
  })

  it('says that nothing matches only once this search has said so', async () => {
    const { requests } = openTab()
    await requests[0].answer([item('store')])
    fireEvent.click(document.querySelector('[data-discover-filter="content"]')!)
    expect(screen.queryByText('store')).toBeNull()
    expect(nothingFound()).toBeNull()
    expect(waiting()).toBeTruthy()
    await requests[1].answer([])
    expect(nothingFound()).toBeTruthy()
    expect(waiting()).toBeNull()
  })

  it('keeps a failure on screen while it is tried again', async () => {
    const { requests, busy } = openTab()
    await requests[0].fail()
    expect(busy()).toBe(false)
    const retry = screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' })
    fireEvent.click(retry)
    expect(retry.isConnected).toBe(true)
    expect(retry.getAttribute('aria-busy')).toBe('true')
    await requests[1].answer([item('found')])
    expect(retry.isConnected).toBe(false)
    expect(screen.getByText('found')).toBeTruthy()
    expect(busy()).toBe(false)
  })
})
