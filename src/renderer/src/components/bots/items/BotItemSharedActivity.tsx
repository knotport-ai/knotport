import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'
import { SharedTaskLink } from './SharedTaskLink'
import { isLocalOwnerUiBot } from './SharedTaskRequests'
import { useSharedTaskRequests } from './shared-task-requests-store'

export type MirroredQuestion = {
  kind: 'mirrored'
  key: string
  at: number
  waiting: boolean
  view: SharedTaskView
  reciprocal: boolean
}

export function useBotItemSharedActivity(bot: Bot, item: BotItem, deleted = false) {
  const t = useTranslate()
  const { tasks } = useSharedTaskRequests(
    !deleted && isLocalOwnerUiBot(bot) && !item.people?.length && !item.chat.startedIn
  )
  const incoming = new Map<string, SharedTaskView>()
  const outgoing = new Map<string, SharedTaskView>()
  for (const view of tasks) {
    if (view.mirror.uid === item.uid && view.mirror.botId === bot.id) {
      incoming.set(view.origin.uid, view)
    }
    if (view.origin.uid === item.uid && view.origin.botId === bot.id && view.mirror.uid) {
      outgoing.set(view.mirror.uid, view)
    }
  }

  // Untimed links belong with the item metadata. A reciprocal pair has just one link,
  // on the incoming card when there is a question to answer or review.
  const links: React.ReactNode[] = []
  const questions: MirroredQuestion[] = []
  for (const [uid, view] of outgoing) {
    if (!incoming.has(uid)) {
      links.push(
        <SharedTaskLink
          key={view.id}
          view={view}
          side="mirror"
          labelPrefix={t('sharedTask.mirroredIn', 'Mirrored in')}
        />
      )
    }
  }
  for (const [uid, view] of incoming) {
    const reciprocal = outgoing.has(uid)
    const ask = view.question
    if (ask) {
      questions.push({
        kind: 'mirrored',
        key: `mirrored:${uid}:${ask.event}`,
        at: ask.askedAt,
        waiting: ask.waiting && ask.lines.some((line) => !line.answered),
        view,
        reciprocal
      })
    } else {
      const label = reciprocal
        ? t('sharedTask.relatedTask', 'Related task')
        : t('sharedTask.originalTask', 'Original task')
      links.push(<SharedTaskLink key={view.id} view={view} side="origin" labelPrefix={label} />)
    }
  }
  return { links, questions }
}
