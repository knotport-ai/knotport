// What the item view does to its comment box from outside it: focus it, type or put words in it, or
// put a held answer back in it with its images and skills.
import { useEffect, useImperativeHandle, type Ref, type RefObject } from 'react'
import { APP_MENU_PASTE_EVENT } from '@/lib/clipboard/menu/app-menu-paste'
import type { BotItemHeldAnswer } from '../../../../../shared/bots/bot-item-held-answers'
import type { NativeChatComposerInput } from '../../native-chat/composer/editor/native-chat-composer-input'
import type { NativeChatComposerHandle } from '../../native-chat/composer/native-chat-composer-types'
import { readNativeChatComposerDraft } from '../../native-chat/drafts/native-chat-composer-draft-store'
import { composerQuoteTarget } from '../../native-chat/selection-quotes/NativeChatSelectionQuote'
import type { BotItemReplyMarkState } from '../../../../../shared/bots/bot-item-reply-target'
import { returnBotItemHeldAnswer } from './bot-item-held-answers'

export type BotItemCommentBoxHandle = ReturnType<typeof composerQuoteTarget> & {
  focus: () => void
  /** Focus the box with the caret after its text, as when coming back to a draft. */
  focusEnd: () => void
  /** Focus the box and type `text` at its caret. */
  type: (text: string) => void
  /** Put `text` in the box in place of its words, to add to before sending; `plain`: as a comment
   *  of its own, otherwise as the answer to the question. */
  fill: (text: string, plain?: boolean) => void
  /** Put a held answer back after the box's words, its images and skills too, as chat hands back a
   *  message it didn't send; `plain` as for `fill`. True once the box's draft is saved. */
  restore: (answer: BotItemHeldAnswer, plain?: boolean) => boolean
  /** Focus the box to answer the waiting question in your own words: it glows once.
   *  `words` go after the box's own, which stay. */
  answer: (words?: string) => void
  /** True when Escape on `target` belongs to this box (non-empty draft or open autocomplete picker). */
  holdsEscape: (target: EventTarget | null) => boolean
}

/** The box's handle; returns its caret-to-end, which a click in its padding uses too. */
export function useBotItemCommentBoxHandle(
  ref: Ref<BotItemCommentBoxHandle> | undefined,
  {
    scopeKey,
    input,
    field,
    column,
    hidden,
    composer,
    reply,
    setDraft,
    holdEscape
  }: {
    scopeKey: string
    /** The editor's input, read when a handle method runs. */
    input: () => NativeChatComposerInput | null
    field: RefObject<HTMLDivElement | null>
    column?: RefObject<HTMLDivElement | null>
    hidden?: boolean
    composer: RefObject<NativeChatComposerHandle | null>
    reply?: BotItemReplyMarkState
    setDraft: (next: string) => void
    holdEscape: boolean
  }
): () => void {
  // Route macOS Edit -> Paste (Cmd+V) through the composer's native clipboard reader so copied
  // Finder files (.md, .pdf, .zip, multi-file) attach cleanly instead of pasting filenames.
  useEffect(() => {
    if (hidden || !column) {
      return
    }
    const onAppMenuPaste = (event: Event): void => {
      if (event.defaultPrevented) {
        return
      }
      const root = column.current
      const activeElement = document.activeElement
      if (!root || !(activeElement instanceof Element) || !root.contains(activeElement)) {
        return
      }
      event.preventDefault()
      composer.current?.pasteFromClipboard()
    }
    window.addEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste, true)
    return () => window.removeEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste, true)
  }, [column, composer, hidden])
  const caretToEnd = (): void => {
    const node = input()
    node?.focus()
    node?.setSelectionRange(node.value.length, node.value.length)
  }
  // Shows `text` at once, ahead of the store's next render.
  const show = (text: string, plain: boolean | undefined): void => {
    const mark = plain ? reply?.hide : reply?.show
    mark?.()
    const node = input()
    if (node) {
      node.value = text
    }
    caretToEnd()
  }
  useImperativeHandle(ref, () => ({
    focus: () => input()?.focus(),
    focusEnd: caretToEnd,
    ...composerQuoteTarget(composer),
    type: (typed) => void composer.current?.insertTypedText(typed),
    answer: (words) => {
      reply?.show()
      composer.current?.focus({ caretAtEnd: true, glow: true })
      if (words) {
        // Typed in after the box's words, not rewritten, so its picked skills and files stay.
        const current = input()?.value ?? readNativeChatComposerDraft(scopeKey).text
        const gap = current && !/\s$/.test(current) ? ' ' : ''
        void composer.current?.insertTypedText(`${gap}${words} `)
      }
    },
    fill: (text, plain) => {
      setDraft(`${text} `)
      show(`${text} `, plain)
    },
    restore: (answer, plain) => {
      const saved = returnBotItemHeldAnswer(scopeKey, answer)
      // The editor takes the store's draft whole, its image and skill pills too.
      show(readNativeChatComposerDraft(scopeKey).text, plain)
      return saved
    },
    holdsEscape: (target) =>
      holdEscape && target instanceof Node && (field.current?.contains(target) ?? false)
  }))
  return caretToEnd
}

const INTERACTIVE_CONTROL =
  '[contenteditable], textarea, button, a, input, select, [role="button"], [tabindex]'

/** Focus the comment input at its end when the user clicks empty card padding rather than an inner control. */
export function focusBotItemCommentPaddingClick(
  event: React.MouseEvent<HTMLDivElement>,
  input: NativeChatComposerInput | null,
  caretToEnd: () => void
): void {
  const target = event.target
  const control = target instanceof Element ? target.closest(INTERACTIVE_CONTROL) : null
  if (
    !input ||
    (control && event.currentTarget.contains(control)) ||
    window.getSelection()?.toString()
  ) {
    return
  }
  caretToEnd()
}
