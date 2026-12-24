// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab, makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { BrowserFilePreviewPopup } from '@/components/browser-pane/file-popup/BrowserFilePreviewPopup'
import { useBrowserFilePreview } from '@/components/browser-pane/file-popup/browser-file-preview'
import { SharedFileAttachment } from '@/components/conversations/files/ChatDocumentAttachments'
import { BotItemAttachments } from '@/components/bots/items/BotItemAttachments'
import { activateFileExplorerNode } from '@/components/right-sidebar/file-explorer/mutations/useFileExplorerHandlers'
import { NativeChatTextAttachments } from '../../media/text/NativeChatTextAttachments'
import { NativeChatLinkProviders } from './NativeChatLinkProviders'
import { useNativeChatLinkActions } from './use-native-chat-link-actions'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { useRef } from 'react'
import {
  openNativeChatEditDraft,
  readNativeChatComposerDraft
} from '../../drafts/native-chat-composer-draft-store'
import {
  readNativeChatViewMemory,
  releaseNativeChatViewTabs,
  writeNativeChatViewMemory
} from '../../pane/ownership/native-chat-view-memory'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: false
}))
const stat = vi.fn()
const readFile = vi.fn()
const openFilePath = vi.fn()
const openInFileManager = vi.fn()

vi.mock('@/components/editor/editor-lazy-views', () => ({
  ImageViewer: () => <p>PDF page</p>,
  CsvViewer: () => <p>CSV data</p>
}))

const FOLDER = makeFolderWorkspace({
  id: 'release-bot',
  folderPath: '/workspace/release-bot',
  executionHostId: 'local'
})
const WT = folderWorkspaceKey(FOLDER.id)
const GROUP = 'release-bot-main'
const CHAT = 'release-bot-home'
const state = useAppStore.getState
const group = () => state().groupsByWorktree[WT][0]!
const tabs = () => state().unifiedTabsByWorktree[WT]
const view = { tabId: CHAT, worktreeId: WT, conversation: 'local:release-bot-session' }
const scrollKey = 'reading-position:transcript'
const position = { messageId: 'review-notes', offset: 36 }

const context = {
  worktreeId: WT,
  worktreePath: FOLDER.folderPath,
  runtimeEnvironmentId: null,
  sourceTabId: CHAT
}
const archive = '/tmp/fixture-package.zip'
const scope = 'agent-session:attachment-preview'

function TestSurface({
  path,
  source
}: {
  path: string
  source: 'item' | 'chat' | 'inline' | 'files'
}) {
  const root = useRef<HTMLDivElement>(null)
  const links = useNativeChatLinkActions(context, root, { sessionId: 'review', isVisible: true })
  return (
    <div ref={root}>
      <textarea aria-label="Draft" defaultValue="Review the attachment" />
      <NativeChatLinkProviders links={links}>
        {source === 'item' ? <BotItemAttachments paths={[path]} images={[]} /> : null}
        {source === 'chat' ? (
          <NativeChatTextAttachments content={`@${path}`} structured renderText={() => null} />
        ) : null}
        {source === 'inline' ? (
          <a
            href={createNativeChatFileHref(path)}
            onClick={(event) => links.onLinkClick?.(event, createNativeChatFileHref(path))}
          >
            Inline file
          </a>
        ) : null}
        {source === 'files' ? (
          <button
            type="button"
            onClick={() =>
              void activateFileExplorerNode({
                node: {
                  name: path.split('/').at(-1)!,
                  path,
                  relativePath: path,
                  depth: 0,
                  isDirectory: false,
                  operationOwner: { kind: 'local' }
                },
                activeWorktreeId: WT,
                openFile: state().openFile,
                toggleDir: vi.fn(),
                loadDir: vi.fn(),
                statPath: vi.fn(),
                markPathAsDirectory: vi.fn(),
                setSelectedPath: vi.fn()
              })
            }
          >
            File row
          </button>
        ) : null}
      </NativeChatLinkProviders>
      <BrowserFilePreviewPopup />
    </div>
  )
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WT,
    folderWorkspaces: [FOLDER],
    layoutByWorktree: { [WT]: { type: 'leaf', groupId: GROUP } },
    groupsByWorktree: {
      [WT]: [makeTabGroup({ id: GROUP, worktreeId: WT, activeTabId: CHAT, tabOrder: [CHAT] })]
    },
    activeGroupIdByWorktree: { [WT]: GROUP },
    unifiedTabsByWorktree: {
      [WT]: [
        makeStructuredChatTab({
          id: CHAT,
          entityId: 'release-bot-session',
          worktreeId: WT,
          groupId: GROUP,
          executionHostId: 'local'
        })
      ]
    }
  })
  vi.resetAllMocks()
  stat.mockResolvedValue({ size: 60, isDirectory: false, mtime: 1 })
  readFile.mockResolvedValue({ content: '# Preview', isBinary: false })
  openFilePath.mockResolvedValue(true)
  openInFileManager.mockResolvedValue({ ok: true })
  vi.stubGlobal('api', { fs: { stat, readFile }, shell: { openFilePath, openInFileManager } })
  useBrowserFilePreview.setState({ file: null })
})

afterEach(() => {
  cleanup()
  releaseNativeChatViewTabs([CHAT])
  vi.unstubAllGlobals()
})

describe('Desktop chat file preview', () => {
  describe.each(['item', 'chat', 'inline', 'files'] as const)('%s activation', (source) => {
    it.each(['review.pdf', 'report.html', 'notes.md', 'data.csv'])(
      'previews %s without changing tabs, draft or transcript position',
      async (name) => {
        const path = source === 'files' ? `${FOLDER.folderPath}/${name}` : `/tmp/${name}`
        openNativeChatEditDraft(scope, { text: 'Review the attachment', images: [] })
        writeNativeChatViewMemory(view, scrollKey, position, 16)
        render(<TestSurface path={path} source={source} />)
        const link =
          source === 'item'
            ? screen.getByRole('link', { name })
            : source === 'inline'
              ? screen.getByRole('link', { name: 'Inline file' })
              : source === 'files'
                ? screen.getByRole('button', { name: 'File row' })
                : screen.getByRole('button', { name: /Preview attachment/ })
        const draft = screen.getByRole('textbox', { name: 'Draft' })
        draft.focus()
        fireEvent.click(link)
        const dialog = await screen.findByRole('dialog', { name })
        await waitFor(() =>
          expect(readFile).toHaveBeenCalledWith(expect.objectContaining({ filePath: path }))
        )
        expect(tabs().map((tab) => tab.id)).toEqual([CHAT])
        expect(group().activeTabId).toBe(CHAT)

        if (source === 'item' || source === 'files') {
          fireEvent.keyDown(dialog, { key: 'Escape' })
        } else {
          fireEvent.click(screen.getByRole('button', { name: 'Close' }))
        }
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        await waitFor(() => expect(document.activeElement).toBe(draft))
        expect(draft).toHaveProperty('value', 'Review the attachment')
        expect(readNativeChatComposerDraft(scope)?.text).toBe('Review the attachment')
        expect(readNativeChatViewMemory(view, scrollKey)).toEqual(position)
      }
    )
  })

  it('shows a ZIP fallback with the local file actions and never reads the archive', async () => {
    render(<TestSurface source="item" path={archive} />)
    fireEvent.click(screen.getByRole('link', { name: 'fixture-package.zip' }))
    await screen.findByText('Preview is unavailable for this file type.')
    fireEvent.click(screen.getByRole('button', { name: 'Open in default app' }))
    fireEvent.click(screen.getByRole('button', { name: /Reveal|Containing Folder/ }))
    expect(openFilePath).toHaveBeenCalledWith(archive, 'local')
    expect(openInFileManager).toHaveBeenCalledWith(archive, 'local')
    expect(readFile).not.toHaveBeenCalled()
    expect(tabs().map((tab) => tab.id)).toEqual([CHAT])
  })

  it('previews a shared conversation document and keeps downloading explicit', async () => {
    const sharedDocument = {
      kind: 'document' as const,
      fileId: 'file-id',
      revisionId: 'revision-id',
      name: 'report.html'
    }
    const revision = {
      spaceId: 'space-id',
      fileId: sharedDocument.fileId,
      revisionId: sharedDocument.revisionId
    }
    const preview = vi
      .fn()
      .mockResolvedValue({ ok: true, value: { filePath: '/tmp/shared/report.html' } })
    const download = vi.fn().mockResolvedValue({ ok: true, value: { saved: true } })
    vi.stubGlobal('api', {
      fs: { stat, readFile },
      collaboration: { files: { preview, download } }
    })
    render(
      <>
        <SharedFileAttachment
          layout="standalone"
          tone="peer"
          spaceId={revision.spaceId}
          document={sharedDocument}
        />
        <BrowserFilePreviewPopup />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'report.html' }))
    await screen.findByTitle('HTML preview')
    expect(preview).toHaveBeenCalledWith(revision)
    expect(download).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(download).toHaveBeenCalledWith({ ...revision, name: 'report.html' })
    expect(tabs().map((tab) => tab.id)).toEqual([CHAT])
  })

  it('handles a deleted file and reloads the same preview when it is restored', async () => {
    stat.mockRejectedValueOnce(new Error('ENOENT'))
    render(<TestSurface source="inline" path="/tmp/notes.md" />)
    fireEvent.click(screen.getByRole('link', { name: 'Inline file' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This file is missing or could not be read.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await screen.findByRole('heading', { name: 'Preview' })
    expect(group().activeTabId).toBe(CHAT)
  })
})
