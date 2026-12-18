import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { openPlannedFileBrowserLink } from '@/lib/browser/documents/file-preview-link-open'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import type { AppState } from '@/store/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { openTerminalHtmlFileInBrowser } from './terminal-file-link-browser-open'

vi.mock('@/lib/browser/documents/file-preview-link-open', () => ({
  openPlannedFileBrowserLink: vi.fn()
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: vi.fn()
}))

// "Knotport Browser" on a chat or terminal link to a local HTML page, e.g. a bot's bundled preview.
const WT = 'wt-html'
const PAGE =
  '/Users/demo/agent-session-attachments/40000000-0000-4000-9000-000000000000/preview.html'
const PAGE_URL =
  'file:///Users/demo/agent-session-attachments/40000000-0000-4000-9000-000000000000/preview.html'
const createBrowserTab = vi.fn<AppState['createBrowserTab']>()

beforeEach(() => {
  useAppStore.setState({ createBrowserTab })
})
afterEach(() => {
  vi.clearAllMocks()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

it('opens the page itself as a file:// tab in Knotport Browser, named by the file', async () => {
  const opened = openTerminalHtmlFileInBrowser({
    filePath: PAGE,
    worktreeId: WT,
    clientLocal: false,
    canOpenWithSystemDefault: true
  })
  await settle()

  expect(opened).toBe(true)
  expect(activateAndRevealWorkspace).toHaveBeenCalledWith(WT, { providesInitialSurface: true })
  expect(createBrowserTab).toHaveBeenCalledOnce()
  expect(createBrowserTab).toHaveBeenCalledWith(WT, PAGE_URL, {
    title: 'preview.html',
    activate: true
  })
  expect(openPlannedFileBrowserLink).not.toHaveBeenCalled()
})

it('escapes a path the URL would otherwise cut short', async () => {
  openTerminalHtmlFileInBrowser({
    filePath: '/Users/demo/Toolbar review/preview #2.html',
    worktreeId: WT,
    clientLocal: false,
    canOpenWithSystemDefault: true
  })
  await settle()

  expect(createBrowserTab).toHaveBeenCalledWith(
    WT,
    'file:///Users/demo/Toolbar%20review/preview%20%232.html',
    { title: 'preview #2.html', activate: true }
  )
})

it('from a chat, plans the same file:// page beside the chat tab', async () => {
  vi.mocked(openPlannedFileBrowserLink).mockResolvedValue({
    status: 'opened',
    result: {
      worktreeId: WT,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      browserWorkspaceId: 'browser-1',
      browserPageId: 'page-1',
      unifiedTabId: 'tab-1',
      groupId: 'group-1'
    }
  })
  const linkContext = { linkIntent: null, isCurrentRequest: () => true }
  const onBrowserOpenFailure = vi.fn()
  openTerminalHtmlFileInBrowser({
    filePath: PAGE,
    worktreeId: WT,
    clientLocal: false,
    canOpenWithSystemDefault: true,
    linkContext,
    onBrowserOpenFailure
  })
  await settle()

  expect(openPlannedFileBrowserLink).toHaveBeenCalledOnce()
  const [, target, plan, context] = vi.mocked(openPlannedFileBrowserLink).mock.calls[0]!
  expect(target).toMatchObject({ filePath: PAGE, worktreeId: WT })
  expect(plan).toEqual({ status: 'browser-tab', url: PAGE_URL, title: 'preview.html' })
  expect(context).toBe(linkContext)
  expect(createBrowserTab).not.toHaveBeenCalled()
  expect(onBrowserOpenFailure).not.toHaveBeenCalled()
})

it('says so when Knotport Browser could not show the page', async () => {
  vi.mocked(openPlannedFileBrowserLink).mockResolvedValue({ status: 'failed' })
  const onBrowserOpenFailure = vi.fn()
  openTerminalHtmlFileInBrowser({
    filePath: PAGE,
    worktreeId: WT,
    clientLocal: false,
    canOpenWithSystemDefault: true,
    linkContext: { linkIntent: null, isCurrentRequest: () => true },
    onBrowserOpenFailure
  })
  await settle()

  expect(onBrowserOpenFailure).toHaveBeenCalledOnce()
})
