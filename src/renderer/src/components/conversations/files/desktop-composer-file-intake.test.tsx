// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalog from '@/lib/bot-catalog'
import { APP_MENU_PASTE_EVENT } from '@/lib/clipboard/menu/app-menu-paste'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  ConversationIdSchema,
  type DirectConversationView,
  type GroupConversationView
} from '../../../../../shared/conversations/chat-view'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { ContactChat } from '../../people/ContactChat'
import type { ContactView } from '../../people/people-view-model'
import { PrivateModeChatPane } from '../../people/private-mode/PrivateModeChatPane'
import type { PrivateModeClient } from '../../people/private-mode/private-mode-rpc'
import type { PrivatePeerStatus } from '../../people/private-mode/private-mode-types'
import { UnifiedGroupChatView } from '../../bots/UnifiedGroupChat'
import { BotItemCommentBox } from '../../bots/items/BotItemCommentBox'
import { useNativeChatComposerAttachments } from '../../native-chat/attachments/chips/use-native-chat-composer-attachments'
import { makeNativeChatPaneFileDropHandlers } from '../../native-chat/attachments/intake/native-chat-pane-file-drop'
import { readClipboardPasteText } from '../../native-chat/paste/native-chat-clipboard-payload'
import { useNativeChatComposerPaste } from '../../native-chat/paste/use-native-chat-composer-paste'
import { clearNativeChatComposerDraftsForTests } from '../../native-chat/drafts/native-chat-draft-reset'
import { shouldPreferCopiedFilePaths } from './chat-file-intake'

const ME_ID = AccountIdSchema.parse('acct_self')
const PEER_ID = AccountIdSchema.parse('acct_chao')
const DIRECT_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const GROUP_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')

const CHAO: ContactView = {
  id: PEER_ID,
  name: 'CHAO',
  handle: '@chao',
  face: { kind: 'generated', seed: 'seed-chao' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const DIRECT_CONVERSATION: DirectConversationView = {
  id: DIRECT_CONV_ID,
  peerAccountId: PEER_ID,
  peerActive: true,
  botMembers: [],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  peerDeliveredSequence: 0,
  peerReadSequence: 0,
  readOutboxSequence: 0,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-20T00:00:00.000Z'
}

const GROUP: GroupConversationView = {
  id: GROUP_CONV_ID,
  kind: 'group',
  title: 'Relay Architecture',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: ME_ID,
      displayName: 'Me',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-20T00:00:00.000Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: PEER_ID,
      displayName: 'CHAO',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-20T00:00:00.000Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-20T00:00:00.000Z'
}

const mockDirectSend = vi.fn(async () => true)
const EMPTY_MESSAGES: never[] = []
const EMPTY_BOT_IDS: never[] = []
const mockDirectChatReturn = {
  conversation: DIRECT_CONVERSATION,
  messages: EMPTY_MESSAGES,
  reachable: true,
  registeredLocalBotIds: EMPTY_BOT_IDS,
  botDirectoryOff: false,
  botDirectoryBlock: null,
  previewEnrollment: null,
  loadingInitial: false,
  loadingEarlier: false,
  hasMore: false,
  hasOlderLoaded: false,
  error: null,
  send: mockDirectSend,
  retry: vi.fn(),
  discard: vi.fn(),
  loadEarlier: vi.fn(),
  trimOlderHistory: vi.fn()
}
const mockPrivateModeReturn = {
  enabled: false,
  peerPrivateActive: false,
  switchToPrivate: vi.fn(),
  headerProps: {
    enabled: false,
    activeTransport: 'stateless_relay' as const,
    trustState: 'TOFU_PINNED' as const,
    onToggle: vi.fn(),
    onOpenSafetyVerification: vi.fn()
  },
  paneProps: {}
}

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalog>()
  return {
    ...actual,
    useBots: () => EMPTY_BOT_IDS
  }
})

vi.mock('../../people/use-direct-chat', () => ({
  useDirectChat: () => mockDirectChatReturn
}))

vi.mock('../../people/private-mode/use-private-mode-chat', () => ({
  usePrivateModeChat: () => mockPrivateModeReturn
}))

function makePngFile(name = 'icon.png'): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: 'image/png'
  })
}

function makeDocFile(name: string, content = 'sample', type = ''): File {
  return new File([content], name, { type })
}

let handleCounter = 0

function makeCollaborationMock() {
  const stagePath = vi.fn(async ({ filePath }: { filePath: string }) => {
    const name = filePath.split(/[\\/]/).pop() ?? filePath
    if (name === 'MyFolder') {
      return { ok: false as const, error: { code: 'IS_DIRECTORY', status: 400 } }
    }
    handleCounter += 1
    return {
      ok: true as const,
      value: {
        selectionHandle: `00000000-0000-4000-8000-${String(handleCounter).padStart(12, '0')}`,
        name,
        sizeBytes: 1024,
        sha256: 'a'.repeat(64),
        mediaType: 'application/octet-stream'
      }
    }
  })
  const stageBytes = vi.fn(async ({ name }: { name: string; dataBase64: string }) => {
    handleCounter += 1
    return {
      ok: true as const,
      value: {
        selectionHandle: `00000000-0000-4000-8000-${String(handleCounter).padStart(12, '0')}`,
        name,
        sizeBytes: 512,
        sha256: 'b'.repeat(64),
        mediaType: 'application/octet-stream'
      }
    }
  })
  const capabilities = vi.fn(async () => ({
    ok: true as const,
    value: {
      version: 1 as const,
      spaces: true,
      files: true,
      documents: true,
      shares: true,
      activity: true
    }
  }))
  const ensureDirect = vi.fn(async () => ({
    ok: true as const,
    value: { spaceId: DIRECT_CONV_ID }
  }))
  const ensureGroup = vi.fn(async () => ({
    ok: true as const,
    value: { spaceId: GROUP_CONV_ID }
  }))
  const start = vi.fn(async () => ({
    ok: true as const,
    value: { uploadId: '0193a600-1122-7000-8abc-001122334499', expiresAt: '2026-12-21T00:00:00Z' }
  }))
  const upload = vi.fn(async () => ({ ok: true as const, value: { uploaded: true } }))
  const commit = vi.fn(async () => ({
    ok: true as const,
    value: {
      fileId: '0193a600-1122-7000-8abc-001122334488',
      name: 'Knotport-E2EE-Blind-Relay-Architecture.md',
      mediaType: 'text/markdown',
      latestRevision: {
        revisionId: '0193a600-1122-7000-8abc-001122334477',
        number: 1,
        baseRevisionId: null,
        sha256: 'a'.repeat(64),
        sizeBytes: 1024,
        createdAt: '2026-12-20T00:00:00Z',
        createdBy: { kind: 'person', id: ME_ID }
      },
      updatedAt: '2026-12-20T00:00:00Z'
    }
  }))
  return {
    capabilities,
    // The chats now read capabilities for `/doc`, which also follows their changes.
    onChanged: vi.fn(() => () => {}),
    spaces: { ensureDirect, ensureGroup },
    files: {
      select: vi.fn(),
      stagePath,
      stageBytes,
      start,
      upload,
      commit
    }
  }
}

function stubDesktopApi(overrides: {
  readClipboardPasteContent?: ReturnType<typeof vi.fn>
  performNativePaste?: ReturnType<typeof vi.fn>
  collaboration?: ReturnType<typeof makeCollaborationMock>
  getPathForFile?: (file: File) => string
  fsStat?: ReturnType<typeof vi.fn>
  fsReadFileChunk?: ReturnType<typeof vi.fn>
}) {
  const collaboration = overrides.collaboration ?? makeCollaborationMock()
  const performNativePaste = overrides.performNativePaste ?? vi.fn()
  const readClipboardPasteContent =
    overrides.readClipboardPasteContent ??
    vi.fn(async () => ({ text: '', filePaths: [], linkHtml: '', hasImage: false }))
  const fsStat =
    overrides.fsStat ??
    vi.fn(async () => ({ size: 8, isDirectory: false, mtime: 1_765_216_800_000 }))
  const fsReadFileChunk =
    overrides.fsReadFileChunk ??
    vi.fn(async () => ({
      contentBase64: btoa('# E2EE\n'),
      bytesRead: 7,
      eof: true
    }))

  const api = {
    collaboration,
    ui: {
      readClipboardPasteContent,
      performNativePaste,
      clipboardHasImage: vi.fn(async () => false),
      saveClipboardImageAsTempFile: vi.fn(async () => '/tmp/pasted.png')
    },
    fs: {
      getPathForFile: overrides.getPathForFile ?? (() => ''),
      stat: fsStat,
      readFileChunk: fsReadFileChunk
    }
  }
  vi.stubGlobal('api', api)
  return {
    api,
    collaboration,
    readClipboardPasteContent,
    performNativePaste,
    fsStat,
    fsReadFileChunk
  }
}

afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  mockDirectSend.mockClear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Finder file-URL vs icon-PNG disambiguation', () => {
  it('prefers real copied .md / .pdf / .zip / multi-file paths over Finder icon thumbnails', () => {
    // Finder puts filename in text/plain + file URL + icon PNG on macOS.
    expect(
      shouldPreferCopiedFilePaths(
        'Knotport-E2EE-Blind-Relay-Architecture.md',
        ['/Users/owner/Desktop/Knotport-E2EE-Blind-Relay-Architecture.md'],
        true,
        true
      )
    ).toBe(true)

    // Even if text/plain is empty, a non-image file path is NEVER a screenshot image.
    expect(
      shouldPreferCopiedFilePaths(
        '',
        ['/Users/owner/Desktop/Knotport-E2EE-Blind-Relay-Architecture.md'],
        true,
        true
      )
    ).toBe(true)
    expect(shouldPreferCopiedFilePaths('', ['/Users/owner/Docs/spec.pdf'], true, true)).toBe(true)
    expect(shouldPreferCopiedFilePaths('', ['/Users/owner/Docs/archive.zip'], true, true)).toBe(
      true
    )

    // Multiple copied image files are always real files.
    expect(
      shouldPreferCopiedFilePaths('', ['/Users/owner/a.png', '/Users/owner/b.png'], true, true)
    ).toBe(true)

    // Single macOS screenshot temp image with empty text & bitmap stays an image paste.
    expect(shouldPreferCopiedFilePaths('', ['/tmp/Screen Shot.png'], true, true)).toBe(false)

    // Arbitrary plain text is never mistaken for a copied file.
    expect(
      shouldPreferCopiedFilePaths(
        'Please review this paragraph',
        ['/Users/owner/Desktop/Knotport-E2EE-Blind-Relay-Architecture.md'],
        false,
        true
      )
    ).toBe(false)
  })
})

describe('People DM (ContactChat) file paste & full-pane drag-and-drop', () => {
  it('pastes copied Finder .md file via Cmd+V menu event without pasting filename text and disambiguates Finder icon PNG', async () => {
    const { collaboration, readClipboardPasteContent, performNativePaste } = stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: 'Knotport-E2EE-Blind-Relay-Architecture.md',
        filePaths: ['/Users/owner/Docs/Knotport-E2EE-Blind-Relay-Architecture.md'],
        linkHtml: '',
        hasImage: true
      }))
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChat chatKey="contact:chao:paste" accountId={ME_ID} person={CHAO} />
      </TooltipProvider>
    )

    const editor = screen.getByRole('textbox')
    editor.focus()

    // 1. Cmd+V via macOS Edit -> Paste menu event stages the real .md file chip.
    const menuEvent = new CustomEvent(APP_MENU_PASTE_EVENT, {
      detail: 'paste',
      cancelable: true
    })
    await act(async () => {
      window.dispatchEvent(menuEvent)
    })
    expect(menuEvent.defaultPrevented).toBe(true)
    expect(performNativePaste).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-staged-chat-document="Knotport-E2EE-Blind-Relay-Architecture.md"]'
        )
      ).not.toBeNull()
    })
    expect(collaboration.files.stagePath).toHaveBeenCalledWith({
      filePath: '/Users/owner/Docs/Knotport-E2EE-Blind-Relay-Architecture.md'
    })
    // No fake Finder icon PNG thumbnail was attached.
    expect(container.querySelectorAll('[data-chat-composer-attachment]')).toHaveLength(0)

    // 2. DOM paste carrying a Finder icon PNG + real native clipboard file attaches real .pdf, NOT icon PNG.
    readClipboardPasteContent.mockResolvedValueOnce({
      text: 'Q4-Spec.pdf',
      filePaths: ['/Users/owner/Docs/Q4-Spec.pdf'],
      linkHtml: '',
      hasImage: true
    })
    fireEvent.paste(editor, {
      clipboardData: {
        types: ['Files', 'text/plain'],
        files: [makePngFile('Q4-Spec.png')],
        items: [],
        getData: (type: string) => (type === 'text/plain' ? 'Q4-Spec.pdf' : '')
      }
    })
    await waitFor(() => {
      expect(container.querySelector('[data-staged-chat-document="Q4-Spec.pdf"]')).not.toBeNull()
    })
    expect(container.querySelectorAll('[data-chat-composer-attachment]')).toHaveLength(0)

    // 3. Plain text paste via Cmd+V falls back to native paste cleanly.
    readClipboardPasteContent.mockResolvedValueOnce({
      text: 'Hello CHAO!',
      filePaths: [],
      linkHtml: '',
      hasImage: false
    })
    const plainMenuEvent = new CustomEvent(APP_MENU_PASTE_EVENT, {
      detail: 'paste',
      cancelable: true
    })
    await act(async () => {
      window.dispatchEvent(plainMenuEvent)
    })
    await waitFor(() => {
      expect(performNativePaste).toHaveBeenCalledWith({ mode: 'paste' })
    })
  })

  it('shows flicker-free full-pane drop overlay across nested children, prevents default navigation, and stages multi-file drops', async () => {
    const mdFile = makeDocFile(
      'Knotport-E2EE-Blind-Relay-Architecture.md',
      '# Relay',
      'text/markdown'
    )
    const zipFile = makeDocFile('logs.zip', 'PK', 'application/zip')
    const imgFile = makePngFile('diagram.png')
    const { collaboration } = stubDesktopApi({
      getPathForFile: (file) =>
        file === mdFile
          ? '/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'
          : file === zipFile
            ? '/Users/owner/logs.zip'
            : ''
    })

    const { container } = render(
      <TooltipProvider>
        <ContactChat chatKey="contact:chao:drop" accountId={ME_ID} person={CHAO} />
      </TooltipProvider>
    )

    const paneRoot = container.querySelector('[data-contact-chat="acct_chao"]')!
    const dropSurface = paneRoot.firstElementChild as HTMLElement
    const editor = screen.getByRole('textbox')
    const dragTransfer = { types: ['Files'], dropEffect: 'none' }

    // Nested dragenter -> child dragenter -> parent dragleave must keep overlay mounted (zero flicker!).
    fireEvent.dragEnter(dropSurface, { dataTransfer: dragTransfer })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).not.toBeNull()
    expect(screen.getByText('Drop files to attach')).toBeTruthy()

    fireEvent.dragEnter(editor, { dataTransfer: dragTransfer })
    fireEvent.dragLeave(dropSurface, { dataTransfer: dragTransfer })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).not.toBeNull()

    // dragover must call preventDefault() and set dropEffect = 'copy'.
    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(dragOverEvent, 'dataTransfer', { value: dragTransfer })
    fireEvent(dropSurface, dragOverEvent)
    expect(dragOverEvent.defaultPrevented).toBe(true)
    expect(dragTransfer.dropEffect).toBe('copy')

    // Dropping .md + .zip + .png stages all three and dismisses overlay.
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { types: ['Files'], files: [mdFile, zipFile, imgFile], items: [] }
    })
    fireEvent(dropSurface, dropEvent)
    expect(dropEvent.defaultPrevented).toBe(true)
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).toBeNull()

    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-staged-chat-document="Knotport-E2EE-Blind-Relay-Architecture.md"]'
        )
      ).not.toBeNull()
      expect(container.querySelector('[data-staged-chat-document="logs.zip"]')).not.toBeNull()
      expect(container.querySelectorAll('[data-chat-composer-attachment]')).toHaveLength(1)
    })
    expect(collaboration.files.stagePath).toHaveBeenCalledWith({
      filePath: '/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'
    })
    expect(collaboration.files.stagePath).toHaveBeenCalledWith({
      filePath: '/Users/owner/logs.zip'
    })
  })
})

describe('Unified Group Chat file paste & full-pane drag-and-drop', () => {
  it('pastes copied Finder files via Cmd+V without pasting filename into textarea and drops multi-files cleanly', async () => {
    const { readClipboardPasteContent, collaboration } = stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: 'release-notes.md',
        filePaths: ['/Users/owner/release-notes.md'],
        linkHtml: '',
        hasImage: true
      }))
    })
    const onSend = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={ME_ID}
          messages={[]}
          localBots={[]}
          initialDraft="Existing draft"
          onSend={onSend}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )

    const textarea = container.querySelector('textarea')!
    textarea.focus()

    // Cmd+V stages release-notes.md and keeps existing draft untouched.
    const menuEvent = new CustomEvent(APP_MENU_PASTE_EVENT, { detail: 'paste', cancelable: true })
    await act(async () => {
      window.dispatchEvent(menuEvent)
    })
    expect(menuEvent.defaultPrevented).toBe(true)
    expect(readClipboardPasteContent).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(collaboration.files.stagePath).toHaveBeenCalledWith({
        filePath: '/Users/owner/release-notes.md'
      })
      expect(
        container.querySelector('[data-staged-chat-document="release-notes.md"]')
      ).not.toBeNull()
    })
    expect(textarea.value).toBe('Existing draft')

    // Full-pane drop stages a .pdf via bytes fallback when getPathForFile returns empty.
    const groupRoot = container.querySelector('[data-native-chat-root="true"]')!
    fireEvent.dragEnter(groupRoot, { dataTransfer: { types: ['Files'], dropEffect: 'none' } })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).not.toBeNull()

    const pdf = makeDocFile('design.pdf', '%PDF-1.4', 'application/pdf')
    fireEvent.drop(groupRoot, {
      dataTransfer: { types: ['Files'], files: [pdf], items: [] }
    })
    await waitFor(() => {
      expect(container.querySelector('[data-staged-chat-document="design.pdf"]')).not.toBeNull()
    })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).toBeNull()
  })
})

describe("the People and Group composer's `+`", () => {
  const direct = <ContactChat chatKey="contact:chao:pick" accountId={ME_ID} person={CHAO} />
  const group = (
    <UnifiedGroupChatView
      group={GROUP}
      accountId={ME_ID}
      messages={[]}
      localBots={[]}
      onSend={vi.fn(async () => true)}
      onRetry={vi.fn()}
      onDiscard={vi.fn()}
      onManageMembers={vi.fn()}
    />
  )
  it.each([
    ['People', direct],
    ['Group', group]
  ])('is the only attach button in %s and takes files and images alike', async (_name, chat) => {
    stubDesktopApi({})
    const { container } = render(<TooltipProvider>{chat}</TooltipProvider>)
    const input = container.querySelector<HTMLInputElement>('[data-chat-file-input]')!
    const opened = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }))
    expect(opened).toHaveBeenCalledOnce()
    expect(input.accept).toBe('')
    expect(input.multiple).toBe(true)

    fireEvent.change(input, {
      target: {
        files: [makeDocFile('design.pdf', '%PDF-1.4', 'application/pdf'), makePngFile('shot.png')]
      }
    })
    await waitFor(() => {
      expect(container.querySelector('[data-staged-chat-document="design.pdf"]')).not.toBeNull()
      expect(container.querySelectorAll('[data-chat-composer-attachment]')).toHaveLength(1)
    })
    // The document service answering must not bring a second attach button back.
    expect(screen.getAllByRole('button', { name: 'Attach file' })).toHaveLength(1)
  })
})

describe('Private Mode file paste & full-pane drag-and-drop', () => {
  it('stages pasted Finder .md file and dropped .zip file as chips and sends them encrypted on submit', async () => {
    stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: 'Knotport-E2EE-Blind-Relay-Architecture.md',
        filePaths: ['/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'],
        linkHtml: '',
        hasImage: false
      }))
    })
    const sendPrivateFile = vi.fn(async () => ({
      transferId: 'tx-1',
      totalChunks: 1,
      fileSha256: 'c'.repeat(64),
      activeTransport: 'stateless_relay' as const,
      delivered: true
    }))
    const client: PrivateModeClient = {
      getStatus: vi.fn(),
      listPrivateMessages: vi.fn(async () => []),
      sendPrivateMessage: vi.fn(),
      sendPrivateFile,
      getSafetyFingerprint: vi.fn(),
      verifyPeerKey: vi.fn()
    }
    const status: PrivatePeerStatus = {
      localEndpointId: 'person:acct_self:mac',
      peerEndpointId: 'person:acct_chao:mac',
      activeTransport: 'stateless_relay',
      trustState: 'TOFU_PINNED',
      pendingOutboxCount: 0
    }

    const { container } = render(
      <TooltipProvider>
        <PrivateModeChatPane
          person={CHAO}
          peerEndpointId="person:acct_chao:mac"
          status={status}
          client={client}
          initialMessages={[]}
          safetyDialogOpen={false}
          onSafetyDialogOpenChange={vi.fn()}
        />
      </TooltipProvider>
    )

    const textarea = container.querySelector('[data-private-composer-input]') as HTMLTextAreaElement
    textarea.focus()

    // Cmd+V stages the copied .md file as a chip.
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(APP_MENU_PASTE_EVENT, { detail: 'paste', cancelable: true })
      )
    })
    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-staged-chat-document="Knotport-E2EE-Blind-Relay-Architecture.md"]'
        )
      ).not.toBeNull()
    })

    // Full-pane drop stages a .zip file chip and shows/hides overlay without flicker.
    const pane = container.firstElementChild as HTMLElement
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['Files'], dropEffect: 'none' } })
    fireEvent.dragEnter(textarea, { dataTransfer: { types: ['Files'], dropEffect: 'none' } })
    fireEvent.dragLeave(pane, { dataTransfer: { types: ['Files'], dropEffect: 'none' } })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).not.toBeNull()

    fireEvent.drop(pane, {
      dataTransfer: { types: ['Files'], files: [makeDocFile('bundle.zip', 'PK')], items: [] }
    })
    await waitFor(() => {
      expect(container.querySelector('[data-staged-chat-document="bundle.zip"]')).not.toBeNull()
    })
    expect(container.querySelector('[data-chat-file-drop-overlay="true"]')).toBeNull()

    // Clicking Send flushes both staged files over private transport.
    fireEvent.click(screen.getByRole('button', { name: 'Send private message' }))
    await waitFor(() => {
      expect(sendPrivateFile).toHaveBeenCalledTimes(2)
    })
  })
})

describe('Bot Chat & Task Item Detail Finder paste disambiguation & nested drag-depth counter', () => {
  it('readClipboardPasteText keeps non-image .md file paths even when macOS clipboard has an icon image and empty text', async () => {
    stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: '',
        filePaths: ['/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'],
        linkHtml: '',
        hasImage: true
      }))
    })
    const result = await readClipboardPasteText(1_048_576, { imageProbe: 'without-text' })
    expect(result.copiedFilePaths).toEqual([
      '/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'
    ])
  })

  it('useNativeChatComposerPaste disambiguates a DOM paste carrying Finder icon PNG + real .md file', async () => {
    stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: 'Knotport-E2EE-Blind-Relay-Architecture.md',
        filePaths: ['/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'],
        linkHtml: '',
        hasImage: true
      }))
    })
    const attachCopiedFiles = vi.fn()
    const setNotice = vi.fn()
    const textareaRef = { current: null }

    const { result } = renderHook(() => {
      const attachments = useNativeChatComposerAttachments({
        attachmentScopeKey: 'bot-chat:finder-test',
        allowWithoutTarget: true,
        imageReferences: true,
        caret: 0,
        disabled: false,
        isComposing: () => false,
        resolveTarget: () => null,
        textareaRef,
        setCaret: () => {},
        setDraft: () => {},
        setNotice
      })
      return useNativeChatComposerPaste({
        ...attachments,
        attachmentScopeKey: 'bot-chat:finder-test',
        targetKey: 'bot-chat:finder-test',
        disabled: false,
        caret: 0,
        resolveAttachmentOwner: () => ({ kind: 'local', structuredSessionId: 'sess-1' }),
        attachCopiedFiles,
        captureCopiedFiles: () => async () => {},
        insertTypedText: () => false,
        setCaret: () => {},
        setNotice
      })
    })

    const clipboardData = new DataTransfer()
    clipboardData.items.add(makePngFile('Knotport-E2EE-Blind-Relay-Architecture.png'))
    clipboardData.setData('text/plain', 'Knotport-E2EE-Blind-Relay-Architecture.md')

    await act(async () => {
      result.current.handlePaste(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
    })

    await waitFor(() => {
      expect(attachCopiedFiles).toHaveBeenCalledWith(
        ['/Users/owner/Knotport-E2EE-Blind-Relay-Architecture.md'],
        { focus: false }
      )
    })
  })

  it('makeNativeChatPaneFileDropHandlers uses drag-depth counter so nested child transitions never flicker', () => {
    const activeStates: boolean[] = []
    const claim = {
      destinationKey: 'k1',
      disabled: false,
      captureExternalDrop: () => async () => {},
      onDragOverCapture: () => {},
      onDropCapture: () => {}
    }
    const handlers = makeNativeChatPaneFileDropHandlers({
      getClaim: () => claim,
      setDragActive: (active) => activeStates.push(active)
    })
    const makeEvent = () =>
      ({
        currentTarget: { contains: () => false },
        target: null,
        dataTransfer: { types: ['Files'] },
        relatedTarget: null
      }) as unknown as React.DragEvent<HTMLDivElement>

    handlers.onDragEnterCapture(makeEvent())
    handlers.onDragEnterCapture(makeEvent())
    handlers.onDragLeaveCapture(makeEvent())
    // Depth is still 1 -> must NOT have deactivated!
    expect(activeStates.every((v) => v === true)).toBe(true)

    handlers.onDragLeaveCapture(makeEvent())
    // Depth reached 0 -> cleanly deactivated.
    expect(activeStates.at(-1)).toBe(false)
  })

  it('Task Item Detail BotItemCommentBox intercepts Cmd+V menu paste when focused and reads native clipboard files', async () => {
    const { readClipboardPasteContent } = stubDesktopApi({
      readClipboardPasteContent: vi.fn(async () => ({
        text: 'spec.pdf',
        filePaths: ['/Users/owner/spec.pdf'],
        linkHtml: '',
        hasImage: false
      }))
    })
    const item = makeTestBotItem(12, { title: 'Verify Task Item file paste' })
    render(
      <TooltipProvider>
        <BotItemCommentBox
          bot={fixtureCos}
          item={item}
          attachTo={{
            worktreeId: folderWorkspaceKey(fixtureCos.folderWorkspaceId),
            runtimeEnvironmentId: null
          }}
          onSend={() => null}
        />
      </TooltipProvider>
    )

    const editor = screen.getByRole('textbox')
    editor.focus()

    const menuEvent = new CustomEvent(APP_MENU_PASTE_EVENT, { detail: 'paste', cancelable: true })
    await act(async () => {
      window.dispatchEvent(menuEvent)
    })
    expect(menuEvent.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(readClipboardPasteContent).toHaveBeenCalled()
    })
  })
})
