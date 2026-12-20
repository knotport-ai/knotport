import { MentionComposerColumn } from '../composer/MentionComposerColumn'
import { ArrowUp, AtSign, Plus } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  ChatImageAttachment,
  ChatVoiceAttachment
} from '../../../../../shared/conversations/chat-attachments'
import { NativeChatComposerFooter } from '../../native-chat/composer/controls/NativeChatComposerFooter'
import { NativeChatComposerPrimaryButton } from '../../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatDictationButton } from '../../native-chat/composer/controls/NativeChatDictationButton'
import {
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../../native-chat/composer/editor/NativeChatComposerCard'
import { NativeChatDock } from '../../native-chat/pane/dock/NativeChatDock'
import { useVoiceLanguage } from '../../voice/use-voice-language'
import { useVoiceRecorder } from '../../voice/use-voice-recorder'
import { VoiceRecordingRail } from '../../voice/VoiceRecordingRail'
import { appendVoiceTranscript } from '../../voice/voice-transcription'
import { ChatImageAttachmentStrip } from '../composer/ChatImageAttachmentStrip'
import { MentionHighlightTextarea } from '../composer/MentionHighlightTextarea'
import { extractImageFilesFromClipboard } from '../composer/chat-image-attachments'
import { ConversationQuotePreviewBar } from '../../conversations/message-actions/ConversationQuotePreviewBar'
import type { MessageQuoteReference } from '../../conversations/message-actions/message-quote-model'
import type { MentionLabelHint } from '../message-mention-segments'
import type { PrivateTransportMode } from './private-mode-types'

const EMPTY_STAGED_IMAGES: readonly ChatImageAttachment[] = []

export type PrivateModeComposerProps = {
  peerName: string
  draft: string
  canSend: boolean
  keyChanged: boolean
  activeTransport: PrivateTransportMode
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>
  aboveComposer?: React.ReactNode
  /** The `@` bot list and its permission prompt, drawn right above the card. */
  composerPopover?: React.ReactNode
  mentionHints?: readonly MentionLabelHint[]
  stagedImages?: readonly ChatImageAttachment[]
  attachmentNotice?: string | null
  quotedMessage?: MessageQuoteReference | null
  onClearQuote?: () => void
  onDraftChange: (value: string, caret: number) => void
  onCaretSelect?: (value: string, caret: number) => void
  onMentionKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean
  onMentionClick?: () => void
  onSend: () => void
  onSendVoice?: (voice: ChatVoiceAttachment) => void
  onFileSelected: (file: File) => void
  onFilesSelected?: (files: readonly File[]) => void
  onRemoveStagedImage?: (id: string) => void
}

export function PrivateModeComposer({
  peerName,
  draft,
  canSend,
  keyChanged,
  activeTransport,
  textareaRef,
  aboveComposer,
  composerPopover,
  mentionHints,
  stagedImages = EMPTY_STAGED_IMAGES,
  attachmentNotice = null,
  quotedMessage = null,
  onClearQuote,
  onDraftChange,
  onCaretSelect,
  onMentionKeyDown,
  onMentionClick,
  onSend,
  onSendVoice,
  onFileSelected,
  onFilesSelected,
  onRemoveStagedImage
}: PrivateModeComposerProps): React.JSX.Element {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null)
  const activeTextareaRef = textareaRef ?? internalTextareaRef
  const voiceRecorder = useVoiceRecorder({
    disabled: keyChanged,
    scopeKey: peerName,
    draftRef: activeTextareaRef
  })
  const { locale: voiceLocale } = useVoiceLanguage()
  const isVoiceRailActive = voiceRecorder.state.phase !== 'idle'
  const [isDragging, setIsDragging] = useState(false)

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

  const dispatchPickedFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0 || keyChanged) {
        return
      }
      if (onFilesSelected) {
        onFilesSelected(files)
        return
      }
      for (const file of files) {
        onFileSelected(file)
      }
    },
    [keyChanged, onFileSelected, onFilesSelected]
  )

  return (
    <NativeChatDock keepFloatingTerminalTriggerClear>
      <NativeChatComposerColumn>
        <MentionComposerColumn
          data-private-composer-column=""
          className="mx-auto w-full max-w-(--chat-content-max-width)"
        >
          {aboveComposer}
          <NativeChatComposerCard
            voiceActive={isVoiceRailActive}
            popover={composerPopover ?? null}
            onDragOver={(event) => {
              if (!keyChanged && Array.from(event.dataTransfer.types ?? []).includes('Files')) {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'copy'
                setIsDragging(true)
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setIsDragging(false)
              }
            }}
            onDrop={(event) => {
              setIsDragging(false)
              if (keyChanged) {
                return
              }
              const dropped: File[] = event.dataTransfer.files
                ? Array.from(event.dataTransfer.files)
                : []
              if (dropped.length > 0) {
                event.preventDefault()
                dispatchPickedFiles(dropped)
              }
            }}
            className={cn(isDragging && 'border-primary/60 ring-1 ring-primary/30')}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              data-private-file-input=""
              onChange={(event) => {
                const picked = Array.from(event.currentTarget.files ?? [])
                event.currentTarget.value = ''
                dispatchPickedFiles(picked)
              }}
            />
            {quotedMessage && onClearQuote ? (
              <ConversationQuotePreviewBar quote={quotedMessage} onCancel={onClearQuote} />
            ) : null}
            {onRemoveStagedImage ? (
              <ChatImageAttachmentStrip
                attachments={stagedImages}
                onRemove={onRemoveStagedImage}
                notice={attachmentNotice}
              />
            ) : null}
            {isVoiceRailActive ? (
              <VoiceRecordingRail
                state={voiceRecorder.state}
                readLevel={voiceRecorder.readLevel}
                onCancel={voiceRecorder.cancel}
                onTranscribe={handleVoiceTranscribe}
                onSend={onSendVoice ? handleSendVoice : undefined}
                onRetry={() => void voiceRecorder.start()}
              />
            ) : null}
            <div
              hidden={isVoiceRailActive}
              className={cn('voice-recording-draft', isVoiceRailActive && 'hidden')}
            >
              <MentionHighlightTextarea
                textareaRef={activeTextareaRef}
                value={draft}
                disabled={keyChanged}
                rows={1}
                mentionHints={mentionHints}
                data-private-composer-input=""
                placeholder={
                  keyChanged
                    ? t(
                        'people.privateMode.composerBlocked',
                        'Verify the changed safety key before sending private messages.'
                      )
                    : t(
                        'people.privateMode.composerPlaceholder',
                        'Send a private message to {{name}}',
                        {
                          name: peerName
                        }
                      )
                }
                onChange={(event) =>
                  onDraftChange(
                    event.currentTarget.value,
                    event.currentTarget.selectionStart ?? event.currentTarget.value.length
                  )
                }
                onSelect={(event) =>
                  onCaretSelect?.(
                    event.currentTarget.value,
                    event.currentTarget.selectionStart ?? event.currentTarget.value.length
                  )
                }
                onPasteCapture={(event) => {
                  if (keyChanged) {
                    return
                  }
                  const pasted = extractImageFilesFromClipboard(event.clipboardData)
                  if (pasted.length > 0) {
                    event.preventDefault()
                    dispatchPickedFiles(pasted)
                  }
                }}
                onKeyDown={(event) => {
                  if (onMentionKeyDown?.(event)) {
                    return
                  }
                  if (
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    onSend()
                  }
                }}
                className={`scrollbar-sleek ${COMPOSER_EDITOR_MIN_HEIGHT} max-h-40 w-full resize-none bg-transparent px-0 py-0 text-sm leading-[1.45] text-chat-foreground-strong outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60`}
              />
              <div
                className={`${COMPOSER_TOOLBAR_ROW_OFFSET} flex items-center justify-between gap-2 text-chat-foreground-faint`}
              >
                <div className="flex min-w-0 items-center gap-0.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="composer-icon"
                        size="composer-icon"
                        disabled={keyChanged}
                        data-private-attach-button=""
                        aria-label={t('people.privateMode.attachFile', 'Send private file')}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Plus className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={4}>
                      {t(
                        'people.privateMode.attachFileTooltip',
                        'Send private file (up to 100 MiB via relay, larger requires direct P2P)'
                      )}
                    </TooltipContent>
                  </Tooltip>
                  {onMentionClick ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="composer-icon"
                          size="composer-icon"
                          disabled={keyChanged}
                          data-private-mention-button=""
                          aria-label={t('people.chat.mention', 'Mention')}
                          onClick={onMentionClick}
                        >
                          <AtSign className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('people.chat.mention', 'Mention')}
                      </TooltipContent>
                    </Tooltip>
                  ) : null}
                  <span className="ml-1 truncate text-2xs text-muted-foreground">
                    {activeTransport === 'offline_queued'
                      ? t(
                          'people.privateMode.delivery.queuedLocally',
                          'Queued locally · delivers when peer is online (zero server storage)'
                        )
                      : t(
                          'people.privateMode.zeroServerHint',
                          'Local-only history · never synced to cloud'
                        )}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <NativeChatDictationButton
                    disabled={keyChanged}
                    isDictating={false}
                    isHoldMode={false}
                    onToggle={() => void voiceRecorder.start()}
                    onHoldStart={() => void voiceRecorder.start()}
                    onHoldEnd={() => {}}
                  />
                  <NativeChatComposerPrimaryButton
                    aria-label={t('people.privateMode.send', 'Send private message')}
                    disabled={!canSend}
                    data-private-send-button=""
                    onClick={onSend}
                  >
                    <ArrowUp className="size-4" />
                  </NativeChatComposerPrimaryButton>
                </div>
              </div>
            </div>
          </NativeChatComposerCard>
          {/* Matches the main chat and DM footer height so Private Mode aligns with right-pane item composers. */}
          <NativeChatComposerFooter>{null}</NativeChatComposerFooter>
        </MentionComposerColumn>
      </NativeChatComposerColumn>
    </NativeChatDock>
  )
}
