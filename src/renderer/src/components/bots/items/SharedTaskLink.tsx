import { ArrowUpRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type {
  SharedTaskView,
  TaskEndpoint,
  TaskNotice
} from '../../../../../shared/bots/shared-task-approval'
import { readSharedRequests } from './shared-task-requests-store'

let navigationGeneration = 0

function isLocalOwnerBot(bot: {
  hostId: string
  remoteBot?: unknown
  shareViewer?: unknown
  itemsPeopleScope?: unknown
}): boolean {
  return (
    bot.hostId === 'local' && !bot.remoteBot && !bot.shareViewer && !bot.itemsPeopleScope
  )
}

export async function openSharedTask(
  view: SharedTaskView,
  side: 'origin' | 'mirror'
): Promise<boolean> {
  const attempt = ++navigationGeneration
  const target: TaskEndpoint = view[side]
  if (!target.uid) {
    return false
  }
  const [{ openBotHome }, { readHostBots }, { openBotItem }] = await Promise.all([
    import('@/lib/bot-catalog'),
    import('@/lib/bot-catalog-snapshot'),
    import('./bot-item-open')
  ])
  // Re-verify the target task is still accessible on the host before opening.
  const shown = await callRuntimeRpc<{ item: BotItem }>(
    ownBotHost().target,
    'bots.items.owner.show',
    { botId: target.botId, item: target.uid, newest: true }
  ).catch(() => null)
  if (
    attempt !== navigationGeneration ||
    !shown ||
    shown.item.uid !== target.uid ||
    shown.item.owner.botId !== target.botId ||
    shown.item.people?.length
  ) {
    return false
  }
  const bot = readHostBots('local').find((entry) => entry.id === target.botId && isLocalOwnerBot(entry))
  if (!bot || !openBotHome(bot)) {
    return false
  }
  openBotItem(bot, target.uid)
  return true
}

export function SharedTaskLink({
  view,
  side = 'origin',
  labelPrefix
}: {
  view: SharedTaskView
  side?: 'origin' | 'mirror'
  labelPrefix?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [missing, setMissing] = useState(false)
  const target = view[side]
  if (!target.uid || !target.number) {
    return null
  }
  if (missing) {
    return (
      <span role="status" className="text-xs text-muted-foreground">
        {t('sharedTask.unavailable', 'Task unavailable')}
      </span>
    )
  }
  return (
    <button
      type="button"
      data-shared-task={side}
      className="inline-flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-[var(--text-link,var(--callout-note))] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={() => {
        void openSharedTask(view, side)
          .catch(() => false)
          .then((ok) => {
            if (!ok) {
              setMissing(true)
            }
          })
      }}
    >
      {labelPrefix ? <span>{labelPrefix} ·</span> : null}
      <bdi>{target.name}</bdi>
      <span>#{target.number}</span>
      <ArrowUpRight className="size-3 shrink-0" aria-hidden />
    </button>
  )
}

export async function openTaskNotice(task: TaskNotice): Promise<boolean> {
  const attempt = ++navigationGeneration
  const [{ openBotHome }, { readHostBots }, { openBotItem }] = await Promise.all([
    import('@/lib/bot-catalog'),
    import('@/lib/bot-catalog-snapshot'),
    import('./bot-item-open')
  ])
  const shown = await callRuntimeRpc<{ item: BotItem }>(
    ownBotHost().target,
    'bots.items.owner.show',
    {
      botId: task.botId,
      item: task.uid,
      newest: true
    }
  ).catch(() => null)
  const item = shown?.item
  if (
    !item ||
    item.uid !== task.uid ||
    item.owner.botId !== task.botId ||
    item.people?.length ||
    item.chat.startedIn ||
    item.status === 'done' ||
    item.status === 'canceled'
  ) {
    return false
  }
  if ('questionId' in task) {
    if (item.question?.eventId !== task.questionId || item.status !== 'needs_you') {
      return false
    }
  } else {
    const { approvals } = await readSharedRequests().catch(() => ({ tasks: [], approvals: [] }))
    const stillPending = approvals.some(
      (row) =>
        row.id === task.requestId && row.createdAt === task.version && row.status === 'pending'
    )
    if (!stillPending) {
      return false
    }
  }
  const bot = readHostBots('local').find(
    (entry) => entry.id === task.botId && isLocalOwnerBot(entry) && !entry.paused
  )
  if (attempt !== navigationGeneration || !bot || !openBotHome(bot)) {
    return false
  }
  openBotItem(bot, task.uid)
  return true
}
