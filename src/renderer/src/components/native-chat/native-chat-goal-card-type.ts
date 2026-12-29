// The type every goal card in a chat shares, matched to the panel's Goals list.

/** Titles a half step under the chat's own text size, and following it, so a card never outweighs
 *  the reply beside it. The panel's compact scale already sets `text-sm` to the same 12.5px. */
export const GOAL_CARD_SCALE_CLASS = '[--text-sm:calc(var(--chat-font-size,0.8125rem)*12.5/13)]'

export const GOAL_CARD_HEADING_CLASS = 'text-xs font-medium text-muted-foreground'
