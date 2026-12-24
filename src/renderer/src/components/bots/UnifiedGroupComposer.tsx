import { MessageEditField, useMessageEdit } from '../people/message-edit'
import { MentionComposerColumn } from '../people/composer/MentionComposerColumn'
import { ArrowUp } from 'lucide-react'
import { AtSign } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ChatImageAttachment,
  ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { ConversationQuotePreviewBar } from '../conversations/message-actions/ConversationQuotePreviewBar'
import type { MessageQuoteReference } from '../conversations/message-actions/message-quote-model'
import { ComposerHolidayTool } from '@/components/native-chat/composer/holiday/ComposerHolidayDecoration'
import { NativeChatAttachButton } from '../native-chat/composer/controls/NativeChatAttachButton'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatDictationButton } from '../native-chat/composer/controls/NativeChatDictationButton'
import {
  COMPOSER_EDITOR_MAX_HEIGHT,
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../native-chat/composer/editor/NativeChatComposerCard'
import { ChatImageAttachmentStrip } from '../people/composer/ChatImageAttachmentStrip'
import { MentionHighlightTextarea } from '../people/composer/MentionHighlightTextarea'
import type { MentionLabelHint } from '../people/message-mention-segments'
import { useVoiceLanguage } from '../voice/use-voice-language'
import { useVoiceRecorder } from '../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../voice/VoiceRecordingRail'
import { appendVoiceTranscript } from '../voice/voice-transcription'
import type { UnifiedGroupMentionCandidate } from './unified-group-mentions'
import { UnifiedGroupMentionPicker } from './UnifiedGroupChatParts'
import { StagedChatDocuments } from '../conversations/files/ChatDocumentAttachments'
import type { ChatDocuments } from '../conversations/files/use-chat-documents'

export function UnifiedGroupComposer({
  group,
  localBots,
  inputRef,
  fileInputRef,
  draft,
  isClosed,
  canSend,
  mentionHints,
  mentionOpen,
  mentionStatus,
  mentionCandidates,
  activeMentionIndex,
  quotedMessage,
  images,
  documents,
  imageNotice,
  isDraggingImages,
  aboveComposer,
  slashPopover,
  onClearQuote,
  onHoverMentionIndex,
  onPickMention,
  onDraftChange,
  onCaretChange,
  onKeyDown,
  onPasteCapture,
  onDragOver,
  onDragLeave,
  onDrop,
  onOpenFilePicker,
  onFileInputChange,
  onRemoveImage,
  onInsertAtMention,
  onSendVoice,
  onSubmit
}: {
  group: GroupConversationView
  localBots: readonly Bot[]
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  fileInputRef: React.RefObject<HTMLInputElement | null>
  draft: string
  isClosed: boolean
  canSend: boolean
  mentionHints: readonly MentionLabelHint[]
  mentionOpen: boolean
  mentionStatus?: React.ReactNode
  mentionCandidates: readonly UnifiedGroupMentionCandidate[]
  activeMentionIndex: number
  quotedMessage: MessageQuoteReference | null
  documents?: ChatDocuments
  images: readonly ChatImageAttachment[]
  imageNotice: string | null
  isDraggingImages: boolean
  aboveComposer?: React.ReactNode
  /** The `/` palette and what its commands open: the private summary and the task form. */
  slashPopover?: React.ReactNode
  onClearQuote: () => void
  onHoverMentionIndex: (index: number) => void
  onPickMention: (candidate: UnifiedGroupMentionCandidate) => void
  onDraftChange: (value: string, caret: number) => void
  onCaretChange: (caret: number) => void
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onPasteCapture?: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void
  onDragLeave?: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void
  onOpenFilePicker: () => void
  onFileInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  onRemoveImage: (id: string) => void
  onInsertAtMention: () => void
  onSendVoice?: (voice: ChatVoiceAttachment) => void
  onSubmit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const edit = useMessageEdit()
  const voiceRecorder = useVoiceRecorder({
    disabled: isClosed || Boolean(edit?.target),
    scopeKey: group.id,
    draftRef: inputRef
  })
  const { locale: voiceLocale } = useVoiceLanguage()
  const isVoiceRailActive = voiceRecorder.state.phase !== 'idle'

  const handleVoiceTranscribe = (): void => {
    void voiceRecorder.finishForTranscription(voiceLocale).then((text) => {
      if (!text) {
        return
      }
      const next = appendVoiceTranscript(draft, text)
      onDraftChange(next, next.length)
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
    <NativeChatComposerColumn contextRow={false}>
      <MentionComposerColumn
        data-group-composer-column=""
        className="relative mx-auto w-full max-w-(--chat-content-max-width)"
      >
        {aboveComposer}
        <NativeChatComposerCard
          contextRow={false}
          voiceActive={isVoiceRailActive && !edit?.target}
          popover={
            edit?.target ? null : (
              <>
                {mentionOpen ? (
                  <UnifiedGroupMentionPicker
                    status={mentionStatus}
                    candidates={mentionCandidates}
                    activeIndex={activeMentionIndex}
                    localBots={localBots}
                    groupBots={group.botMembers.filter((b) => b.membershipState === 'active')}
                    onHoverIndex={onHoverMentionIndex}
                    onPick={onPickMention}
                  />
                ) : null}
                {slashPopover}
              </>
            )
          }
          onDragOver={edit?.target ? undefined : onDragOver}
          onDragLeave={edit?.target ? undefined : onDragLeave}
          onDrop={edit?.target ? undefined : onDrop}
          className={cn('people-composer', isDraggingImages && 'bg-muted')}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            data-chat-file-input=""
            onChange={onFileInputChange}
          />
          {edit?.target ? (
            <MessageEditField
              session={edit}
              message={edit.target}
              tools={
                <>
                  <NativeChatAttachButton disabled onAttach={onOpenFilePicker ?? (() => {})} />
                  <Button
                    type="button"
                    variant="composer-icon"
                    size="composer-icon"
                    aria-label={t('people.chat.mention', 'Mention')}
                    disabled
                  >
                    <AtSign className="size-3.5" />
                  </Button>
                  <ComposerHolidayTool />
                </>
              }
            />
          ) : null}
          <div hidden={!!edit?.target}>
            {quotedMessage ? (
              <ConversationQuotePreviewBar quote={quotedMessage} onCancel={onClearQuote} />
            ) : null}
            <ChatImageAttachmentStrip
              attachments={images}
              onRemove={onRemoveImage}
              notice={imageNotice}
            />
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
              <MentionHighlightTextarea
                textareaRef={inputRef}
                rows={1}
                value={draft}
                disabled={isClosed || documents?.busy}
                mentionHints={mentionHints}
                placeholder={t('bots.groups.messagePlaceholder', 'Message {{title}}', {
                  title: group.title
                })}
                onChange={(event) => {
                  onDraftChange(
                    event.target.value,
                    event.target.selectionStart ?? event.target.value.length
                  )
                }}
                onSelect={(event) => {
                  onCaretChange(
                    event.currentTarget.selectionStart ?? event.currentTarget.value.length
                  )
                }}
                onPasteCapture={onPasteCapture}
                onKeyDown={(event) => {
                  if (
                    mentionOpen ||
                    images.length ||
                    quotedMessage ||
                    documents?.files.length ||
                    !edit?.shortcut(event)
                  ) {
                    onKeyDown(event)
                  }
                }}
                className={cn(
                  COMPOSER_EDITOR_MIN_HEIGHT,
                  COMPOSER_EDITOR_MAX_HEIGHT,
                  // A long group name must not open the empty composer to a second line.
                  'w-full bg-transparent px-0 py-0 text-sm leading-[1.45] text-chat-foreground-strong placeholder:truncate placeholder:text-muted-foreground outline-none'
                )}
              />
              <div
                className={`${COMPOSER_TOOLBAR_ROW_OFFSET} flex items-center justify-between gap-2 text-chat-foreground-faint`}
              >
                <div className="flex items-center gap-0.5">
                  <NativeChatAttachButton disabled={isClosed} onAttach={onOpenFilePicker} />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="composer-icon"
                        size="composer-icon"
                        aria-label={t('people.chat.mention', 'Mention')}
                        onClick={onInsertAtMention}
                      >
                        <AtSign className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={4}>
                      {t('people.chat.mention', 'Mention')}
                    </TooltipContent>
                  </Tooltip>
                  <ComposerHolidayTool />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <NativeChatDictationButton
                    disabled={isClosed}
                    isDictating={false}
                    isHoldMode={false}
                    onToggle={() => void voiceRecorder.start()}
                    onHoldStart={() => void voiceRecorder.start()}
                    onHoldEnd={() => {}}
                  />
                  <NativeChatComposerPrimaryButton
                    aria-label={t('people.chat.send', 'Send message')}
                    disabled={!canSend}
                    onClick={onSubmit}
                  >
                    <ArrowUp className="size-4" />
                  </NativeChatComposerPrimaryButton>
                </div>
              </div>
            </div>
          </div>
        </NativeChatComposerCard>
      </MentionComposerColumn>
    </NativeChatComposerColumn>
  )
}
