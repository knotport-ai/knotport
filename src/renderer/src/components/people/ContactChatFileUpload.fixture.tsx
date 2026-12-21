// Visual verification fixtures for People DM (CHAO) drag-and-drop overlay and staged file chips
// (Light & Dark 2x snapshots).
import { ArrowUp, AtSign, FileText, Mic, Plus } from 'lucide-react'
import { Fragment } from 'react'
import { Button } from '@/components/ui/button'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { ChatImageAttachment } from '../../../../shared/conversations/chat-attachments'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatComposerFooter } from '../native-chat/composer/controls/NativeChatComposerFooter'
import {
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../native-chat/composer/editor/NativeChatComposerCard'
import { ChatPaneFileDropOverlay } from '../conversations/files/ChatPaneFileDropOverlay'
import { StagedFileChip } from '../conversations/files/ChatDocumentAttachments'
import { ChatImageAttachmentStrip } from './composer/ChatImageAttachmentStrip'
import { chatCalendarDayKey, ChatDateDivider } from './chat-date-divider'
import { ContactChatMessageRow } from './ContactChatMessageRow'
import type { ContactView } from './people-view-model'

const ME = AccountIdSchema.parse('acct_self_owner')
const CHAO: ContactView = {
  id: AccountIdSchema.parse('acct_chao_peer'),
  name: 'CHAO',
  handle: '@chao',
  face: { kind: 'generated', seed: 'seed-chao-dm' },
  presence: { kind: 'online' },
  agentsAllowed: true
}
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334466')

const MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440101'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde101'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: CHAO.id,
    body: 'Can you share the blind relay architecture spec and the latest diagram?',
    createdAt: new Date(FIXTURE_NOW - 8 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440102'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde102'),
    conversationId: CONV_ID,
    serverSeq: 2,
    senderId: ME,
    body: 'Sending both over right now.',
    createdAt: new Date(FIXTURE_NOW - 2 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const SAMPLE_PREVIEW_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#06b6d4"/></linearGradient></defs><rect width="160" height="160" rx="16" fill="url(#g)"/><rect x="24" y="34" width="112" height="18" rx="6" fill="rgba(255,255,255,0.88)"/><rect x="24" y="64" width="76" height="14" rx="5" fill="rgba(255,255,255,0.58)"/><rect x="24" y="92" width="112" height="36" rx="8" fill="rgba(255,255,255,0.22)"/></svg>`
)}`

const STAGED_IMAGES: readonly ChatImageAttachment[] = [
  {
    id: 'img-1',
    kind: 'image',
    name: 'relay-topology.png',
    mimeType: 'image/png',
    dataUrl: SAMPLE_PREVIEW_SVG,
    width: 160,
    height: 160,
    sizeBytes: 18_420
  }
]

const STAGED_DOCS = [
  { id: 'doc-1', name: 'Knotport-E2EE-Blind-Relay-Architecture.md' },
  { id: 'doc-2', name: 'Q4-Security-Review.pdf' }
] as const

const noop = (): void => {}

function PeopleDmFileUploadScene({
  showOverlay = false,
  showStagedFiles = false
}: {
  showOverlay?: boolean
  showStagedFiles?: boolean
}): React.JSX.Element {
  return (
    <div className="relative flex h-[560px] flex-col bg-chat-canvas text-chat-foreground">
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-5 py-6">
          {MESSAGES.map((message, index) => {
            const prev = index > 0 ? MESSAGES[index - 1] : null
            const showDateDivider =
              chatCalendarDayKey(message.createdAt) !==
              (prev ? chatCalendarDayKey(prev.createdAt) : '')
            return (
              <Fragment key={message.clientId}>
                {showDateDivider ? (
                  <ChatDateDivider iso={message.createdAt} nowMs={FIXTURE_NOW} />
                ) : null}
                <ContactChatMessageRow
                  message={message}
                  isOwn={message.senderId === ME}
                  showHeader
                  person={CHAO}
                  onRetry={noop}
                  onDiscard={noop}
                  onReply={noop}
                />
              </Fragment>
            )
          })}
        </div>
      </div>

      <NativeChatComposerColumn>
        <div className="mx-auto w-full max-w-[760px]">
          <NativeChatComposerCard className="people-composer">
            {showStagedFiles ? (
              <>
                <ChatImageAttachmentStrip attachments={STAGED_IMAGES} onRemove={noop} />
                <ul className="mb-1.5 flex flex-wrap items-center gap-1.5 pt-0.5 pr-1 pl-0.5">
                  {STAGED_DOCS.map((doc) => (
                    <StagedFileChip
                      key={doc.id}
                      name={doc.name}
                      removeLabel={`Remove ${doc.name}`}
                      onRemove={noop}
                    />
                  ))}
                </ul>
              </>
            ) : null}
            <div
              className={`${COMPOSER_EDITOR_MIN_HEIGHT} text-sm leading-[1.45] ${showStagedFiles ? 'text-chat-foreground-strong' : 'text-chat-foreground-faint'}`}
            >
              {showStagedFiles
                ? 'Here are the updated relay architecture doc, PDF review, and topology diagram.'
                : 'Message CHAO'}
            </div>
            <div
              className={`${COMPOSER_TOOLBAR_ROW_OFFSET} flex items-center justify-between gap-2 text-chat-foreground-faint`}
            >
              <div className="flex items-center gap-0.5">
                <Button
                  type="button"
                  variant="composer-icon"
                  size="composer-icon"
                  aria-label="Attach image"
                >
                  <Plus className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="composer-icon"
                  size="composer-icon"
                  aria-label="Attach file"
                >
                  <FileText className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="composer-icon"
                  size="composer-icon"
                  aria-label="Mention"
                >
                  <AtSign className="size-3.5" />
                </Button>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="composer-icon"
                  size="composer-icon"
                  aria-label="Dictation"
                >
                  <Mic className="size-4" />
                </Button>
                <NativeChatComposerPrimaryButton
                  aria-label="Send message"
                  disabled={!showStagedFiles}
                >
                  <ArrowUp className="size-4" />
                </NativeChatComposerPrimaryButton>
              </div>
            </div>
          </NativeChatComposerCard>
          <NativeChatComposerFooter>{null}</NativeChatComposerFooter>
        </div>
      </NativeChatComposerColumn>

      {showOverlay ? <ChatPaneFileDropOverlay /> : null}
    </div>
  )
}

export const peopleDragOverlay = defineFixture({
  width: 880,
  render: () => <PeopleDmFileUploadScene showOverlay />
})

export const peopleStagedFiles = defineFixture({
  width: 880,
  render: () => <PeopleDmFileUploadScene showStagedFiles />
})
