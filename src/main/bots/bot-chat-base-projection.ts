import type { BotHomeOf } from '../../shared/bots/bot-home-of'
import type { BotChatTreeChat } from '../../shared/bots/bot-chat-tree'

/** A chat as its records say it, before live status, tabs and read state. */
// `liveSessionId`: the lineage's live session, when a /clear moved the chat past its own.
export type BotChatBaseChat = Pick<
  BotChatTreeChat,
  | 'chatId'
  | 'origin'
  | 'originLabel'
  | 'lastActiveAt'
  | 'preview'
  | 'replyHistory'
  | 'liveSessionId'
  | 'closed'
  | 'formerHomeAt'
> & {
  /** The owner's Home Chat: owner-only work (extras, handed workspaces) binds to it alone. */
  home: boolean
  /** Whose Home Chat it is, the owner's or a teammate's; absent for any other chat. Host-internal:
   *  each viewer's projection decides how it shows. */
  whoseHome?: BotHomeOf
  whoseFormerHome?: BotHomeOf
  /** Its own name, else its origin's, else the provider's default; a tab's title wins over it. */
  title: string
  /** The pane whose status is this chat's: its lineage's live session. */
  paneKey: string
  /** A side chat nobody has written in yet; it lists only while its tab is open. */
  empty: boolean
}
