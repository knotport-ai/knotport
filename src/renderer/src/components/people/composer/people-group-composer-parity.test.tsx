// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { UnifiedGroupChatView } from '../../bots/UnifiedGroupChat'
import { ContactChatComposer } from '../ContactChatHeader'
import type { ContactView } from '../people-view-model'
import { PrivateModeComposer } from '../private-mode/PrivateModeComposer'
import { useChatComposerImages } from './use-chat-composer-images'
import { useRef, useState } from 'react'
import type { NativeChatComposerInput } from '../../native-chat/composer/editor/native-chat-composer-input'
import { buildMessageAttachmentsMetadata } from '../../../../../shared/conversations/chat-attachments'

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

function makePngFile(name: string): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: 'image/png'
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('People DM, Private Mode, and Group chat composer parity', () => {
  it('supports multi-image select/remove/send, voice mic button, and inline @mention range highlight in 1:1 DM composer', async () => {
    useAppStore.setState({
      settings: { ...useAppStore.getState().settings, voice: { enabled: true } } as never
    })
    const onSend = vi.fn()

    function Harness() {
      const inputRef = useRef<NativeChatComposerInput>(null)
      const [hasDraftText, setHasDraftText] = useState(true)
      const composerImages = useChatComposerImages({ disabled: false })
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
            onOpenImagePicker={composerImages.openImagePicker}
            onFileInputChange={composerImages.handleFileInputChange}
            onRemoveImage={composerImages.removeImage}
            onSubmit={() => {
              onSend(
                inputRef.current?.value.trim() ?? '',
                buildMessageAttachmentsMetadata(composerImages.images)
              )
              composerImages.clearImages()
            }}
            onMention={() => {}}
          />
        </TooltipProvider>
      )
    }

    const { container } = render(<Harness />)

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
    const fileInput = container.querySelector('[data-chat-image-input]') as HTMLInputElement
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
    const fileInput = container.querySelector('[data-chat-image-input]') as HTMLInputElement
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
