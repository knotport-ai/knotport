// A task one of the owner's bots handed to another: each side's item, linked so either chat shows both.
import type { ChatBotCounterpart } from './bot-chat-activity'
import type { ChatTask } from './bot-chat-tasks'
import type { BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'

export type ChatTaskHandoffLinks = {
  /** The items the owner's other bots hold for it, each with its own workers. For the owner only;
   *  absent from older hosts. */
  handoffs?: ChatTaskHandoff[]
  /** The owner's bot that handed it to this chat. For the owner only; absent from older hosts. */
  from?: ChatBotCounterpart
}

/** Another bot's open item made for a task handed to it. `workers` are its rows in that bot's chats. */
export type ChatTaskHandoff = {
  bot: ChatBotCounterpart
  task: Omit<ChatTask, keyof ChatTaskHandoffLinks>
  workers: BotChatTreeWorker[]
}

/** The chat holds a task another bot handed it that is being worked on or waits on the owner. */
export function chatHasActiveHandoff(chat: BotChatTreeChat): boolean {
  return (chat.tasks ?? []).some((task) => task.from !== undefined && task.state.kind !== 'waiting')
}
