import { Check, X } from 'lucide-react'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  isImeOwnedKeyboardEvent,
  useImeEnterGestureOwnership
} from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { parseForwardedMessage } from '../forward-message/forwarded-message-model'
import { NativeChatComposerPrimaryButton } from '../native-chat/composer/controls/NativeChatComposerPrimaryButton'
import type { NativeChatComposerInput } from '../native-chat/composer/editor/native-chat-composer-input'
import { getChatClientStore } from './chat-client-store'

export function canEditMessage(message: MessageView, account: string, now: number): boolean {
  const age = now - Date.parse(message.createdAt)
  return (
    message.senderId === account &&
    message.senderKind === 'person' &&
    message.kind === 'text' &&
    message.bodyFormat === 'plain' &&
    !!message.serverId &&
    message.serverSeq !== null &&
    !!message.version &&
    !message.deletedAt &&
    ['sent', 'delivered', 'read'].includes(message.state) &&
    age >= 0 &&
    age < 900_000 &&
    !!message.body.trim() &&
    !message.mentions?.length &&
    !(Array.isArray(message.metadata?.attachments) && message.metadata.attachments.length) &&
    !parseForwardedMessage(message.body, message.metadata)
  )
}

type Session = {
  target: MessageView | null
  start: (id?: string) => (() => void) | undefined
  close: () => void
  unavailable: boolean
  shortcut: (event: KeyboardEvent) => boolean
}
const EditContext = createContext<Session | null>(null)
export function useMessageEdit() {
  return useContext(EditContext)
}

/** The original editor stays mounted with its reply, attachments, selection and undo history. */
export function MessageEditProvider({
  children,
  messages,
  account,
  disabled,
  input
}: {
  children: ReactNode
  messages: readonly MessageView[]
  account: string
  disabled: boolean
  input: RefObject<NativeChatComposerInput | null>
}) {
  const [target, setTarget] = useState<MessageView | null>(null)
  const caret = useRef<[number, number] | null>(null)
  // Recompute eligibility only when a message enters or leaves the edit window.
  const boundaries = useMemo(
    () =>
      messages
        .filter((m) => m.senderId === account)
        .flatMap((m) => {
          const created = Date.parse(m.createdAt)
          return [created, created + 900_000]
        })
        .sort((a, b) => a - b),
    [account, messages]
  )
  const now = useNowSnapshot(
    1000,
    (tick) => boundaries.findLast((time) => time <= tick) ?? 0,
    !disabled
  )
  const session = useMemo(() => {
    const candidates = new Map<string, MessageView>()
    for (const message of messages) {
      if (canEditMessage(message, account, now)) {
        candidates.set(message.clientId, message)
      }
    }
    function start(id?: string) {
      if (target || disabled) {
        return
      }
      const message = id ? candidates.get(id) : [...candidates.values()].at(-1)
      if (!message) {
        return
      }
      return () => {
        const field = input.current
        if (!field || field.disabled || !canEditMessage(message, account, Date.now())) {
          return
        }
        caret.current = [field.selectionStart, field.selectionEnd]
        setTarget(message)
      }
    }
    function shortcut(event: KeyboardEvent) {
      const field = input.current
      if (
        event.key !== 'ArrowUp' ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        isImeOwnedKeyboardEvent(event) ||
        !field ||
        field.value ||
        field.selectionStart !== field.selectionEnd
      ) {
        return false
      }
      const begin = start()
      if (!begin) {
        return false
      }
      event.preventDefault()
      event.stopPropagation()
      begin()
      return true
    }
    const current = target && candidates.get(target.clientId)
    const unavailable = disabled || !current || current.version !== target?.version
    return { target, start, shortcut, unavailable, close: () => setTarget(null) }
  }, [account, disabled, input, messages, target, now])
  useLayoutEffect(() => {
    if (!target && caret.current && input.current) {
      input.current.focus()
      input.current.setSelectionRange(...caret.current)
      caret.current = null
    }
  }, [target, input])
  return <EditContext.Provider value={session}>{children}</EditContext.Provider>
}

export function MessageEditField({
  session,
  message,
  tools
}: {
  session: Session
  message: MessageView
  tools: ReactNode
}) {
  const t = useTranslate()
  const [text, setText] = useState(message.body)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const attempt = useRef<{ body: string; id: string } | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const ime = useImeEnterGestureOwnership()
  const label = t('people.chat.editMessage', 'Edit message')
  const saveLabel = t('people.chat.saveEdit', 'Save edit')
  const body = text.trim()
  const disabled = session.unavailable || saving || !body || body === message.body.trim()
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.setSelectionRange(message.body.length, message.body.length)
  }, [message])
  async function save() {
    const api = getChatClientStore().api
    if (disabled || !message.serverId || !message.version || ime.isComposing()) {
      return
    }
    if (attempt.current?.body !== body) {
      attempt.current = { body, id: createNonSecureContextUuid() }
    }
    setSaving(true)
    setFailed(false)
    try {
      const result = await api?.editMessage({
        conversationId: message.conversationId,
        messageId: message.serverId,
        body,
        expectedVersion: message.version,
        clientOperationId: attempt.current.id
      })
      if (result?.ok) {
        session.close()
        return
      }
    } catch {
      // Keep both drafts and the operation ID for a safe retry after a lost response.
    }
    setSaving(false)
    setFailed(true)
  }
  function keyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || isImeOwnedKeyboardEvent(event) || ime.isComposing()) {
      return
    }
    if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey && !event.altKey)) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat && !saving) {
        if (event.key === 'Escape') {
          session.close()
        } else {
          void save()
        }
      }
    }
  }
  function reveal() {
    const row = field.current
      ?.closest('[data-native-chat-root]')
      ?.querySelector(`[data-contact-message="${CSS.escape(message.clientId)}"]`)
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    row
      ?.querySelector('.bg-chat-user-surface')
      ?.animate([{ opacity: 0.65 }, { opacity: 1 }], { duration: 450 })
    field.current?.focus({ preventScroll: true })
  }
  return (
    <div data-people-edit="">
      <div className="mt-0.5 mb-3 flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-stretch gap-2.5 text-left"
          onClick={reveal}
          aria-label={t('components.native-chat.reply.showOriginal', 'Show the original message')}
        >
          <span className="w-[2px] shrink-0 rounded-full bg-foreground/75" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm leading-[18px] font-semibold text-foreground">{label}</span>
            <span className="truncate text-sm leading-[18px] text-muted-foreground">
              {message.body}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={t('common.cancel', 'Cancel')}
          disabled={saving}
          onClick={session.close}
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <X className="size-4" />
        </button>
      </div>
      <textarea
        ref={field}
        rows={1}
        aria-label={label}
        value={text}
        readOnly={saving}
        onKeyDown={keyDown}
        onCompositionStart={() => ime.setComposing(true)}
        onCompositionEnd={() => ime.reset()}
        onChange={(event) => setText(event.target.value)}
        className="scrollbar-sleek block field-sizing-content max-h-[8lh] min-h-6 w-full resize-none overflow-y-auto bg-transparent text-sm text-chat-foreground-strong outline-none"
      />
      {(session.unavailable || failed) && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {session.unavailable
            ? t('people.chat.editUnavailable', 'This message changed or can no longer be edited.')
            : t('people.chat.editFailed', 'Could not save. Your edit is still here.')}
        </p>
      )}
      <div className="mt-2 -ml-1 flex items-center justify-between gap-2 text-chat-foreground-faint">
        <div inert className="flex items-center gap-0.5 opacity-50">
          {tools}
        </div>
        <NativeChatComposerPrimaryButton
          aria-label={saveLabel}
          title={saveLabel}
          disabled={disabled}
          onClick={() => void save()}
        >
          <Check className="size-4" strokeWidth={2.35} />
        </NativeChatComposerPrimaryButton>
      </div>
    </div>
  )
}
