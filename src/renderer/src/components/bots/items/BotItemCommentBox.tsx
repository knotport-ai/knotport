import { botItemCommentAttachmentInput } from './bot-item-comment-attachment-input'
// The item view's comment box: vertical composer sharing the main chat composer's exact geometry
// (rounded-[22px], 11/12/9/15 padding, min-h-6 editor, mirrored + / mic / send toolbar) above a
// matching h-5.5 outer footer strip (Item #<n> on left, item stepper on right) with identical pt-2 pb-[17px] outer spacing.
// Enter sends, Shift+Enter
// adds a line; images paste, drop or attach as thumbnails with an "Image #N" pill at the caret,
// other files as `@path` pills. Uploads go to the item's chat on the bot's host.
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { ArrowUp } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useImeEnterGestureOwnership } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { NativeChatComposerPrimaryButton } from '../../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import { NativeChatAttachButton } from '../../native-chat/composer/controls/NativeChatAttachButton'
import { NativeChatDictationButton } from '../../native-chat/composer/controls/NativeChatDictationButton'
import { useNativeChatDictation } from '../../native-chat/composer/editor/use-native-chat-dictation'
import { NativeChatComposerNotices } from '../../native-chat/composer/controls/NativeChatComposerNotices'
import { useNativeChatComposerNotice } from '../../native-chat/composer/controls/use-native-chat-composer-notice'
import {
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_TOOLBAR_ROW_OFFSET
} from '../../native-chat/composer/editor/NativeChatComposerCard'
import { NativeChatPromptEditor } from '../../native-chat/composer/editor/NativeChatPromptEditor'
import { useNativeChatComposerKeyDown } from '../../native-chat/composer/editor/use-native-chat-composer-keydown'
import { NativeChatComposerMenus } from '../../native-chat/composer/pickers/NativeChatComposerMenus'
import { NativeChatComposerRoomProvider } from '../../native-chat/NativeChatComposerRoomProvider'
import type { NativeChatComposerInput } from '../../native-chat/composer/editor/native-chat-composer-input'
import { useNativeChatComposerHandle } from '../../native-chat/composer/editor/use-native-chat-composer-handle'
import { useNativeChatDraftEvents } from '../../native-chat/composer/editor/use-native-chat-draft-events'
import type { NativeChatComposerHandle } from '../../native-chat/composer/native-chat-composer-types'
import { NativeChatImageAttachmentPreview } from '../../native-chat/attachments/chips/NativeChatImageAttachmentPreview'
import { useNativeChatComposerAttachments } from '../../native-chat/attachments/chips/use-native-chat-composer-attachments'
import { useNativeChatFileDrops } from '../../native-chat/attachments/intake/use-native-chat-file-drops'
import type { NativeChatAttachmentOwner } from '../../native-chat/attachments/uploads/native-chat-attachment-owner'
import { useNativeChatDraft } from '../../native-chat/drafts/use-native-chat-draft'
import {
  clearNativeChatComposerDraftIfUnchanged,
  readNativeChatComposerDraft
} from '../../native-chat/drafts/native-chat-composer-draft-store'
import { admitNativeChatPastedText } from '../../native-chat/paste/native-chat-composer-pasted-text-references'
import { botItemHeldAnswersLimitNotice } from './bot-item-held-answers'
import {
  focusBotItemCommentPaddingClick,
  useBotItemCommentBoxHandle,
  type BotItemCommentBoxHandle
} from './use-bot-item-comment-box-handle'

export type { BotItemCommentBoxHandle }
import type { BotItemReplyMarkState } from '../../../../../shared/bots/bot-item-reply-target'
import { BOT_ITEM_LIMITS, formatBotItemNumber } from '../../../../../shared/bots/bot-items'
import {
  botItemCommentDraftScope,
  type BotItemCommentBot,
  type BotItemCommentSubject
} from './bot-item-comment-draft'
import { useKeepFloatingTerminalTriggerClear } from '../../floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { BOT_ITEM_BOX_COLUMN, BOT_ITEM_BOX_PADDING } from './bot-item-gutter'
import { BotItemComposerFooter } from './BotItemStepper'
import type { BotItemWaitingLine } from '../../../../../shared/bots/bot-item-question-answers'
import { BotItemCommentModeButton, useBotItemCommentMode } from './BotItemCommentMode'
import { cn } from '@/lib/class-names'
import { BotItemCommentRoom, useBotItemCommentPickers } from './bot-item-comment-pickers'
import type { useBotItemQuestionSteps } from './use-bot-item-question-steps'
import {
  useBotItemCommentAttachments,
  type BotItemCommentAttachTarget
} from './use-bot-item-comment-attachments'

const NO_TARGET = () => null

type BotItemCommentBoxProps = Parameters<typeof BotItemCommentField>[0]

export function BotItemCommentBox(props: BotItemCommentBoxProps): React.JSX.Element {
  return (
    <BotItemCommentRoom bot={props.wordsOnly ? null : props.bot}>
      <BotItemCommentField {...props} />
    </BotItemCommentRoom>
  )
}

function BotItemCommentField({
  bot,
  item,
  attachTo,
  onSend,
  hidden = false,
  nav,
  question,
  replyMark,
  wordsOnly = false,
  ref
}: {
  bot: BotItemCommentBot
  item: BotItemCommentSubject
  /** The bot's folder workspace and host, which file drops and uploads resolve against. */
  attachTo: BotItemCommentAttachTarget | null
  /** Takes the comment and its question line, or null for a standalone comment. */
  onSend: ReturnType<typeof useBotItemQuestionSteps>['fromBox']
  /** Not on screen: files dropped on the pane are not taken into its hidden draft. */
  hidden?: boolean
  /** The agent's question the item waits on: its first line, and whether it gave quick replies. */
  question?: BotItemWaitingLine | null
  /** Keeps standalone comment mode with the draft. */
  replyMark?: BotItemReplyMarkState
  /** Sent as a chat message: the `@` and `/` lists of the bot's own folder stay closed. */
  wordsOnly?: boolean
  /** The item pane's previous / next stepper, rendered in the outer footer strip below the composer box. */
  nav?: React.ReactNode
  ref?: Ref<BotItemCommentBoxHandle>
}): React.JSX.Element {
  const t = useTranslate()
  const scopeKey = botItemCommentDraftScope(bot, item.uid)
  const ime = useImeEnterGestureOwnership()
  const { draft, setDraft, flushDraftAppends } = useNativeChatDraft(scopeKey, ime.isComposing)
  const [caret, setCaret] = useState(draft.length)
  const { notices, setNotice } = useNativeChatComposerNotice(undefined, null, scopeKey, draft)
  const column = useRef<HTMLDivElement | null>(null)
  const input = useRef<NativeChatComposerInput | null>(null)
  const composer = useRef<NativeChatComposerHandle | null>(null)
  useKeepFloatingTerminalTriggerClear(column)
  const dictation = useNativeChatDictation(input, false)
  const access = useBotItemCommentAttachments(bot, item, attachTo)
  const [activeSuggestion, setActiveSuggestion] = useState(0)
  const { picker, mentions, commentSkills } = useBotItemCommentPickers({
    bot,
    scopeKey,
    worktreeId: attachTo?.worktreeId,
    draft,
    caret,
    notices,
    setNotice,
    isComposing: ime.isComposing,
    disabled: wordsOnly,
    input,
    setDraft,
    setCaret,
    setActiveSuggestion
  })

  const attachments = useNativeChatComposerAttachments({
    attachmentScopeKey: scopeKey,
    allowWithoutTarget: true,
    imageReferences: true,
    caret,
    disabled: false,
    isComposing: ime.isComposing,
    resolveTarget: NO_TARGET,
    textareaRef: input,
    setCaret,
    setDraft,
    setNotice
  })
  const fileDrops = useNativeChatFileDrops({
    paneKey: scopeKey,
    draftScopeKey: scopeKey,
    targetPtyId: null,
    terminalTabId: scopeKey,
    structuredWorktreeId: access.session ? attachTo?.worktreeId : undefined,
    structuredSession: access.session ?? undefined,
    disabled: !access.session || hidden,
    attachResolvedPaths: attachments.attachResolvedPaths,
    pendingChips: attachments.pendingChips,
    setNotice
  })
  const { blocked } = access
  const ownerOfSession = fileDrops.resolveAttachmentOwner
  // Pastes say why nothing attaches where the item's chat can't take files.
  const resolveAttachmentOwner = useCallback(
    (): NativeChatAttachmentOwner =>
      blocked ? { kind: 'not-ready', notice: blocked } : ownerOfSession(),
    [blocked, ownerOfSession]
  )
  const handlePaste = useNativeChatComposerHandle(composer, {
    attachmentScopeKey: scopeKey,
    textareaRef: input,
    isComposing: ime.isComposing,
    caret,
    setDraft,
    setCaret,
    setActiveSuggestion,
    targetKey: JSON.stringify([scopeKey, access.session?.sessionId]),
    disabled: false,
    resolveAttachmentOwner,
    attachCopiedFiles: fileDrops.attachExternalPaths,
    captureCopiedFiles: fileDrops.captureCopiedFiles,
    captureExternalPaths: fileDrops.captureExternalPaths,
    pastedLocalFiles: fileDrops.pastedLocalFiles,
    beginPendingImageAttachment: attachments.beginPendingImageAttachment,
    resolvePendingImageAttachment: attachments.pendingChips.resolve,
    revealPendingImageAttachment: attachments.revealPendingImageAttachment,
    dropPendingImageAttachment: attachments.dropPendingImageAttachment,
    pastedTextEditor: attachments.scopeEditor,
    // A paste past the comment's limit becomes a "Pasted text" file instead of being refused.
    longPasteThreshold: BOT_ITEM_LIMITS.text,
    setNotice
  })
  const events = useNativeChatDraftEvents({
    draft,
    setDraft,
    setCaret,
    setActiveSuggestion,
    handleDraftOrCaretChange: picker.handleDraftOrCaretChange,
    flushDraftAppends,
    flushPendingAttachments: attachments.flushPendingAttachments
  })
  // The draft changes outside the editor too (a send clears it); the editor shows the store's text.
  // `shown` is the editor's last published text too: a pill's node view can render before it publishes.
  const shown = useRef(draft)
  useLayoutEffect(() => {
    const node = input.current
    if (node && !ime.isComposing() && draft !== shown.current && node.value !== draft) {
      node.value = draft
    }
    shown.current = draft
  }, [draft, ime])

  const field = useRef<HTMLDivElement | null>(null)
  const answerLine = replyMark?.hidden ? null : question
  const mode = useBotItemCommentMode(scopeKey, answerLine)
  const images = attachments.imageAttachments
  const empty = !draft.trim() && images.length === 0
  const holdEscape = !empty || mentions.autocomplete.mode !== 'none'
  const caretToEnd = useBotItemCommentBoxHandle(ref, {
    scopeKey,
    input: () => input.current,
    field,
    column,
    hidden,
    composer,
    reply: replyMark,
    setDraft,
    holdEscape
  })
  // The thumbnails' order numbers their pills, as in chat.
  const imageRow = useMemo(() => images.map(({ id }) => id), [images])
  const pending =
    images.some((image) => image.pending && image.path) || attachments.pastedTextSaving
  const send = (): void => {
    if (empty || pending || mentions.sendHeld) {
      return
    }
    if (!admitNativeChatPastedText(scopeKey, draft, setNotice)) {
      return
    }
    const submitted = readNativeChatComposerDraft(scopeKey)
    const input = botItemCommentAttachmentInput(scopeKey, draft, submitted, images, t)
    const skills = commentSkills(input.text, submitted.document)
    if (!skills) {
      return
    }
    const preparation = input.prepare()
    const words = [input.text, input.paths, answerLine?.id ?? null, skills] as const
    const limit = preparation ? onSend(...words, preparation) : onSend(...words)
    if (limit) {
      preparation?.release()
      setNotice(botItemHeldAnswersLimitNotice(t, limit))
      return
    }
    if (clearNativeChatComposerDraftIfUnchanged(scopeKey, submitted) && !preparation) {
      attachments.clearImageAttachments()
    }
    setNotice(null)
  }
  // Stable identities let the memoized editor skip the per-keystroke render, as in chat.
  const editorChange = useLatestHandler((node: NativeChatComposerInput) => {
    shown.current = node.value
    events.onDraftChange(node.value, node)
  })
  const editorSelect = useLatestHandler(events.onTextareaSelect)
  const editorPaste = useLatestHandler(handlePaste)
  // Chat's keys: the `@` and `/` lists' arrows and picks, Enter sends, Shift+Enter adds a line.
  const keyDown = useNativeChatComposerKeyDown({
    autocomplete: mentions.autocomplete,
    mentionFiles: mentions.mentionFiles,
    completeMention: mentions.chooseMention,
    mentionKey: mentions.handleKey,
    activeSuggestion,
    draft,
    hasAttachments: images.length > 0,
    isComposing: ime.isComposing,
    completePickerItem: picker.completeItem,
    dispatchPickerCommand: picker.completeItem,
    dismissPicker: picker.dismiss,
    interrupt: undefined,
    send: () => send(),
    setActiveSuggestion: picker.navigateSuggestion,
    setDraft,
    setCaret
  })
  const editorKeyDown = useLatestHandler((event: React.KeyboardEvent<HTMLDivElement>) => {
    // An empty box leaves Escape to the item pane, which goes back; with text or a list open it stays.
    if (event.key === 'Escape' && empty && mentions.autocomplete.mode === 'none') {
      return
    }
    // An IME's composing Enter commits its text, never the comment.
    if (!ime.ownsKeyDown(event)) {
      keyDown(event)
    }
  })
  const settle = (): void => {
    if (input.current) {
      events.onImeSettled(input.current)
    }
  }
  const editorCompositionStart = useLatestHandler(() => ime.setComposing(true))
  const editorCompositionEnd = useLatestHandler(() => {
    ime.setComposing(false)
    settle()
  })
  const editorBlur = useLatestHandler(() => {
    const composing = ime.isComposing()
    ime.reset()
    if (composing) {
      settle()
    }
  })
  const focusAtEnd = (event: React.MouseEvent<HTMLDivElement>): void =>
    focusBotItemCommentPaddingClick(event, input.current, caretToEnd)
  return (
    // Click-to-focus for the card padding; the editor itself stays the keyboard target.
    // Outer spacing, M1 card padding, compact editor height, toolbar, and h-5.5 footer
    // mirror NativeChatComposerColumn / NativeChatComposerCard / NativeChatComposerFooter 1:1.
    <NativeChatComposerRoomProvider mentions={mentions}>
      <div ref={column} data-bot-item-composer-column="" className={BOT_ITEM_BOX_COLUMN}>
        <div
          data-native-chat-composer-scope={scopeKey}
          data-bot-item-composer-mode={mode.composerMode}
          onClick={focusAtEnd}
          className={cn(
            BOT_ITEM_BOX_PADDING,
            'native-chat-composer-capsule flex cursor-text flex-col rounded-[22px] border',
            mode.glowing && 'native-chat-composer-glow'
          )}
        >
          <NativeChatComposerMenus
            autocomplete={mentions.autocomplete}
            mention={mentions.listed}
            activeIndex={mentions.activeIndex ?? activeSuggestion}
            listboxId={picker.listboxId}
            onChooseItem={picker.completeItem}
            onRetrySkills={picker.retrySkills}
            onChooseMention={mentions.chooseMention}
          />
          <NativeChatComposerNotices notices={mentions.notices} className="mb-1.5" />
          {images.length > 0 ? (
            // Compact strip of attachment thumbnails; padding keeps the remove × and focus ring unclipped.
            <div
              data-bot-item-composer-attachments=""
              className="scrollbar-sleek mb-1.5 flex max-h-[min(104px,14cqh)] flex-wrap items-center gap-1.5 overflow-y-auto pt-1.5 pr-1.5 pb-0.5 pl-1"
            >
              {images.map((attachment, index) => (
                <NativeChatImageAttachmentPreview
                  key={attachment.id}
                  attachment={attachment}
                  hostEnvironmentId={attachTo?.runtimeEnvironmentId ?? undefined}
                  number={index + 1}
                  onRemove={attachments.removeImageAttachment}
                />
              ))}
            </div>
          ) : null}
          <div ref={field} data-bot-item-composer-editor="" className="w-full min-w-0">
            <NativeChatPromptEditor
              key={scopeKey}
              scopeKey={scopeKey}
              imageRow={imageRow}
              inputRef={input}
              isComposing={ime.isComposing}
              initialValue={draft}
              disabled={false}
              aria-label={mode.label}
              aria-expanded={mentions.autocomplete.mode !== 'none'}
              aria-controls={mentions.autocomplete.mode !== 'none' ? picker.listboxId : undefined}
              placeholder={mode.placeholder}
              onChange={editorChange}
              onSelect={editorSelect}
              onPasteCapture={editorPaste}
              onKeyDownCapture={editorKeyDown}
              onCompositionStart={editorCompositionStart}
              onCompositionEnd={editorCompositionEnd}
              onBlur={editorBlur}
              className={`${COMPOSER_EDITOR_MIN_HEIGHT} scrollbar-sleek block max-h-[min(132px,25cqh)] w-full overflow-y-auto bg-transparent px-0 py-0 text-[13px] leading-5 text-chat-foreground-strong outline-none [&_p.is-editor-empty:only-child]:before:!h-auto [&_p.is-editor-empty:only-child]:before:mr-[-100%] [&_p.is-editor-empty:only-child]:before:w-full [&_p.is-editor-empty:only-child]:before:truncate`}
            />
          </div>
          <div
            data-bot-item-composer-toolbar=""
            className={`${COMPOSER_TOOLBAR_ROW_OFFSET} flex items-center justify-between gap-2 text-chat-foreground-faint`}
          >
            <div className="flex shrink-0 items-center gap-0.5">
              {question && replyMark ? (
                <BotItemCommentModeButton
                  answering={Boolean(answerLine)}
                  onToggle={() => {
                    ;(answerLine ? replyMark.hide : replyMark.show)()
                    input.current?.focus()
                  }}
                />
              ) : null}
              {access.session ? (
                <NativeChatAttachButton onAttach={fileDrops.pickAttachments} />
              ) : null}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <NativeChatDictationButton
                disabled={dictation.dictationDisabled}
                isDictating={dictation.isDictating}
                isHoldMode={dictation.isDictationHoldMode}
                onToggle={dictation.toggleDictation}
                onHoldStart={dictation.startHoldDictation}
                onHoldEnd={dictation.stopHoldDictation}
              />
              <NativeChatComposerPrimaryButton
                aria-label={mode.submit}
                disabled={empty || pending || mentions.sendHeld}
                onClick={send}
              >
                <ArrowUp className="size-4" />
              </NativeChatComposerPrimaryButton>
            </div>
          </div>
        </div>
        <BotItemComposerFooter
          label={t('bots.items.footer.itemNumber', 'Item {{number}}', {
            number: formatBotItemNumber(item.number)
          })}
          nav={nav}
        />
      </div>
    </NativeChatComposerRoomProvider>
  )
}
