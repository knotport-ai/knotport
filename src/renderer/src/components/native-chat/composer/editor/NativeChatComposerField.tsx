import { NativeChatPromptEditor } from './NativeChatPromptEditor'
import { NativeChatComposerCard, NativeChatComposerColumn } from './NativeChatComposerCard'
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
  sendBlockedReason,
  sendPending = false,
  isWorking,
  hasDraft = false,
  alternateSend,
  isStopping = false,
  afterStop,
  attachDisabled,
  dictationDisabled,
  isDictating,
  isDictationHoldMode,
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
  steerInterrupts,
  onSteerPreview,
  onStop,
  sessionOptionsSurface,
  sessionOptionsSnapshot,
  contextUsage,
  sessionOptionsPickerRequest,
  harnessSwitch,
  goalMode,
  agent,
  launchPrompt,
  workspaceFooter,
  voiceRecordingRail,
  sideChat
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
  // A disabled box already dims to half, so its hint keeps the faint tone.
  const showsIdleHint =
    idleHint != null &&
    !disabled &&
    !launchPrompt &&
    !editSession &&
    !goalMode?.active &&
    placeholderHint == null &&
    suggestion == null
  const editorKeyDownCapture = useLatestHandler((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      !imeEnterGesture.ownsKeyDown(event) &&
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
      <NativeChatComposerNotices
        notices={notices.map((notice) =>
          // A dismissed row takes its focused × with it; the message box gets focus back.
          notice.onDismiss
            ? {
                ...notice,
                onDismiss: () => {
                  notice.onDismiss?.()
                  textareaRef.current?.focus()
                }
              }
            : notice
        )}
        className="mb-1.5"
      />
      {joinedCard}
      {showStarterPrompts &&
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
      >
        <NativeChatReplyStrip scopeKey={draftScopeKey} agent={agent} onDone={focusComposer} />
        {imageAttachments.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1.5">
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
        <div className="group/suggestion relative">
          {voiceRecordingRail ? <div className="mb-1.5">{voiceRecordingRail}</div> : null}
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
                      idleHint ??
                      nativeChatComposerPlaceholder(hasPty, canSend, afterStop, t))
            }
            // Let layout handle wrapping and touch targets; scroll after eight lines (a launch prompt: one line growing to six; a queued edit: one line growing to eight) without JavaScript measurement.
            // An empty launch prompt also grows to fit a wrapping placeholder: a paragraph-wide float that keeps its height, with a zero-width margin box so the caret line stays put.
            className={cn(
              'w-full bg-transparent text-sm outline-none',
              launch || editSession ? 'px-2 py-1' : 'px-0 py-0',
              launch
                ? 'min-h-7 max-h-[calc(6lh+0.5rem)] text-foreground placeholder:text-muted-foreground [&_p.is-editor-empty:only-child]:before:!h-auto [&_p.is-editor-empty:only-child]:before:w-full [&_p.is-editor-empty:only-child]:before:mr-[-100%]'
                : 'max-h-[calc(8lh+0.5rem)] text-chat-foreground-strong placeholder:text-chat-foreground-faint [[data-native-chat-dock-fit~=composer]_[data-native-chat-dock]:has([data-native-chat-question-card])_&]:max-h-[calc(3lh+0.5rem)]',
              // A room's own hint is a reminder, not a status, so it reads paler than faint text.
              showsIdleHint && '[&_p.is-editor-empty:only-child]:before:!text-chat-hint',
              !launch &&
                (editSession
                  ? 'min-h-7 pointer-coarse:min-h-11'
                  : 'min-h-6 pointer-coarse:min-h-10'),
              'overflow-y-auto scrollbar-sleek',
              // Why: the editor is a contenteditable, which `:disabled` never matches.
              '[&[contenteditable=false]]:cursor-not-allowed [&[contenteditable=false]]:opacity-50'
            )}
          />
          {placeholderSuggestion ? (
            <NativeChatPromptSuggestionBadge
              suggestion={placeholderSuggestion}
              onAccept={acceptSuggestion}
            />
          ) : null}
        </div>
        <div
          className={cn(
            'flex flex-wrap items-center gap-2',
            launch || editSession ? 'pt-0.5' : 'mt-2 -ml-1',
            // An empty launch prompt is one line; its controls appear once it has focus, content or live dictation.
            launch &&
              !isDictating &&
              draft === '' &&
              imageAttachments.length === 0 &&
              'hidden group-focus-within/composer:flex'
          )}
        >
          <NativeChatComposerActions
            editSession={editSession}
            attachDisabled={attachDisabled}
            dictationDisabled={dictationDisabled}
            sendDisabled={sendButtonDisabled}
            saveReasonId={saveReasonId}
            sendBlockedReason={sendBlockedReason}
            sendPending={sendPending}
            draftNotSaved={draftNotSaved}
            isWorking={isWorking}
            hasDraft={hasDraft}
            alternateSend={alternateSend}
            isStopping={isStopping}
            isDictating={isDictating}
            isDictationHoldMode={isDictationHoldMode}
            onAttach={attach}
            onDictationToggle={dictationToggle}
            onDictationHoldStart={dictationHoldStart}
            onDictationHoldEnd={dictationHoldEnd}
            onSend={send}
            steerPreview={steerPreview}
            steerInterrupts={steerInterrupts}
            onSteerPreview={runSteerPreview}
            onStop={onStop ? stop : undefined}
            sessionOptionsSurface={sessionOptionsSurface}
            sessionOptionsSnapshot={sessionOptionsSnapshot}
            contextUsage={contextUsage}
            sessionOptionsPickerRequest={sessionOptionsPickerRequest}
            harnessSwitch={harnessSwitch}
            focusComposer={focusComposer}
            onExitGoalMode={goalMode?.active ? exitGoalMode : undefined}
            launchPrompt={launch}
            {...(agent ? { agent } : {})}
          />
        </div>
      </NativeChatComposerCard>
      {workspaceFooter}
    </NativeChatComposerColumn>
  )
}
