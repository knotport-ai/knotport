import {
  COMPOSER_CARD_PADDING,
  COMPOSER_DOCK_VERTICAL_PADDING
} from '../../native-chat/composer/editor/NativeChatComposerCard'

// The item page's one side gutter (12px by default; callers like the Activity popover set
// `--bot-item-gutter`). A classic scrollbar's width comes off the right, so both edges sit at the
// gutter inset from the pane (`100cqw` is the pane, `100%` the scroller's content box).
export const BOT_ITEM_GUTTER =
  'pl-[var(--bot-item-gutter,12px)] pr-[max(0px,calc(var(--bot-item-gutter,12px)_-_(100cqw_-_100%)))]'

// Horizontal inset for the item composer column (card + outer footer strip) aligned with the cards above.
export const BOT_ITEM_BOX_INSET = 'mx-[var(--bot-item-gutter,12px)] @max-[288px]/item-pane:mx-2.5'
export const BOT_ITEM_BOX_COLUMN = `${BOT_ITEM_BOX_INSET} shrink-0 ${COMPOSER_DOCK_VERTICAL_PADDING}`
// Shares NativeChatComposerCard M1 padding (`11px 12px 9px 15px`) so edges align 1:1 with the main chat composer.
export const BOT_ITEM_BOX_PADDING = COMPOSER_CARD_PADDING
