import { afterEach, describe, expect, it } from 'vitest'
import type { BrowserPage } from '../../../../../../shared/browser/workspaces/browser-workspace-types'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { useAppStore } from '../../../../store/index'
import { browserPageVetoesGuestEviction } from './browser-guest-eviction-veto'
import { isBrowserPagePinned } from './browser-page-pinned'

function makeBrowserPage(id: string, workspaceId: string, worktreeId: string): BrowserPage {
  return {
    id,
    workspaceId,
    worktreeId,
    url: 'https://example.test',
    title: 'Example',
    faviconUrl: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 1
  }
}

function makeUnifiedTab(
  id: string,
  worktreeId: string,
  contentType: Tab['contentType'],
  entityId: string,
  isPinned: boolean
): Tab {
  return {
    id,
    entityId,
    groupId: 'group-1',
    worktreeId,
    createdAt: 1,
    contentType,
    label: id,
    customLabel: null,
    color: null,
    sortOrder: 0,
    isPinned,
    isPreview: false
  }
}

describe('browserPageVetoesGuestEviction pinned lookup', () => {
  const initialState = useAppStore.getState()

  afterEach(() => {
    useAppStore.setState(initialState, true)
  })

  it('vetoes eviction when the owning unified tab is pinned and allows unpinned tabs', () => {
    useAppStore.setState({
      browserAudiblePageIds: {},
      browserPagesByWorkspace: {
        'ws-pinned': [makeBrowserPage('page-pinned', 'ws-pinned', 'wt-1')],
        'ws-normal': [makeBrowserPage('page-normal', 'ws-normal', 'wt-1')]
      },
      unifiedTabsByWorktree: {
        'wt-1': [
          makeUnifiedTab('tab-1', 'wt-1', 'browser', 'ws-pinned', true),
          makeUnifiedTab('tab-2', 'wt-1', 'browser', 'ws-normal', false)
        ]
      }
    })

    expect(isBrowserPagePinned('page-pinned')).toBe(true)
    expect(isBrowserPagePinned('page-normal')).toBe(false)
    expect(browserPageVetoesGuestEviction('page-pinned')).toBe(true)
    expect(browserPageVetoesGuestEviction('page-normal')).toBe(false)
  })

  it('resolves pinned status across multiple worktrees accurately', () => {
    useAppStore.setState({
      browserAudiblePageIds: {},
      browserPagesByWorkspace: {
        'ws-a': [makeBrowserPage('page-a', 'ws-a', 'wt-1')],
        'ws-b': [makeBrowserPage('page-b', 'ws-b', 'wt-2')],
        'ws-c': [makeBrowserPage('page-c', 'ws-c', 'wt-2')]
      },
      unifiedTabsByWorktree: {
        'wt-1': [makeUnifiedTab('tab-a', 'wt-1', 'browser', 'ws-a', false)],
        'wt-2': [
          makeUnifiedTab('tab-b', 'wt-2', 'browser', 'ws-b', true),
          makeUnifiedTab('tab-c', 'wt-2', 'terminal', 'ws-c', true)
        ]
      }
    })

    expect(isBrowserPagePinned('page-a')).toBe(false)
    expect(isBrowserPagePinned('page-b')).toBe(true)
    // Non-browser unified tabs with the same entityId must not mark a browser page pinned.
    expect(isBrowserPagePinned('page-c')).toBe(false)
    expect(browserPageVetoesGuestEviction('page-b')).toBe(true)
    expect(browserPageVetoesGuestEviction('page-a')).toBe(false)
  })
})
