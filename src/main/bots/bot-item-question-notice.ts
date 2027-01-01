// An agent asking its owner on an item: a banner and a phone push under its Needs permission switch,
// whose tap opens the item's page. Answering the question from any surface dismisses the active notice.
import type { Bot } from '../../shared/bot-types'
import { resolveBotItemOwnerActionFromQuestion } from '../../shared/bots/bot-item-owner-action'
import { botItemPaneKey } from '../../shared/bots/bot-notification-pane-keys'
import { formatBotItemNumber, type BotItem } from '../../shared/bots/bot-items'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import type { BotOwnerNoticeDeps } from './bot-could-not-finish'
import type { BotItemEventRecord } from './bot-items-schema'
import { botOwnerNoticeText } from './bot-owner-notice-copy'

type ActiveQuestionNotice = {
  notificationId: string
  controller: AbortController
}

const MAX_TRACKED_NOTICES = 128
const activeQuestionNotices = new Map<string, ActiveQuestionNotice>()

function questionNoticeKey(itemUid: string, questionEventId: string): string {
  return `${itemUid}\u0000${questionEventId}`
}

function trackQuestionNotice(
  itemUid: string,
  questionEventId: string,
  notificationId: string
): AbortSignal {
  const key = questionNoticeKey(itemUid, questionEventId)
  activeQuestionNotices.get(key)?.controller.abort()
  const controller = new AbortController()
  activeQuestionNotices.set(key, { notificationId, controller })
  while (activeQuestionNotices.size > MAX_TRACKED_NOTICES) {
    const oldest = activeQuestionNotices.keys().next().value
    if (oldest === undefined) {
      break
    }
    activeQuestionNotices.delete(oldest)
  }
  return controller.signal
}

/** Dismisses any live desktop/mobile notification for an answered or settled task question. */
export function dismissBotItemQuestionNotice(
  itemUid: string,
  questionEventId?: string,
  dismissMobile?: (notificationId: string) => void
): void {
  if (questionEventId) {
    const key = questionNoticeKey(itemUid, questionEventId)
    const entry = activeQuestionNotices.get(key)
    if (!entry) {
      return
    }
    activeQuestionNotices.delete(key)
    entry.controller.abort()
    dismissMobile?.(entry.notificationId)
    return
  }
  const prefix = `${itemUid}\u0000`
  for (const [key, entry] of activeQuestionNotices) {
    if (!key.startsWith(prefix)) {
      continue
    }
    activeQuestionNotices.delete(key)
    entry.controller.abort()
    dismissMobile?.(entry.notificationId)
  }
}

/** `write`: the events of the agent's write; one that moved the item to Needs you asks. Its move is
 *  its last event, and an earlier ask in the same millisecond can share the group. A promise ends once
 *  the notice went out or waits on disk. */
export function notifyBotItemQuestion(
  deps: BotOwnerNoticeDeps,
  bot: Bot | undefined,
  item: BotItem,
  write: readonly BotItemEventRecord[],
  urgency: Pick<NonNullable<OwnerNotice['attention']>, 'deadlineAt' | 'tellBy' | 'ownerAsked'> = {}
): ReturnType<BotOwnerNoticeDeps['notify']> {
  const asked = write.findLast((event) => event.kind === 'status' && event.data.to === 'needs_you')
  if (!bot || bot.paused || !bot.notifications.needsPermission || !asked) {
    return
  }
  const question = item.question
  const line = question ? resolveBotItemOwnerActionFromQuestion(question).detail : ''
  const id = `bot-item-ask:${item.uid}:${asked.id}`
  const localOwnerQuestion =
    question && !item.people?.length && !item.chat.startedIn && !bot.remoteBot && !bot.shareViewer
  const signal = localOwnerQuestion
    ? trackQuestionNotice(item.uid, question.eventId, id)
    : undefined
  return deps.notify({
    id,
    // One about a goal's proposal is tried again when it failed.
    tryOf: id,
    title: botOwnerNoticeText('askedYou', { bot: bot.name }),
    body: [`${formatBotItemNumber(item.number)} ${item.title}`, line].filter(Boolean).join(' · '),
    worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
    ...(localOwnerQuestion
      ? { task: { uid: item.uid, botId: bot.id, questionId: question.eventId }, signal }
      : {}),
    paneKey: botItemPaneKey(item.uid),
    attention: {
      category: 'questions',
      botId: bot.id,
      question: { uid: item.uid, event: asked.id },
      ...urgency
    }
  })
}
