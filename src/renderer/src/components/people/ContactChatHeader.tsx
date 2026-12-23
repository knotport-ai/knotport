import { MessageEditField, useMessageEdit } from '../people/message-edit'
import { MentionComposerColumn } from './composer/MentionComposerColumn'
// Lightweight conversation header and composer chrome for 1:1 People direct chat.
import { ArrowUp, X } from 'lucide-react'
import { AtSign } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  ChatImageAttachment,
  ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { NativeChatAttachButton } from '../native-chat/composer/controls/NativeChatAttachButton'
import { NativeChatComposerFooter } from '../native-chat/composer/controls/NativeChatComposerFooter'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatDictationButton } from '../native-chat/composer/controls/NativeChatDictationButton'
import {
  COMPOSER_EDITOR_MAX_HEIGHT,
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../native-chat/composer/editor/NativeChatComposerCard'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from '../native-chat/composer/editor/native-chat-composer-input'
import { NativeChatPromptEditor } from '../native-chat/composer/editor/NativeChatPromptEditor'
import { useVoiceLanguage } from '../voice/use-voice-language'
import { useVoiceRecorder } from '../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../voice/VoiceRecordingRail'
import { appendVoiceTranscript } from '../voice/voice-transcription'
import { ChatImageAttachmentStrip } from './composer/ChatImageAttachmentStrip'
import { ConversationQuotePreviewBar } from '../conversations/message-actions/ConversationQuotePreviewBar'
import type { MessageQuoteReference } from '../conversations/message-actions/message-quote-model'
import type { MentionLabelHint } from './message-mention-segments'
import { contactDisplayName, type ContactView } from './people-view-model'
import {
  AddChatDocumentButton,
  StagedChatDocuments
} from '../conversations/files/ChatDocumentAttachments'
import type { ChatDocuments } from '../conversations/files/use-chat-documents'

const ignoreSelection = (): void => {}
const EMPTY_IMAGE_ATTACHMENTS: readonly ChatImageAttachment[] = []

export { ContactChatHeader, ContactChatStatusBanners } from './ContactChatChrome'
export function ContactChatComposer({
  inputRef,
  fileInputRef,
  initialValue,
  accountId,
  person,
  peerUnavailable,
  canSend,
  statusHint,
  hintId,
  replyingTo,
  quotedMessage,
  aboveComposer,
  composerPopover,
  mentionHints,
  imageAttachments = EMPTY_IMAGE_ATTACHMENTS,
  documents,
  attachmentNotice = null,
  isDraggingImages = false,
  onClearReply,
  onSelect,
  onChange,
  onKeyDownCapture,
  onPasteCapture,
  onDragOver,
  onDragLeave,
  onDrop,
  onOpenImagePicker,
  onFileInputChange,
  onRemoveImage,
  onSubmit,
  onSendVoice,
  onMention
}: {
  inputRef: React.RefObject<NativeChatComposerInput | null>
  fileInputRef?: React.RefObject<HTMLInputElement | null>
  initialValue: string
  accountId: AccountId
  person: ContactView
  peerUnavailable: boolean
  canSend: boolean
  statusHint: string | null
  hintId: string
  replyingTo?: MessageView | null
  quotedMessage?: MessageQuoteReference | null
  aboveComposer?: React.ReactNode
  /** The `@` bot list and its permission prompt, drawn right above the card. */
  composerPopover?: React.ReactNode
  mentionHints?: readonly MentionLabelHint[]
  imageAttachments?: readonly ChatImageAttachment[]
  documents?: ChatDocuments
  attachmentNotice?: string | null
  isDraggingImages?: boolean
  onClearReply: () => void
  onSelect?: (input: NativeChatComposerInput) => void
  onChange: (input: NativeChatComposerInput) => void
  onKeyDownCapture: (event: React.KeyboardEvent<HTMLDivElement>) => void
  onPasteCapture?: (event: React.ClipboardEvent<HTMLDivElement>) => void
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void
  onDragLeave?: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void
  onOpenImagePicker?: () => void
  onFileInputChange?: (event: React.ChangeEvent<HTMLInputElement>) => void
  onRemoveImage?: (id: string) => void
  onSubmit: () => void
  onSendVoice?: (voice: ChatVoiceAttachment) => void
  onMention: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const personName = contactDisplayName(person)
  const edit = useMessageEdit()
  const voiceRecorder = useVoiceRecorder({
    disabled: peerUnavailable || Boolean(edit?.target),
    scopeKey: person.id,
    draftRef: inputRef
  })
  const { locale: voiceLocale } = useVoiceLanguage()
  const isVoiceRailActive = voiceRecorder.state.phase !== 'idle'

  const handleVoiceTranscribe = (): void => {
    void voiceRecorder.finishForTranscription(voiceLocale).then((text) => {
      if (!text) {
        return
      }
      const input = inputRef.current
      if (!input) {
        return
      }
      const next = appendVoiceTranscript(input.value, text)
      writeNativeChatComposerText(input, next, next.length)
      onChange(input)
    })
  }

  const handleSendVoice = (): void => {
    void voiceRecorder.finishForVoiceMessage().then((voice) => {
      if (voice) {
        onSendVoice?.(voice)
      }
    })
  }
  return (
    <NativeChatComposerColumn>
      <MentionComposerColumn
        data-contact-composer-column=""
        className="mx-auto w-full max-w-(--chat-content-max-width)"
      >
        {aboveComposer}
        <NativeChatComposerCard
          voiceActive={isVoiceRailActive && !edit?.target}
          popover={composerPopover ?? null}
          onDragOver={edit?.target ? undefined : onDragOver}
          onDragLeave={edit?.target ? undefined : onDragLeave}
          onDrop={edit?.target ? undefined : onDrop}
          className={cn('people-composer', isDraggingImages && 'bg-muted')}
        >
          {fileInputRef && onFileInputChange ? (
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              data-chat-image-input=""
              onChange={onFileInputChange}
            />
          ) : null}
          {edit?.target ? (
            <MessageEditField
              session={edit}
              message={edit.target}
              tools={
                <>
                  <NativeChatAttachButton disabled onAttach={onOpenImagePicker ?? (() => {})} />
                  <Button
                    type="button"
                    variant="composer-icon"
                    size="composer-icon"
                    aria-label={t('people.chat.mention', 'Mention')}
                    disabled
                  >
                    <AtSign className="size-3.5" />
                  </Button>
                </>
              }
            />
          ) : null}
          <div hidden={!!edit?.target}>
            {quotedMessage ? (
              <ConversationQuotePreviewBar quote={quotedMessage} onCancel={onClearReply} />
            ) : replyingTo ? (
              <div className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-2xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {t('people.chat.replyingTo', 'Replying to')}{' '}
                  <span className="font-medium text-foreground">
                    {replyingTo.senderId === accountId ? t('bots.groups.you', 'You') : personName}
                  </span>
                  : {replyingTo.body}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('people.chat.cancelReply', 'Cancel reply')}
                  onClick={onClearReply}
                >
                  <X className="size-3" />
                </Button>
              </div>
            ) : null}
            {onRemoveImage ? (
              <ChatImageAttachmentStrip
                attachments={imageAttachments}
                onRemove={onRemoveImage}
                notice={attachmentNotice}
              />
            ) : null}
            <StagedChatDocuments documents={documents} />
            <VoiceRecordingRail
              state={voiceRecorder.state}
              readLevel={voiceRecorder.readLevel}
              onCancel={voiceRecorder.cancel}
              onTranscribe={handleVoiceTranscribe}
              onSend={onSendVoice ? handleSendVoice : undefined}
              onRetry={() => void voiceRecorder.start()}
            />
            <div
              inert={isVoiceRailActive}
              aria-hidden={isVoiceRailActive || undefined}
              className="voice-recording-draft"
            >
              <NativeChatPromptEditor
                inputRef={inputRef}
                initialValue={initialValue}
                disabled={peerUnavailable || documents?.busy === true}
                mentionHints={mentionHints}
                placeholder={
                  peerUnavailable
                    ? t(
                        'people.chat.peerUnavailable',
                        'This person is no longer available to message.'
                      )
                    : t('people.chat.placeholder', 'Message {{name}}', { name: personName })
                }
                aria-describedby={statusHint ? hintId : undefined}
                onSelect={onSelect ?? ignoreSelection}
                onChange={onChange}
                onPasteCapture={onPasteCapture}
                onKeyDownCapture={(event) => {
                  if (
                    imageAttachments?.length ||
                    quotedMessage ||
                    replyingTo ||
                    documents?.files.length ||
                    !edit?.shortcut(event)
                  ) {
                    onKeyDownCapture(event)
                  }
                }}
                className={cn(
                  COMPOSER_EDITOR_MIN_HEIGHT,
                  COMPOSER_EDITOR_MAX_HEIGHT,
                  'scrollbar-sleek w-full overflow-y-auto bg-transparent px-0 py-0 text-sm leading-[1.45] text-chat-foreground-strong outline-none'
                )}
              />
              <div
                className={`${COMPOSER_TOOLBAR_ROW_OFFSET} flex items-center justify-between gap-2 text-chat-foreground-faint`}
              >
                <div className="flex items-center gap-0.5">
                  {onOpenImagePicker ? (
                    <NativeChatAttachButton
                      disabled={peerUnavailable}
                      onAttach={onOpenImagePicker}
                    />
                  ) : null}
                  <AddChatDocumentButton documents={documents} />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="composer-icon"
                        size="composer-icon"
                        disabled={peerUnavailable}
                        aria-label={t('people.chat.mention', 'Mention')}
                        onClick={onMention}
                      >
                        <AtSign className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={4}>
                      {t('people.chat.mention', 'Mention')}
                    </TooltipContent>
                  </Tooltip>
                  {statusHint ? (
                    <span
                      id={hintId}
                      className="ml-1.5 truncate text-2xs text-chat-foreground-faint"
                    >
                      {statusHint}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <NativeChatDictationButton
                    disabled={peerUnavailable}
                    isDictating={false}
                    isHoldMode={false}
                    onToggle={() => void voiceRecorder.start()}
                    onHoldStart={() => void voiceRecorder.start()}
                    onHoldEnd={() => {}}
                  />
                  <NativeChatComposerPrimaryButton
                    aria-label={t('people.chat.send', 'Send message')}
                    title={t('people.chat.sendHint', 'Enter to send, Shift+Enter for a new line')}
                    disabled={
                      peerUnavailable || documents?.busy || (!canSend && !documents?.files.length)
                    }
                    onClick={onSubmit}
                  >
                    <ArrowUp className="size-4" />
                  </NativeChatComposerPrimaryButton>
                </div>
              </div>
            </div>
          </div>
        </NativeChatComposerCard>
        {/* The bot composer's context row height, so People and Bots composers end at the same line. */}
        <NativeChatComposerFooter>{null}</NativeChatComposerFooter>
      </MentionComposerColumn>
    </NativeChatComposerColumn>
  )
}
