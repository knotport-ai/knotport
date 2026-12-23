import { nativeChatEditorClass } from './native-chat-editor-class'
import { useResendField } from '../resend/NativeChatResendField'
import { NativeChatPromptEditor } from './NativeChatPromptEditor'
import {
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from './NativeChatComposerCard'
import { notifyNativeChatComposerState } from '../focus/native-chat-composer-mount'
import {
  writeNativeChatComposerText,
  type NativeChatComposerInput
} from './native-chat-composer-input'
import { BotHomeNextActions } from '@/components/bots/home-chat/BotHomeNextActions'
import { useVisibleComposerPicker } from '../pickers/use-visible-composer-picker'
import { useCallback, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { flushSync } from 'react-dom'
import { cn } from '@/lib/class-names'
import { NativeChatComposerMenus } from '../pickers/NativeChatComposerMenus'
import { NativeChatComposerActions } from '../controls/NativeChatComposerActions'
import { NativeChatComposerNotices } from '../controls/NativeChatComposerNotices'
import { NativeChatReplyStrip } from '../reply/NativeChatReplyStrip'
import { NativeChatImageAttachmentPreview } from '../../attachments/chips/NativeChatImageAttachmentPreview'

import { useNativeChatComposerDraftUnsaved } from '../../drafts/use-native-chat-draft-unsaved'
import { useNativeChatComposerGlow } from '../../native-chat-composer-glow'
import { nativeChatComposerPlaceholder } from '../controls/native-chat-composer-placeholder'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { NativeChatComposerFieldProps } from '../../native-chat-composer-field-props'
import { imeComposedSegment } from '@/lib/text-input/ime/ime-composed-segment'
import {
  acceptNativeChatPromptSuggestion,
  insertNativeChatPromptSuggestion
} from './native-chat-prompt-suggestion-accept'
import { NativeChatPromptSuggestionBadge } from './NativeChatPromptSuggestionBadge'
import { useSuggestionRises } from '../../streaming-text/NativeChatRiseText'
import { useNativeChatDockJoinedCard } from '../../pane/dock/native-chat-dock-joined-card'

function noop(): void {}

export type { NativeChatComposerFieldProps } from '../../native-chat-composer-field-props'

export function NativeChatComposerField({
  showStarterPrompts,
  editSession,
  draftScopeKey,
  positionTarget,
  textareaRef,
  draft,
  disabled,
  hasPty,
  canSend,
  placeholderHint,
  idleHint,
  promptSuggestion,
  autocomplete: picker,
  mentionFiles,
  activeSuggestion,
  notices,
  imageAttachments,
  numberImages = false,
  attachmentEnvironmentId,
  sendButtonDisabled,
  sendPending = false,
  isWorking,
  hasDraft = false,
  isStopping = false,
  afterStop,
  attachDisabled,
  dictationDisabled,
  isDictating,
  imeEnterGesture,
  onDraftChange,
  onTextareaSelect,
  onKeyDown,
  onImeSettled,
  onPaste,
  pickerListboxId,
  onChoosePickerItem,
  onRetrySkills,
  onChooseMentionFile,
  onHoverMentionOption,
  onRemoveImageAttachment,
  onAttach,
  onDictationToggle,
  onDictationHoldStart,
  onDictationHoldEnd,
  onSend,
  steerPreview = null,
  onSteerPreview,
  onStop,
  goalMode,
  launchPrompt,
  workspaceFooter,
  voiceRecordingRail,
  voiceRecordingActive = false,
  sideChat,
  ...controls
}: NativeChatComposerFieldProps): React.JSX.Element {
  const t = useTranslate()
  const { autocomplete, setComposing } = useVisibleComposerPicker(picker, mentionFiles)
  // Save is disabled and so never focused: the box names why too, so Enter doing nothing is explained.
  const saveReasonId = useId()
  const saveReason = editSession && sendButtonDisabled ? editSession.saveBlockedReason : undefined
  const draftNotSaved = useNativeChatComposerDraftUnsaved(draftScopeKey)
  const glowing = useNativeChatComposerGlow(draftScopeKey)
  const optionCount =
    autocomplete.mode === 'slash'
      ? autocomplete.items.length
      : autocomplete.mode === 'mention'
        ? mentionFiles.files.length
        : 0
  // Value the IME started from, and whether a programmatic clear was dropped on top of it.
  const compositionBaseRef = useRef('')
  const imageRow = useMemo(() => imageAttachments.map(({ id }) => id), [imageAttachments])
  const droppedDraftClearRef = useRef(false)
  // Remember the editor’s last draft because chip node views can flushSync a render before its onChange publishes.
  const editorDraftRef = useRef<string | null>(null)

  const settleImeValue = (element: NativeChatComposerInput): void => {
    if (droppedDraftClearRef.current) {
      droppedDraftClearRef.current = false
      element.value = imeComposedSegment(compositionBaseRef.current, element.value)
    }
    onImeSettled(element)
  }

  // Why: stable identities let the memoized editor and actions skip the per-keystroke render (#35836).
  const editorChange = useLatestHandler((input: NativeChatComposerInput) => {
    const value = input.value
    editorDraftRef.current = value
    onDraftChange(value, input)
  })
  const editorSelect = useLatestHandler(onTextareaSelect)
  // An open picker takes Tab first; another mode's hint outranks the suggestion.
  const suggestion = autocomplete.mode === 'none' ? promptSuggestion : undefined
  const placeholderSuggestion =
    !launchPrompt && !editSession && !goalMode?.active && placeholderHint == null && !disabled
      ? suggestion
      : undefined
  const suggestionRises = useSuggestionRises(placeholderSuggestion)
  // A disabled box already dims to half, so its hint keeps the faint tone.
  const showsIdleHint =
    idleHint != null &&
    !isWorking &&
    !disabled &&
    !launchPrompt &&
    !editSession &&
    !goalMode?.active &&
    placeholderHint == null &&
    suggestion == null
  const resend = useResendField(!launchPrompt && !editSession, textareaRef, isWorking)
  const editorKeyDownCapture = useLatestHandler((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      !imeEnterGesture.ownsKeyDown(event) &&
      !(autocomplete.mode === 'none' && !imeEnterGesture.isComposing() && resend.shortcut(event)) &&
      !acceptNativeChatPromptSuggestion(
        event,
        placeholderSuggestion,
        textareaRef.current,
        imeEnterGesture.isComposing
      )
    ) {
      onKeyDown(event)
    }
  })
  const acceptSuggestion = useLatestHandler(() => {
    insertNativeChatPromptSuggestion(
      placeholderSuggestion,
      textareaRef.current,
      imeEnterGesture.isComposing
    )
  })
  const editorBlur = useLatestHandler(() => {
    const compositionWasActive = imeEnterGesture.isComposing()
    setComposing(false)
    imeEnterGesture.reset()
    if (compositionWasActive) {
      settleImeValue(textareaRef.current!)
    }
    notifyNativeChatComposerState()
  })
  const editorCompositionStart = useLatestHandler(() => {
    if (imeEnterGesture.isComposing()) {
      imeEnterGesture.setComposing(false)
      // Settle the interrupted composition before the new one takes browser ownership.
      flushSync(() => settleImeValue(textareaRef.current!))
    }
    compositionBaseRef.current = textareaRef.current!.value
    setComposing(true)
    imeEnterGesture.setComposing(true)
  })
  const editorCompositionEnd = useLatestHandler(() => {
    setComposing(false)
    const compositionWasActive = imeEnterGesture.isComposing()
    imeEnterGesture.setComposing(false)
    if (compositionWasActive) {
      settleImeValue(textareaRef.current!)
    }
    notifyNativeChatComposerState()
  })
  const editorPaste = useLatestHandler(onPaste)
  const attach = useLatestHandler(onAttach)
  const dictationToggle = useLatestHandler(onDictationToggle)
  const dictationHoldStart = useLatestHandler(onDictationHoldStart)
  const dictationHoldEnd = useLatestHandler(onDictationHoldEnd)
  const send = useLatestHandler(onSend)
  const runSteerPreview = useLatestHandler(onSteerPreview ?? noop)
  const stop = useLatestHandler(onStop ?? noop)
  const exitGoalMode = useLatestHandler(goalMode?.exit ?? noop)

  // Browser owns the provisional value; React synchronizes drafts only between IME sessions.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) {
      return
    }
    if (imeEnterGesture.isComposing()) {
      // Remember async send clears during composition so sent text cannot leak into the next message; other drafts still yield to IME.
      droppedDraftClearRef.current =
        droppedDraftClearRef.current || (draft === '' && textarea.value !== '')
      return
    }
    droppedDraftClearRef.current = false
    if (draft !== editorDraftRef.current && textarea.value !== draft) {
      textarea.value = draft
    }
    editorDraftRef.current = draft
  }, [draft, imeEnterGesture, textareaRef])

  // Stable so the memoized option pickers keep their identity.
  const focusComposer = useCallback(() => textareaRef.current?.focus(), [textareaRef])
  // A launch prompt sits in a popover, so it takes the app's surface instead of the chat's.
  const launch = launchPrompt !== undefined
  // A queued-message edit sits inside its queue row, so it skips the dock's strip, gutter and column.
  const docked = !launch && !editSession
  const card = useRef<HTMLDivElement>(null)
  const joined = useNativeChatDockJoinedCard('composer')
  const joinedCard = docked ? joined : null

  return (
    <NativeChatComposerColumn docked={docked} launch={launch}>
      {!resend.editor && !voiceRecordingActive && (
        <NativeChatComposerMenus
          autocomplete={autocomplete}
          mention={mentionFiles}
          activeIndex={activeSuggestion}
          listboxId={pickerListboxId}
          onChooseItem={onChoosePickerItem}
          onRetrySkills={onRetrySkills}
          onChooseMention={onChooseMentionFile}
          onHoverMention={onHoverMentionOption}
        />
      )}
      <NativeChatComposerNotices
        notices={notices.filter((notice) => !notice.signIn)}
        onDismissed={focusComposer}
        className="mb-1.5"
      />
      {joinedCard}
      {!resend.editor &&
      showStarterPrompts &&
      !editSession &&
      joinedCard === null &&
      !disabled &&
      !isWorking &&
      !hasDraft &&
      !sendPending &&
      draft === '' &&
      imageAttachments.length === 0 ? (
        <BotHomeNextActions
          onChoose={(text) => {
            const input = textareaRef.current
            if (input && !input.disabled && input.value === '' && !imeEnterGesture.isComposing()) {
              writeNativeChatComposerText(input, text, text.length)
              editorChange(input)
            }
          }}
        />
      ) : null}
      <NativeChatComposerCard
        ref={card}
        launch={launch}
        editing={Boolean(editSession)}
        joined={joinedCard !== null}
        glowing={glowing}
        voiceActive={voiceRecordingActive && !resend.editor}
      >
        <NativeChatComposerNotices
          notices={notices.filter((notice) => notice.signIn)}
          className="mb-2"
        />
        {resend.editor}
        <div hidden={!!resend.editor} className={resend.editor ? 'hidden' : 'contents'}>
          <NativeChatReplyStrip
            scopeKey={draftScopeKey}
            agent={controls.agent}
            onDone={focusComposer}
          />
          {imageAttachments.length > 0 ? (
            <div
              data-native-chat-composer-images=""
              // Two whole rows of thumbnails, then it scrolls, so many images leave the text its room.
              className="scrollbar-sleek scrollbar-sleek-persistent mb-2 flex max-h-[126px] flex-wrap gap-2 overflow-y-auto pt-1.5 pr-1.5 pl-1"
            >
              {imageAttachments.map((attachment, index) => (
                <NativeChatImageAttachmentPreview
                  key={attachment.id}
                  attachment={attachment}
                  hostEnvironmentId={attachmentEnvironmentId}
                  notesScopeKey={draftScopeKey}
                  number={numberImages ? index + 1 : undefined}
                  onRemove={onRemoveImageAttachment}
                />
              ))}
            </div>
          ) : null}
          {voiceRecordingRail}
          <div
            inert={voiceRecordingActive}
            aria-hidden={voiceRecordingActive || undefined}
            data-suggestion-rises={suggestionRises ? '' : undefined}
            className="voice-recording-draft group/suggestion relative"
          >
            <NativeChatPromptEditor
              scopeKey={draftScopeKey}
              positionTarget={positionTarget}
              imageRow={imageRow}
              inputRef={textareaRef}
              isComposing={imeEnterGesture.isComposing}
              initialValue={draft}
              disabled={disabled}
              sideChat={sideChat}
              onChange={editorChange}
              onKeyDownCapture={editorKeyDownCapture}
              onBlur={editorBlur}
              onCompositionStart={editorCompositionStart}
              onCompositionEnd={editorCompositionEnd}
              onPasteCapture={editorPaste}
              onSelect={editorSelect}
              aria-expanded={autocomplete.mode !== 'none'}
              aria-controls={autocomplete.mode !== 'none' ? pickerListboxId : undefined}
              aria-describedby={saveReason ? saveReasonId : undefined}
              aria-activedescendant={
                optionCount > 0
                  ? `${pickerListboxId}-option-${Math.min(activeSuggestion, optionCount - 1)}`
                  : undefined
              }
              placeholder={
                launchPrompt
                  ? launchPrompt.placeholder
                  : editSession
                    ? t('components.native-chat.queuedMessages.editMessage', 'Edit message')
                    : goalMode?.active
                      ? t(
                          'components.native-chat.goal.placeholder',
                          'Describe your goal, define measurable outcomes for best results'
                        )
                      : (placeholderHint ??
                        suggestion ??
                        (isWorking ? null : idleHint) ??
                        nativeChatComposerPlaceholder(hasPty, canSend, afterStop, t, isWorking))
              }
              className={nativeChatEditorClass(launch, Boolean(editSession), showsIdleHint)}
            />
            {placeholderSuggestion ? (
              <NativeChatPromptSuggestionBadge
                suggestion={placeholderSuggestion}
                rises={suggestionRises}
                onAccept={acceptSuggestion}
              />
            ) : null}
          </div>
        </div>
        <div
          inert={voiceRecordingActive && !resend.editor}
          aria-hidden={(voiceRecordingActive && !resend.editor) || undefined}
          className={cn(
            'voice-recording-draft flex flex-wrap items-center gap-2',
            launch || editSession ? 'pt-0.5' : COMPOSER_TOOLBAR_ROW_OFFSET,
            // An empty launch prompt is one line; its controls appear once it has focus, content or live dictation.
            launch &&
              !isDictating &&
              draft === '' &&
              imageAttachments.length === 0 &&
              'hidden group-focus-within/composer:flex'
          )}
        >
          <NativeChatComposerActions
            primaryOverride={resend.primary}
            editSession={editSession}
            attachDisabled={!!resend.editor || attachDisabled}
            dictationDisabled={!!resend.editor || dictationDisabled}
            sendDisabled={sendButtonDisabled}
            saveReasonId={saveReasonId}
            sendPending={sendPending}
            draftNotSaved={draftNotSaved}
            isWorking={isWorking}
            hasDraft={!!resend.editor || hasDraft}
            isStopping={isStopping}
            isDictating={isDictating}
            onAttach={attach}
            onDictationToggle={dictationToggle}
            onDictationHoldStart={dictationHoldStart}
            onDictationHoldEnd={dictationHoldEnd}
            onSend={send}
            steerPreview={steerPreview}
            onSteerPreview={runSteerPreview}
            onStop={onStop ? stop : undefined}
            focusComposer={resend.focus ?? focusComposer}
            onExitGoalMode={goalMode?.active ? exitGoalMode : undefined}
            launchPrompt={launch}
            {...controls}
          />
        </div>
      </NativeChatComposerCard>
      {workspaceFooter}
    </NativeChatComposerColumn>
  )
}
