// @vitest-environment happy-dom
import { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ContactChatMessageRow } from '@/components/people/ContactChatMessageRow'
import type { ConversationMessageMenuActions } from '@/components/conversations/message-actions/use-conversation-message-interactions'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../../../shared/conversations/chat-view'
import type { CollaborationResult } from '../../../../../../shared/conversations/collaboration-wire'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import { NativeChatUserMessageRow } from '../../messages/rows/NativeChatUserMessageRow'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './use-native-chat-context-menu'

vi.mock('@/lib/clipboard/images/image-blob-png', () => ({
  convertImageBlobToPng: async (blob: Blob) => blob,
  blobToBase64: async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString('base64')
}))

const PNG = 'data:image/png;base64,AAEC'
const SECOND_PNG = 'data:image/png;base64,AwQF'
const VOICE = 'data:audio/webm;base64,BgcI'
const SPACE = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const FILE = '0193a600-1122-4000-8abc-001122334401'
const REVISION = '0193a600-1122-4000-8abc-001122334402'
const STORED =
  '/data/agent-session-attachments/0193a600-1122-4000-8abc-001122334403/budget plan.xlsx'

const ui = {
  writeClipboardText: vi.fn(async (_text: string) => {}),
  writeClipboardImage: vi.fn(async (_dataUrl: string) => {}),
  writeClipboardFile: vi.fn(async (_path: string) => ({ ok: true })),
  writeClipboardVoiceMessage: vi.fn(async (_dataUrl: string) => ({ ok: true }))
}
const copyShared = vi.fn(
  async (input: {
    as: 'image' | 'file'
  }): Promise<CollaborationResult<{ copied: 'image' | 'file' }>> => ({
    ok: true,
    value: { copied: input.as }
  })
)
const previousApi = window.api

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, {
    api: {
      ...previousApi,
      ui: { ...previousApi?.ui, ...ui },
      collaboration: { files: { copy: copyShared } }
    }
  })
})

afterEach(() => {
  cleanup()
  window.api = previousApi
})

const image = (id: string, dataUrl: string) => ({
  id,
  kind: 'image',
  name: `${id}.png`,
  mimeType: 'image/png',
  dataUrl
})
const document = (name: string) => ({
  kind: 'document',
  fileId: FILE,
  revisionId: REVISION,
  name
})
const voice = {
  id: 'voice-1',
  kind: 'voice',
  mimeType: 'audio/webm',
  dataUrl: VOICE,
  durationMs: 2_000,
  waveform: [0.5]
}

function message(body: string, attachments: unknown[]): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000001'),
    serverId: null,
    serverSeq: 1,
    conversationId: SPACE,
    senderId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body,
    metadata: { attachments },
    createdAt: '2026-12-08T00:00:00Z',
    state: 'read',
    failureReason: null
  }
}

const menuActions: ConversationMessageMenuActions = {
  isMessagePinned: () => false,
  onQuoteMessage: () => {},
  onTogglePinMessage: () => {},
  onSelectMessage: () => {},
  onDeleteMessage: () => {}
}

/** A chat's own menu: People and groups pass message actions, a bot chat does not. */
function Chat({
  texts,
  people = false,
  children
}: {
  texts?: Record<string, string>
  people?: boolean
  children: React.ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef(null)
  const messageListRef = useMemo(
    () => ({ current: { messageCopyText: (id: string) => texts?.[id] ?? null } }),
    [texts]
  )
  const { onContextMenuCapture, menu } = useNativeChatContextMenu({
    rootRef,
    composerRef,
    showTerminalPaneActions: false,
    conversationMessageActions: people ? menuActions : undefined,
    messageListRef,
    actions: { ...emptyNativeChatContextMenuActions, onPaste: () => {} }
  })
  return (
    <TooltipProvider>
      <div ref={rootRef} onContextMenuCapture={onContextMenuCapture}>
        {children}
        {menu}
      </div>
    </TooltipProvider>
  )
}

function renderPeople(view: MessageView, isGroup = false, isOwn = true) {
  return render(
    <Chat people texts={{ [view.clientId]: view.body }}>
      <ContactChatMessageRow
        message={view}
        isOwn={isOwn}
        isGroup={isGroup}
        showHeader
        person={{ name: 'Riya', face: { kind: 'generated', seed: 'riya' } }}
        onRetry={() => {}}
        onDiscard={() => {}}
      />
    </Chat>
  )
}

const copyItems = async (): Promise<string[]> =>
  within(await screen.findByRole('menu'))
    .getAllByRole('menuitem')
    .map((item) => item.textContent ?? '')
    .filter((label) => label.startsWith('Copy'))

for (const isGroup of [false, true]) {
  const chat = isGroup ? 'a group' : 'a direct chat'

  it(`copies an image-only message's bitmap in ${chat} and shows Copied`, async () => {
    const { container } = renderPeople(message('', [image('one', PNG)]), isGroup)
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(ui.writeClipboardImage).toHaveBeenCalledWith(PNG)
    expect(ui.writeClipboardText).not.toHaveBeenCalled()

    fireEvent.contextMenu(container.querySelector('[data-chat-message-image] img')!)
    expect(await copyItems()).toEqual(['Copy image'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy image' }))
    await waitFor(() => expect(ui.writeClipboardImage).toHaveBeenCalledTimes(2))
  })

  it(`copies a file-only message's file in ${chat}, received or sent`, async () => {
    for (const isOwn of [true, false]) {
      copyShared.mockClear()
      renderPeople(message('', [document('report.pdf')]), isGroup, isOwn)
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
      const target = { spaceId: SPACE, fileId: FILE, revisionId: REVISION, as: 'file' }
      expect(copyShared).toHaveBeenCalledWith(target)

      fireEvent.contextMenu(screen.getByText('report.pdf'))
      expect(await copyItems()).toEqual(['Copy file'])
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy file' }))
      await waitFor(() => expect(copyShared).toHaveBeenCalledTimes(2))
      cleanup()
    }
    expect(ui.writeClipboardText).not.toHaveBeenCalled()
  })

  it(`offers each part of a mixed message in ${chat}`, async () => {
    const { container } = renderPeople(
      message('See these', [image('one', PNG), image('two', SECOND_PNG), document('photo.JPG')]),
      isGroup
    )
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledWith('See these'))
    expect(ui.writeClipboardImage).not.toHaveBeenCalled()

    fireEvent.contextMenu(screen.getByText('See these'))
    expect(await copyItems()).toEqual(['Copy'])
    // The image that was pressed, not the message's first.
    fireEvent.contextMenu(container.querySelectorAll('[data-chat-message-image] img')[1]!)
    expect(await copyItems()).toEqual(['Copy image', 'Copy text'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy image' }))
    await waitFor(() => expect(ui.writeClipboardImage).toHaveBeenCalledWith(SECOND_PNG))
    // A shared file that is an image copies either way.
    fireEvent.contextMenu(screen.getByText('photo.JPG'))
    expect(await copyItems()).toEqual(['Copy image', 'Copy file', 'Copy text'])
  })
}

it('copies a voice message as an audio file', async () => {
  const { container } = renderPeople(message('', [voice]))
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() => expect(ui.writeClipboardVoiceMessage).toHaveBeenCalledWith(VOICE))
  fireEvent.contextMenu(container.querySelector('[data-voice-message-bubble]')!)
  expect(await copyItems()).toEqual(['Copy file'])
})

it('does not show Copied when the file could not be copied', async () => {
  copyShared.mockResolvedValueOnce({ ok: false, error: { code: 'COPY_FAILED', status: 500 } })
  renderPeople(message('', [document('report.pdf')]))
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() => expect(copyShared).toHaveBeenCalled())
  await Promise.resolve()
  expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull()
})

function renderBot(content: Partial<NativeChatMessage>, markdown: string, remote = false) {
  const view: NativeChatMessage = {
    id: 'm-1',
    role: 'user',
    blocks: markdown ? [{ type: 'text', text: markdown }] : [],
    timestamp: 1,
    source: 'transcript',
    ...content
  }
  return render(
    <Chat texts={markdown ? { 'm-1': markdown } : {}}>
      <NativeChatUserMessageRow
        message={view}
        markdown={markdown}
        prose={view.blocks}
        rowRef={{ current: null }}
        onRefolded={() => {}}
        structuredAttachments
        runtimeContext={{
          target: remote ? { kind: 'environment', environmentId: 'env' } : { kind: 'local' },
          worktreeId: 'w-1',
          worktreePath: '/work'
        }}
      />
    </Chat>
  )
}

it('copies the file of a file-only bot chat prompt, and its words when it has some', async () => {
  renderBot({}, `@"${STORED}"`)
  fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
  await waitFor(() => expect(ui.writeClipboardFile).toHaveBeenCalledWith(STORED))
  expect(ui.writeClipboardText).not.toHaveBeenCalled()
  fireEvent.contextMenu(screen.getByText('budget plan.xlsx'))
  expect(await copyItems()).toContain('Copy file')
  cleanup()

  const prompt = `Check this @"${STORED}"`
  renderBot({}, prompt)
  fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
  await waitFor(() => expect(ui.writeClipboardText).toHaveBeenCalledWith(prompt))
})

it('offers no Copy file for a bot chat file on another computer', async () => {
  renderBot({}, `@"${STORED}"`, true)
  fireEvent.contextMenu(screen.getByText('budget plan.xlsx'))
  expect(await copyItems()).not.toContain('Copy file')
})

it('copies the picture of an image-only bot chat prompt from its button and its menu', async () => {
  const { container } = renderBot(
    { blocks: [{ type: 'image-ref', path: '/work/shot.png' }], attachmentPreviews: [PNG] },
    ''
  )
  await waitFor(() =>
    expect(container.querySelector('[data-native-chat-copy-image-src]')).not.toBeNull()
  )
  fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
  expect(ui.writeClipboardImage).toHaveBeenCalledWith(PNG)
  fireEvent.contextMenu(container.querySelector('[data-native-chat-copy-image-src]')!)
  expect(await copyItems()).toContain('Copy image')
})
