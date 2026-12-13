// Lightweight conversation header and composer chrome for 1:1 People direct chat.
import { ArrowUp, AtSign, CloudOff, Lock, X } from 'lucide-react'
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
import { NativeChatSettingsButton } from '../native-chat/appearance/NativeChatSettingsButton'
import { NativeChatAttachButton } from '../native-chat/composer/controls/NativeChatAttachButton'
import { NativeChatComposerFooter } from '../native-chat/composer/controls/NativeChatComposerFooter'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatDictationButton } from '../native-chat/composer/controls/NativeChatDictationButton'
import {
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
import { ContactChatGroupAction } from './ContactChatGroupAction'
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

const HEADER_STYLE: React.CSSProperties & Record<'--knotport-pane-title-bg', string> = {
  '--knotport-pane-title-bg': 'var(--chat-canvas)'
}

export function ContactChatHeader({
  person,
  light,
  peerUnavailable,
  privateModeActive = false,
  peerPrivateActive = false,
  onSwitchToPrivate,
  privateModeControl
}: {
  person: ContactView
  light: boolean
  peerUnavailable: boolean
  privateModeActive?: boolean
  peerPrivateActive?: boolean
  onSwitchToPrivate?: () => void
  privateModeControl?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const personName = contactDisplayName(person)
  const showIncomingPrivateBanner = peerPrivateActive && !privateModeActive
  return (
    <div className="relative z-20 shrink-0" data-contact-chat-header-wrapper="">
      {showIncomingPrivateBanner ? (
        <div
          role="status"
          data-private-mode-incoming-banner=""
          className="flex items-center justify-between gap-2 border-b border-status-success-border/60 bg-status-success-background/60 px-4 py-1.5 text-xs text-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Lock className="size-3.5 shrink-0 text-status-success" aria-hidden />
            <span className="truncate">
              {t('people.privateMode.peerStartedBanner', '{{name}} started Private mode', {
                name: personName
              })}
            </span>
          </div>
          {onSwitchToPrivate ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              data-private-mode-switch-button=""
              onClick={onSwitchToPrivate}
              className="shrink-0"
            >
              {t('people.privateMode.switchToPrivate', 'Switch to Private')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="relative h-0 w-full">
        <header
          data-contact-chat-header=""
          data-pane-title-surface={light ? 'light' : 'dark'}
          style={HEADER_STYLE}
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-2 px-3 pt-1.5"
        >
          {peerUnavailable && !privateModeActive ? (
            <div className="pointer-events-auto mr-auto flex min-w-0 items-center rounded-lg bg-chat-canvas/85 px-2 py-0.5 text-2xs text-muted-foreground backdrop-blur-sm">
              <span className="truncate font-medium text-foreground/75">
                {t('people.chat.peerUnavailableShort', 'Unavailable')}
              </span>
            </div>
          ) : null}
          <div
            data-floating-chat-actions=""
            className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1 rounded-lg bg-chat-canvas/85 px-1.5 py-0.5 backdrop-blur-sm"
          >
            {privateModeControl}
            <NativeChatSettingsButton variant="ghost-muted" />
          </div>
        </header>
      </div>
    </div>
  )
}

export function ContactChatStatusBanners({
  reachable,
  error
}: {
  reachable: boolean
  error: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {!reachable ? (
        <div
          role="status"
          data-contact-chat-offline=""
          className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-1.5 text-xs text-chat-foreground-faint"
        >
          <CloudOff className="size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'people.chat.offlineBanner',
              'Can’t reach Knotport. Messages you send will wait and go out once reconnected.'
            )}
          </span>
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          data-contact-chat-error=""
          className="border-b border-border bg-muted/30 px-4 py-1.5 text-xs text-destructive"
        >
          {error}
        </div>
      ) : null}
    </>
  )
}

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
  onMention,
  onCreateGroup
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
  onCreateGroup?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const personName = contactDisplayName(person)
  const voiceRecorder = useVoiceRecorder({ disabled: peerUnavailable })
  const groupAction = { name: personName, disabled: peerUnavailable, onCreate: onCreateGroup }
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
      input.focus()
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
      <div
        data-contact-composer-column=""
        className="mx-auto w-full max-w-(--chat-content-max-width)"
      >
        {aboveComposer}
        <NativeChatComposerCard
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={cn(isDraggingImages && 'border-primary/60 ring-1 ring-primary/30')}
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
          {isVoiceRailActive ? (
            <div className="p-0.5">
              <VoiceRecordingRail
                state={voiceRecorder.state}
                allowVoiceMessage={Boolean(onSendVoice)}
                onCancel={voiceRecorder.cancel}
                onTranscribe={handleVoiceTranscribe}
                onSendVoice={onSendVoice ? handleSendVoice : undefined}
                onRetry={() => void voiceRecorder.start()}
              />
            </div>
          ) : null}
          <div className={cn(isVoiceRailActive && 'hidden')}>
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
              onKeyDownCapture={onKeyDownCapture}
              className="scrollbar-sleek min-h-6 max-h-[calc(8lh+0.5rem)] w-full overflow-y-auto bg-transparent px-0 py-0 text-sm leading-[1.45] text-chat-foreground-strong outline-none pointer-coarse:min-h-10"
            />
            <div className="mt-2 -ml-1 flex items-center justify-between gap-2 text-chat-foreground-faint">
              <div className="flex items-center gap-0.5">
                {onOpenImagePicker ? (
                  <NativeChatAttachButton disabled={peerUnavailable} onAttach={onOpenImagePicker} />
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
                <ContactChatGroupAction {...groupAction} />
                {statusHint ? (
                  <span id={hintId} className="ml-1.5 truncate text-2xs text-chat-foreground-faint">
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
        </NativeChatComposerCard>
        {/* The bot composer's context row height, so People and Bots composers end at the same line. */}
        <NativeChatComposerFooter>{null}</NativeChatComposerFooter>
      </div>
    </NativeChatComposerColumn>
  )
}
