import { Check, X } from 'lucide-react'
import { useContext, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  isImeOwnedKeyboardEvent,
  useImeEnterGestureOwnership
} from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { isMacPlatform } from '../../pane/routing/native-chat-shortcut'
import { useNativeChatViewGuard } from '../../pane/ownership/native-chat-view-memory'
import { NativeChatComposerPrimaryButton } from '../controls/NativeChatComposerPrimaryButton'
import type { NativeChatComposerInput } from '../editor/native-chat-composer-input'
import { requestNativeChatMessageReveal } from '../reply/native-chat-reply-context'
import { NativeChatResendActions, NativeChatResendSession } from './native-chat-resend-context'
import { canResend, submitResend, type ResendDraft } from './native-chat-resend-submit'
import { plainResendText } from './native-chat-resend-targets'

export function isResendShortcut(
  event: KeyboardEvent,
  input: NativeChatComposerInput | null
): boolean {
  return (
    event.key === 'ArrowUp' &&
    event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.repeat &&
    !event.defaultPrevented &&
    !isImeOwnedKeyboardEvent(event) &&
    !!input &&
    input.selectionStart === input.selectionEnd
  )
}

/** Leave the real editor mounted. Its document, attachments, undo stack and reply never change owners. */
export function useResendField(
  docked: boolean,
  input: RefObject<NativeChatComposerInput | null>,
  working: boolean
) {
  const actions = useContext(NativeChatResendActions)
  const active = useContext(NativeChatResendSession)
  const session = docked ? active : null
  const t = useTranslate()
  const field = useRef<HTMLTextAreaElement>(null)
  const ime = useImeEnterGestureOwnership()
  const key = session ? JSON.stringify([session.scope, session.target.messageId]) : undefined
  const [saved, store, read] = useNativeChatViewGuard<ResendDraft | null>(
    key && `resend-text:${key}`,
    null,
    8
  )
  const caret = useRef<{ start: number; end: number; owner: NativeChatComposerInput } | null>(null)
  useLayoutEffect(() => {
    const current = input.current
    if (key) {
      if (current) {
        caret.current = { start: current.selectionStart, end: current.selectionEnd, owner: current }
      }
      field.current?.focus()
    } else if (caret.current) {
      const previous = caret.current
      caret.current = null
      if (current && previous.owner === current) {
        current.focus()
        current.setSelectionRange(previous.start, previous.end)
      }
    }
  }, [key, input])
  function shortcut(event: KeyboardEvent) {
    if (!docked || !actions || session || !isResendShortcut(event, input.current)) {
      return false
    }
    let latest
    for (const target of actions.targets.values()) {
      latest = target
    }
    if (!latest) {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    actions.start(latest)
    return true
  }
  if (!session) {
    return { shortcut }
  }
  const { target, transport, close } = session
  const draft: ResendDraft = saved ?? { text: target.original, state: 'editing' }
  const sending = draft.state === 'sending'
  const disabled = !canResend(session, draft)
  const cancel = () => {
    if (read()?.state === 'sending') {
      return
    }
    store(null)
    close()
  }
  const send = (alternate: boolean) => {
    if (disabled || ime.isComposing() || read()?.state === 'sending') {
      return
    }
    const attempt: ResendDraft = { ...draft, state: 'sending' }
    store(attempt)
    void submitResend(session, draft, alternate, (outcome) => {
      if (read() !== attempt) {
        return
      }
      if (outcome === 'recorded') {
        store(null)
        close()
      } else {
        store({ ...draft, state: outcome === 'unconfirmed' ? 'unconfirmed' : 'failed' })
      }
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.defaultPrevented || isImeOwnedKeyboardEvent(event) || ime.isComposing()) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) {
        send(isMacPlatform() ? event.metaKey : event.ctrlKey)
      }
    }
  }
  const label = t('components.native-chat.resend.action', 'Edit and resend')
  const note =
    working && transport.sendFollowUp?.action === 'queue'
      ? t('components.native-chat.resend.queued', 'Queues as a new message')
      : t('components.native-chat.resend.note', 'Sends as a new message')
  const warning = !session.available
    ? t('components.native-chat.reply.originalUnavailable', 'Message unavailable')
    : draft.state === 'unconfirmed'
      ? t(
          'components.native-chat.resend.unconfirmed',
          'Delivery unconfirmed. Check the chat before sending again.'
        )
      : draft.state === 'failed'
        ? t('components.native-chat.resend.failed', 'Could not send. Your edit is still here.')
        : draft.text.trim() && !plainResendText(draft.text)
          ? t('components.native-chat.resend.plain', 'Use plain text to resend a message.')
          : transport.sendBlockedReason
  const cancelLabel = t('common.cancel', 'Cancel')
  const editor = (
    <div data-native-chat-resend="" key={key}>
      <div className="mt-0.5 mb-3 flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-stretch gap-2.5 text-left"
          aria-label={t('components.native-chat.reply.showOriginal', 'Show the original message')}
          onClick={(event) => {
            requestNativeChatMessageReveal(event.currentTarget, target, { probe: false })
            field.current?.focus({ preventScroll: true })
          }}
        >
          <span className="w-[2px] shrink-0 rounded-full bg-foreground/75" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm leading-[18px] font-semibold text-foreground">{label}</span>
              <span className="text-xs text-muted-foreground">· {note}</span>
            </span>
            <span className="truncate text-sm leading-[18px] text-muted-foreground">
              {target.original}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={cancelLabel}
          disabled={sending}
          onClick={cancel}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <X className="size-4" />
        </button>
      </div>
      <textarea
        ref={field}
        rows={1}
        aria-label={label}
        readOnly={sending}
        value={draft.text}
        className="scrollbar-sleek block field-sizing-content max-h-[8lh] min-h-6 w-full resize-none overflow-y-auto bg-transparent text-sm text-chat-foreground-strong outline-none"
        onKeyDown={onKeyDown}
        onCompositionStart={() => ime.setComposing(true)}
        onCompositionEnd={() => ime.reset()}
        onBlur={ime.reset}
        onChange={(event) => store({ text: event.currentTarget.value, state: 'editing' })}
      />
      {warning ? (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {warning}
        </p>
      ) : null}
    </div>
  )
  const primary = (
    <NativeChatComposerPrimaryButton
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        if (event.detail <= 1) {
          send(isMacPlatform() ? event.metaKey : event.ctrlKey)
        }
      }}
    >
      <Check className="size-4" strokeWidth={2.35} />
    </NativeChatComposerPrimaryButton>
  )
  return { editor, primary, shortcut, focus: () => field.current?.focus() }
}
