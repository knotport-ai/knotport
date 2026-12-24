// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ServerMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { UnifiedGroupChatView } from '../../bots/UnifiedGroupChat'
import { canEditMessage } from '../message-edit'
import * as client from '../chat-client-store'
import { ContactChatComposer } from '../ContactChatHeader'
import { ContactChatMessageRow } from '../ContactChatMessageRow'
import type { ContactView } from '../people-view-model'
import { PrivateModeComposer } from '../private-mode/PrivateModeComposer'
import { useChatComposerFileIntake } from '../../conversations/files/use-chat-composer-file-intake'
import { useDirectChatDocuments } from '../use-contact-chat-composer-handlers'
import { useChatComposerImages } from './use-chat-composer-images'
import { useRef, useState } from 'react'
import { COMPOSER_EDITOR_MAX_HEIGHT } from '../../native-chat/composer/editor/NativeChatComposerCard'
import type { NativeChatComposerInput } from '../../native-chat/composer/editor/native-chat-composer-input'
import {
  attachVoiceToMetadata,
  buildMessageAttachmentsMetadata
} from '../../../../../shared/conversations/chat-attachments'

const ME_ID = AccountIdSchema.parse('acct_self')
const PEER_ID = AccountIdSchema.parse('acct_peer')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')

const PERSON: ContactView = {
  id: PEER_ID,
  name: 'Sam York',
  handle: '@samyork',
  face: { kind: 'generated', seed: 'seed-shu' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'Launch Team',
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
      joinedAt: '2026-12-08T00:00:00.000Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: PEER_ID,
      displayName: 'Sam York',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-08T00:00:00.000Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BotIdSchema.parse('bot_remember'),
      ownerAccountId: ME_ID,
      invitedByAccountId: ME_ID,
      displayName: 'Remember anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'remember',
        rendererVersion: '1',
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-08T00:00:00.000Z',
      leftAt: null
    }
  ],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-08T00:00:00.000Z'
}

function makePngFile(name: string, lastModified = 1): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: 'image/png',
    lastModified
  })
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('People DM, Private Mode, and Group chat composer parity', () => {
  const sent = (): MessageView => ({
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440555'),
    serverId: ServerMessageIdSchema.parse('0193a600-1122-7000-8abc-001122334456'),
    conversationId: GROUP_ID,
    senderId: ME_ID,
    senderKind: 'person',
    serverSeq: 1,
    version: 1,
    bodyFormat: 'plain',
    kind: 'text',
    body: 'First version',
    createdAt: GROUP.updatedAt,
    state: 'read',
    failureReason: null
  })

  it('limits editing to recent confirmed plain messages by this author', () => {
    const message = sent()
    const created = Date.parse(message.createdAt)
    expect(canEditMessage(message, ME_ID, created + 899999)).toBe(true)
    expect(canEditMessage(message, ME_ID, created + 900000)).toBe(false)
    expect(canEditMessage(message, PEER_ID, created)).toBe(false)
    for (const change of [
      { senderKind: 'bot' },
      { bodyFormat: 'e2e-v1' },
      { state: 'failed' },
      { serverId: null },
      { metadata: { attachments: [{}] } },
      { deletedAt: message.createdAt }
    ] as const) {
      expect(canEditMessage({ ...message, ...change }, ME_ID, created)).toBe(false)
    }
  })

  it('edits in place, restores a draft and never calls the group send handler', async () => {
    vi.setSystemTime(new Date(GROUP.updatedAt))
    const message = sent()
    const onSend = vi.fn()
    const editMessage = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true })
    const original = client.getChatClientStore()
    vi.spyOn(client, 'getChatClientStore').mockReturnValue({
      ...original,
      api: { ...original.api!, editMessage }
    })
    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={ME_ID}
          messages={[message]}
          localBots={[]}
          initialDraft="Unsent draft"
          onSend={onSend}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )
    const composer = container.querySelector('textarea')!
    fireEvent.keyDown(composer, { key: 'ArrowUp' })
    expect(container.querySelector('[data-people-edit]')).toBeNull()
    const pencil = screen.getByRole('button', { name: 'Edit message' })
    fireEvent.click(pencil)
    const field = screen.getByRole('textbox', { name: 'Edit message' })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(composer.value).toBe('Unsent draft')
    fireEvent.change(composer, { target: { value: '' } })
    fireEvent.keyDown(composer, { key: 'ArrowUp' })
    const edit = screen.getByRole('textbox', { name: 'Edit message' })
    expect(screen.getByRole('button', { name: 'Save edit' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(edit, { target: { value: 'Revised' } })
    fireEvent.keyDown(edit, { key: 'Enter', shiftKey: true })
    expect(editMessage).not.toHaveBeenCalled()
    fireEvent.keyDown(edit, { key: 'Enter' })
    await screen.findByText('Could not save. Your edit is still here.')
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }))
    await waitFor(() => expect(container.querySelector('[data-people-edit]')).toBeNull())
    expect(editMessage.mock.calls[0]).toEqual(editMessage.mock.calls[1])
    expect(editMessage).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'Revised', expectedVersion: 1, messageId: message.serverId })
    )
    expect(onSend).not.toHaveBeenCalled()
  })

  function renderDirectComposer() {
    useAppStore.setState({
      settings: { ...useAppStore.getState().settings, voice: { enabled: true } } as never
    })
    const onSend = vi.fn<(body: string, metadata: MessageView['metadata']) => void>()

    function Harness() {
      const inputRef = useRef<NativeChatComposerInput>(null)
      const [hasDraftText, setHasDraftText] = useState(true)
      const composerImages = useChatComposerImages({ disabled: false })
      const documents = useDirectChatDocuments(ME_ID, undefined, false)
      const fileIntake = useChatComposerFileIntake({
        disabled: false,
        paneRootRef: useRef(null),
        composerImages,
        documents,
        focusInput: () => {}
      })
      return (
        <TooltipProvider>
          <ContactChatComposer
            inputRef={inputRef}
            fileInputRef={composerImages.fileInputRef}
            initialValue="@Remember anything check these"
            accountId={ME_ID}
            person={PERSON}
            peerUnavailable={false}
            canSend={hasDraftText || composerImages.images.length > 0}
            statusHint={null}
            hintId="hint-1"
            replyingTo={null}
            mentionHints={[
              { kind: 'bot', label: 'Remember anything' },
              { kind: 'person', label: 'Sam York' }
            ]}
            imageAttachments={composerImages.images}
            attachmentNotice={composerImages.notice}
            isDraggingImages={composerImages.isDraggingImages}
            onClearReply={() => {}}
            onChange={(input) => setHasDraftText(input.value.trim().length > 0)}
            onKeyDownCapture={() => {}}
            onPasteCapture={composerImages.handlePasteCapture}
            onDragOver={composerImages.handleDragOver}
            onDragLeave={composerImages.handleDragLeave}
            onDrop={composerImages.handleDrop}
            onOpenFilePicker={composerImages.openFilePicker}
            onFileInputChange={fileIntake.handleFileInputChange}
            onRemoveImage={composerImages.removeImage}
            onSubmit={() => {
              onSend(
                inputRef.current?.value.trim() ?? '',
                buildMessageAttachmentsMetadata(composerImages.images)
              )
              composerImages.clearImages()
            }}
            onSendVoice={(clip) => onSend('', attachVoiceToMetadata(undefined, clip))}
            onMention={() => {}}
          />
        </TooltipProvider>
      )
    }

    return { ...render(<Harness />), onSend }
  }

  it.each(['paste', 'drop'])(
    'stages, sends and displays one image per %s for both participants',
    async (action) => {
      const { container, onSend, rerender } = renderDirectComposer()
      const editor = screen.getByRole('textbox')
      // One screenshot, exposed as two File wrappers with different timestamps.
      const transfer = {
        files: [makePngFile('shot.png', 1)],
        items: [{ kind: 'file', getAsFile: () => makePngFile('shot.png', 2) }]
      }
      if (action === 'paste') {
        fireEvent.paste(editor, { clipboardData: transfer })
      } else {
        fireEvent.drop(editor, { dataTransfer: transfer })
      }
      await waitFor(() => {
        expect(container.querySelectorAll('[data-chat-composer-attachment]')).toHaveLength(1)
      })
      const preview = container
        .querySelector('[data-chat-composer-attachment] img')
        ?.getAttribute('src')
      expect(preview).toMatch(/^data:image\/png;base64,/)
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
      expect(onSend).toHaveBeenCalledTimes(1)
      const [body, metadata] = onSend.mock.calls[0]!
      expect(metadata?.attachments).toHaveLength(1)

      const message: MessageView = {
        clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440555'),
        serverId: null,
        conversationId: GROUP_ID,
        serverSeq: 1,
        senderId: ME_ID,
        body,
        metadata,
        createdAt: GROUP.updatedAt,
        state: 'delivered',
        failureReason: null
      }
      for (const isOwn of [true, false]) {
        rerender(
          <TooltipProvider>
            <ContactChatMessageRow
              message={message}
              isOwn={isOwn}
              showHeader
              person={PERSON}
              onRetry={vi.fn()}
              onDiscard={vi.fn()}
            />
          </TooltipProvider>
        )
        expect(container.querySelectorAll('[data-chat-message-image]')).toHaveLength(1)
        expect(container.querySelector('[data-chat-message-image] img')?.getAttribute('src')).toBe(
          preview
        )
      }
    }
  )

  it('keeps distinct files with matching metadata and an intentional item-only repeat', async () => {
    const { container } = renderDirectComposer()
    const editor = screen.getByRole('textbox')
    const first = makePngFile('shot.png')
    const second = new File([new Uint8Array(first.size)], first.name, {
      type: first.type,
      lastModified: first.lastModified
    })
    fireEvent.paste(editor, { clipboardData: { files: [first, second] } })
    const previews = () => container.querySelectorAll('[data-chat-composer-attachment]')
    await waitFor(() => expect(previews()).toHaveLength(2))
    fireEvent.paste(editor, {
      clipboardData: { files: [], items: [{ kind: 'file', getAsFile: () => first }] }
    })
    await waitFor(() => expect(previews()).toHaveLength(3))
  })

  it('supports multi-image select/remove/send, voice mic button, and inline @mention range highlight in 1:1 DM composer', async () => {
    const { container, onSend } = renderDirectComposer()

    // Voice dictation button is present and enabled.
    const micButton = screen.getByRole('button', { name: 'Start dictation' })
    expect(micButton).toBeTruthy()
    expect((micButton as HTMLButtonElement).disabled).toBe(false)

    // Inline @mention range highlight decorates the full multi-word bot name with zero layout-width delta.
    await waitFor(() => {
      const highlight = container.querySelector<HTMLElement>(
        '[data-composer-mention-highlight="bot"]'
      )
      expect(highlight?.textContent).toBe('@Remember anything')
      expect(highlight?.className).toContain('px-0')
      expect(highlight?.className).toContain('mx-0')
      expect(highlight?.className).toContain('font-normal')
      expect(highlight?.className).not.toMatch(
        /\bpx-(?:0\.5|1|1\.5|\[1px\])\b|\b-mx-\[1px\]\b|\bfont-medium\b/
      )
    })

    // Select 2 images via the multi-file input.
    const fileInput = container.querySelector<HTMLInputElement>('[data-chat-file-input]')!
    expect(fileInput.multiple).toBe(true)
    fireEvent.change(fileInput, {
      target: { files: [makePngFile('shot-1.png'), makePngFile('shot-2.png')] }
    })

    await waitFor(() => {
      expect(container.querySelectorAll('[data-chat-composer-attachment]').length).toBe(2)
    })

    // Remove the first image via its x button.
    const removeButtons = container.querySelectorAll('[data-remove-image-attachment]')
    fireEvent.click(removeButtons[0]!)
    await waitFor(() => {
      expect(container.querySelectorAll('[data-chat-composer-attachment]').length).toBe(1)
    })

    // Send carries the remaining image attachment in metadata.
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(onSend).toHaveBeenCalledTimes(1)
    const sentMeta = onSend.mock.calls[0]?.[1] as { attachments?: { name: string }[] }
    expect(sentMeta?.attachments?.length).toBe(1)
    expect(sentMeta?.attachments?.[0]?.name).toBe('shot-2.png')
  })

  it('supports multi-image select/remove/send, voice mic button, and inline @mention range highlight in Group chat composer', async () => {
    const onSend = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={GROUP}
          accountId={ME_ID}
          messages={[]}
          localBots={[]}
          initialDraft="@Remember anything please summarize"
          onSend={onSend}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Voice dictation button is present beside Send.
    expect(screen.getByRole('button', { name: 'Start dictation' })).toBeTruthy()

    // Inline @mention range highlight covers multi-word bot name inside textarea backdrop with zero horizontal padding/margin so caret stays aligned.
    const highlight = container.querySelector<HTMLElement>(
      '[data-composer-mention-highlight="bot"]'
    )!
    expect(highlight.textContent).toBe('@Remember anything')
    expect(highlight.className).toContain('px-0')
    expect(highlight.className).toContain('mx-0')
    expect(highlight.className).toContain('font-normal')
    expect(highlight.className).not.toMatch(
      /\bpx-(?:0\.5|1|1\.5|\[1px\])\b|\b-mx-\[1px\]\b|\bfont-medium\b/
    )
    const backdrop = container.querySelector<HTMLElement>('[data-mention-highlight-backdrop]')!
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
    for (const sharedClass of [
      'font-sans',
      'font-normal',
      'tracking-normal',
      'whitespace-pre-wrap',
      'break-words',
      'px-0',
      'py-0',
      'text-sm',
      'leading-[1.45]'
    ]) {
      expect(backdrop.className).toContain(sharedClass)
      expect(textarea.className).toContain(sharedClass)
    }

    // Multi-image picker accepts multiple images, previews thumbnails, removes 1, and sends remaining.
    const fileInput = container.querySelector<HTMLInputElement>('[data-chat-file-input]')!
    expect(fileInput.multiple).toBe(true)
    fireEvent.change(fileInput, {
      target: { files: [makePngFile('a.png'), makePngFile('b.png')] }
    })

    await waitFor(() => {
      expect(container.querySelectorAll('[data-chat-composer-attachment]').length).toBe(2)
    })

    fireEvent.click(container.querySelectorAll('[data-remove-image-attachment]')[0]!)
    await waitFor(() => {
      expect(container.querySelectorAll('[data-chat-composer-attachment]').length).toBe(1)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(onSend).toHaveBeenCalledTimes(1)
    const metadata = onSend.mock.calls[0]?.[2] as { attachments?: { name: string }[] }
    expect(metadata?.attachments?.length).toBe(1)
    expect(metadata?.attachments?.[0]?.name).toBe('b.png')
  })

  it.each(['People', 'Group'])(
    'restores the %s draft on discard and sends a playable voice message',
    async (surface) => {
      const track = { stop: vi.fn() }
      const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [track] }) }
      })
      class Recorder extends EventTarget {
        state = 'inactive'
        start(): void {
          this.state = 'recording'
        }
        stop(): void {
          this.state = 'inactive'
          this.dispatchEvent(
            Object.assign(new Event('dataavailable'), {
              data: new Blob(['voice sample'], { type: 'audio/webm' })
            })
          )
          this.dispatchEvent(new Event('stop'))
        }
      }
      vi.stubGlobal('MediaRecorder', Recorder)
      let now = 0
      vi.spyOn(performance, 'now').mockImplementation(() => now)
      try {
        const groupSend = vi.fn()
        const direct = surface === 'People' ? renderDirectComposer() : null
        const view =
          direct ??
          render(
            <TooltipProvider>
              <UnifiedGroupChatView
                group={GROUP}
                accountId={ME_ID}
                messages={[]}
                localBots={[]}
                initialDraft="Group draft"
                onSend={groupSend}
                onRetry={vi.fn()}
                onDiscard={vi.fn()}
                onManageMembers={vi.fn()}
              />
            </TooltipProvider>
          )
        const editor = screen.getByRole('textbox')
        const previousDraft =
          editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent
        fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
        const pill = await screen.findByRole('region', { name: 'Voice recording' })
        expect(pill.querySelector('canvas')).toBeInstanceOf(HTMLCanvasElement)
        expect(pill.closest('[data-composer-voice-active]')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Discard recording' }))
        expect(screen.queryByRole('region', { name: 'Voice recording' })).toBeNull()
        expect(screen.getByRole('textbox')).toBe(editor)
        expect(editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent).toBe(
          previousDraft
        )
        expect(track.stop).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
        const sendVoice = await screen.findByRole('button', { name: 'Send voice message' })
        now = 900
        fireEvent.click(sendVoice)
        const getMetadata = (): MessageView['metadata'] =>
          direct ? direct.onSend.mock.calls[0]?.[1] : groupSend.mock.calls[0]?.[2]
        await waitFor(() =>
          expect(getMetadata()).toEqual({
            attachments: [expect.objectContaining({ kind: 'voice', durationMs: 900 })]
          })
        )
        expect(track.stop).toHaveBeenCalledTimes(2)
        view.rerender(
          <TooltipProvider>
            <ContactChatMessageRow
              message={{ ...sent(), body: '', metadata: getMetadata() }}
              isOwn
              showHeader
              person={PERSON}
              onRetry={vi.fn()}
              onDiscard={vi.fn()}
            />
          </TooltipProvider>
        )
        expect(screen.getByRole('button', { name: 'Play voice message' })).toBeTruthy()
        expect(view.container.querySelector('audio')?.getAttribute('src')).toMatch(
          /^data:audio\/webm;base64,/
        )
      } finally {
        vi.unstubAllGlobals()
        if (devices) {
          Object.defineProperty(navigator, 'mediaDevices', devices)
        } else {
          Reflect.deleteProperty(navigator, 'mediaDevices')
        }
      }
    }
  )

  // happy-dom has no layout: the rendered heights are covered in chat-composer-autogrow.spec.ts.
  it('sizes every composer editor to its draft, from one line up to the shared cap', async () => {
    const pasted =
      'Release links:\n\u2022 https://example.com/ios\n\u2022 https://example.com/android'
    const maxHeights = (editor: Element): string[] =>
      [...editor.classList].filter((token) => token.startsWith('max-h-'))

    const direct = renderDirectComposer()
    expect(maxHeights(await screen.findByRole('textbox'))).toEqual([COMPOSER_EDITOR_MAX_HEIGHT])
    direct.unmount()

    function PrivateDraft(): React.JSX.Element {
      const [draft, setDraft] = useState('')
      return (
        <PrivateModeComposer
          peerName="Sam York"
          draft={draft}
          canSend
          keyChanged={false}
          activeTransport="stateless_relay"
          mentionHints={[{ kind: 'bot', label: 'Remember anything' }]}
          onDraftChange={setDraft}
          onSend={vi.fn()}
          onFileSelected={vi.fn()}
        />
      )
    }
    const group = (
      <UnifiedGroupChatView
        group={GROUP}
        accountId={ME_ID}
        messages={[]}
        localBots={[]}
        onSend={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onManageMembers={vi.fn()}
      />
    )
    for (const composer of [group, <PrivateDraft key="private" />]) {
      const { container, unmount } = render(<TooltipProvider>{composer}</TooltipProvider>)
      const editor = screen.getByRole<HTMLTextAreaElement>('textbox')
      for (const value of [pasted, `@Remember anything ${pasted}`, '']) {
        fireEvent.change(editor, { target: { value } })
        expect(editor.value).toBe(value)
        // Nothing may pin the height, or the box stops following the text.
        expect(editor.style.height).toBe('')
        expect([...editor.classList]).toEqual(
          expect.arrayContaining(['field-sizing-content', 'resize-none', 'overflow-y-auto'])
        )
        expect(maxHeights(editor)).toEqual([COMPOSER_EDITOR_MAX_HEIGHT])
        const backdrop = container.querySelector('[data-mention-highlight-backdrop]')
        expect(backdrop !== null).toBe(value.startsWith('@'))
        if (backdrop) {
          expect(maxHeights(backdrop)).toEqual([COMPOSER_EDITOR_MAX_HEIGHT])
          expect(backdrop.classList.contains('overflow-y-auto')).toBe(true)
        }
      }
      unmount()
    }
  })

  it('supports multi-file input, voice mic button, and inline @mention highlight in Private Mode composer', () => {
    const onFilesSelected = vi.fn()
    const { container } = render(
      <TooltipProvider>
        <PrivateModeComposer
          peerName="Sam York"
          draft="@Workspace cleanup check this"
          canSend
          keyChanged={false}
          activeTransport="stateless_relay"
          mentionHints={[{ kind: 'bot', label: 'Workspace cleanup' }]}
          onDraftChange={() => {}}
          onSend={() => {}}
          onFileSelected={() => {}}
          onFilesSelected={onFilesSelected}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: 'Start dictation' })).toBeTruthy()
    const highlight = container.querySelector<HTMLElement>(
      '[data-composer-mention-highlight="bot"]'
    )!
    expect(highlight.textContent).toBe('@Workspace cleanup')
    expect(highlight.className).toContain('px-0')
    expect(highlight.className).toContain('mx-0')
    expect(highlight.className).toContain('font-normal')
    expect(highlight.className).not.toMatch(
      /\bpx-(?:0\.5|1|1\.5|\[1px\])\b|\b-mx-\[1px\]\b|\bfont-medium\b/
    )

    const fileInput = container.querySelector('[data-private-file-input]') as HTMLInputElement
    expect(fileInput.multiple).toBe(true)
    const f1 = makePngFile('p1.png')
    const f2 = makePngFile('p2.png')
    fireEvent.change(fileInput, { target: { files: [f1, f2] } })
    expect(onFilesSelected).toHaveBeenCalledWith([f1, f2])
  })
})
