import { cn } from '@/lib/class-names'
import { COMPOSER_EDITOR_MAX_HEIGHT, COMPOSER_EDITOR_MIN_HEIGHT } from './NativeChatComposerCard'

export function nativeChatEditorClass(
  launch: boolean,
  editSession: boolean,
  showsIdleHint: boolean
) {
  // Let layout handle wrapping and touch targets; scroll after eight lines (a launch prompt: one line growing to six; a queued edit: one line growing to eight) without JavaScript measurement.
  // An empty launch prompt also grows to fit a wrapping placeholder: a paragraph-wide float that keeps its height, with a zero-width margin box so the caret line stays put.
  return cn(
    'w-full bg-transparent text-sm outline-none',
    launch || editSession ? 'px-2 py-1' : 'px-0 py-0',
    launch
      ? 'min-h-7 max-h-[calc(6lh+0.5rem)] text-foreground placeholder:text-muted-foreground [&_p.is-editor-empty:only-child]:before:!h-auto [&_p.is-editor-empty:only-child]:before:w-full [&_p.is-editor-empty:only-child]:before:mr-[-100%]'
      : 'text-chat-foreground-strong placeholder:text-chat-foreground-faint [[data-native-chat-dock-fit~=composer]_[data-native-chat-dock]:has([data-native-chat-question-card])_&]:max-h-[calc(3lh+0.5rem)]',
    // A queued edit adds its own vertical padding to the eight lines.
    !launch && (editSession ? 'max-h-[calc(8lh+0.5rem)]' : COMPOSER_EDITOR_MAX_HEIGHT),
    // A room's own hint is a reminder, not a status, so it reads paler than faint text.
    showsIdleHint && '[&_p.is-editor-empty:only-child]:before:!text-chat-hint',
    !launch && (editSession ? 'min-h-7 pointer-coarse:min-h-11' : COMPOSER_EDITOR_MIN_HEIGHT),
    'overflow-y-auto scrollbar-sleek',
    // Why: the editor is a contenteditable, which `:disabled` never matches.
    '[&[contenteditable=false]]:cursor-not-allowed [&[contenteditable=false]]:opacity-50'
  )
}
