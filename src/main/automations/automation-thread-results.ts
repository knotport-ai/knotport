import type { AutomationBotResultsTo } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { LINEAR_ISSUE_KEY_PATTERN } from '../../shared/connector-bot-linear-contract'
import type { LinkableChat } from '../external-conversations/external-conversation-chat-delivery'
import type { ConversationKey } from '../external-conversations/external-conversation-types'

/** Links a run's chat to the cloud conversation its event came in; false when it couldn't. */
export type BotRunThreads = {
  adopt(conversation: ConversationKey, chat: LinkableChat, text: string): boolean
  /** The chat linked here to a thread's owning conversation; 'gone' once that chat was deleted,
   *  null when no chat here answers it. */
  ownerChat?(conversation: ConversationKey): Promise<LinkableChat | 'gone' | null>
  /** Tells the cloud a conversation's chat is gone, so its thread is free. */
  release?(conversation: ConversationKey): void
}

/** Where a run that answers in its event's thread goes: into the chat that owns the thread, its own
 *  chat that takes the thread, or a chat that leaves the thread alone and posts its result there. */
export type ThreadRoute =
  | { kind: 'owner'; conversation: ConversationKey; chat: LinkableChat }
  | { kind: 'take' }
  | { kind: 'post'; conversation: ConversationKey }

export async function threadRoute(
  threads: BotRunThreads | undefined,
  run: Pick<AutomationRun, 'event' | 'trigger'>,
  runsIn: 'new' | 'chat'
): Promise<ThreadRoute> {
  const { event } = run
  if (run.trigger !== 'event' || !event?.conversation) {
    return { kind: 'take' }
  }
  // The Chat or a chosen chat answers many threads, so a run there never takes this one.
  if (runsIn === 'chat') {
    return { kind: 'post', conversation: event.conversation }
  }
  const owner = event.threadOwner && (await threads?.ownerChat?.(event.threadOwner.conversation))
  if (!event.threadOwner || !owner) {
    return { kind: 'take' }
  }
  if (owner === 'gone') {
    threads?.release?.(event.threadOwner.conversation)
    return { kind: 'take' }
  }
  return { kind: 'owner', conversation: event.threadOwner.conversation, chat: owner }
}

/**
 * Where a run that answers in the event's thread sends its result. A linked Slack or GitHub thread
 * posts the final message itself; a Linear issue takes it as the bot's comment. Run now replays the
 * last event for its prompt only, so it, and an event the cloud bound to no thread, keeps the result
 * in its own conversation.
 */
export function threadResults(
  threads: BotRunThreads | undefined,
  run: Pick<AutomationRun, 'event' | 'trigger'>,
  chat: LinkableChat,
  title: string
): AutomationBotResultsTo {
  const { event } = run
  if (run.trigger === 'manual') {
    return 'none'
  }
  if (event?.source === 'linear' && event.subject && LINEAR_ISSUE_KEY_PATTERN.test(event.subject)) {
    return { linearIssue: event.subject }
  }
  return event?.conversation && threads?.adopt(event.conversation, chat, title) ? 'thread' : 'none'
}
