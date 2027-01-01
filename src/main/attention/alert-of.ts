// What the attention rules go by, from each kind of alert this computer sends. An agent's reply or a
// person's message stays where it is: a held alert keeps only its heading and where it opens.
import { BLOCKING_OF } from '../../shared/attention/attention-router'
import type { AttentionCategory } from '../../shared/attention/attention-settings'
import type { WaitingAlertView } from '../../shared/attention/attention-view'
import { isAgentNeedsInputAlert } from '../../shared/notifications/mobile-push-alert'
import type { NotificationDispatchRequest } from '../../shared/notifications/notification-settings-types'
import type { MobileNotificationDispatchEvent } from '../runtime/push/notifications/mobile-notification-event'
import { notifiedPaneOpens } from '../notifications/notified-pane'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import { nameOf, type AlertChannels, type AttentionAlert, type HeldAlert } from './attention-alert'

/** A bot's or the host's own news, with its second line: the item it is about, or what went wrong. */
export function alertOfNotice(notice: OwnerNotice): AttentionAlert {
  const { id, title, body, worktreeId, paneKey, task, attention, tryOf } = notice
  const category = attention?.category ?? 'updates'
  return {
    id,
    category,
    blocking: BLOCKING_OF[category],
    to: { desktop: notice.desktop !== false, phone: notice.phone !== false },
    title,
    ...(body ? { detail: body } : {}),
    target: {
      notificationId: id,
      worktreeId,
      paneKey,
      task,
      botId: attention?.botId,
      question: attention?.question,
      briefing: attention?.briefing,
      phoneKind: notice.phoneKind
    },
    deadlineAt: attention?.deadlineAt,
    tellBy: attention?.tellBy,
    ownerAsked: attention?.ownerAsked,
    tryOf
  }
}

type AgentNews = Pick<
  NotificationDispatchRequest,
  | 'source'
  | 'agentState'
  | 'attentionKey'
  | 'notificationId'
  | 'executionHost'
  | 'workspaceExecutionHostId'
  | 'worktreeId'
  | 'paneKey'
  | 'structuredOrigin'
  | 'surface'
>

function categoryOf(news: Pick<AgentNews, 'agentState'> & { source: string }): AttentionCategory {
  if (news.source === 'conversation') {
    return 'people'
  }
  return isAgentNeedsInputAlert(news.source, news.agentState) ? 'questions' : 'updates'
}

function alertOfNews(news: Omit<AgentNews, 'source'> & { source: string }, title: string) {
  const category = categoryOf(news)
  return {
    // The host and a window may both tell of one turn, under the same key.
    id:
      news.attentionKey ??
      news.notificationId ??
      JSON.stringify([news.source, news.executionHost, news.worktreeId, news.paneKey]),
    category,
    blocking: BLOCKING_OF[category],
    title,
    target: {
      notificationId: news.notificationId,
      worktreeId: news.worktreeId,
      paneKey: news.paneKey,
      chat: news.surface === 'agent-session' || news.structuredOrigin !== undefined,
      executionHost: news.executionHost,
      workspaceExecutionHostId: news.workspaceExecutionHostId,
      origin: news.structuredOrigin
    }
  }
}

/** What a window or this computer's agents tell the owner's phones. */
export function alertOfPhoneEvent(event: MobileNotificationDispatchEvent): AttentionAlert {
  const alert = alertOfNews(event, event.title)
  const { source, agentState } = event
  return {
    ...alert,
    to: { desktop: false, phone: true },
    target: { ...alert.target, phoneKind: { source, agentState } }
  }
}

/** What a window asks to show, and where it would. */
export function alertOfWindowRequest(
  request: NotificationDispatchRequest,
  title: string,
  to: AlertChannels
): AttentionAlert {
  const { source, agentState, ownerAsked } = request
  const alert = { ...alertOfNews(request, title), to, ownerAsked }
  // Chats between people never go to a phone from here.
  return source === 'conversation'
    ? { ...alert, target: { ...alert.target, conversation: request.conversation?.target } }
    : { ...alert, target: { ...alert.target, phoneKind: { source, agentState } } }
}

/** A held alert sent on its own after all. */
export function noticeOfHeld(alert: HeldAlert): OwnerNotice {
  const { id, title, detail } = alert
  const { worktreeId, paneKey, task, phoneKind } = alert.target
  return {
    id,
    // A phone may have it from before it was put away.
    tryOf: alert.tryOf ?? nameOf(alert),
    title,
    body: detail ?? '',
    ...(worktreeId ? { worktreeId } : {}),
    ...(paneKey ? { paneKey } : {}),
    ...(task ? { task } : {}),
    ...(phoneKind ? { phoneKind } : {})
  }
}

/** What a window shows of a held alert. */
export function viewOfHeld(alert: HeldAlert): WaitingAlertView {
  const { id, category, title, detail, heldAt, releaseAt } = alert
  const { task, conversation } = alert.target
  return {
    id,
    category,
    title,
    ...(detail ? { detail } : {}),
    heldAt,
    releaseAt,
    opens: Boolean(task ?? conversation) || notifiedPaneOpens(alert.target)
  }
}
