import { BotHistoryResults, useBotHistory } from './BotHistoryResults'
import { useHistoryTarget, historyKey } from './open-bot-chats'
import { useChatTopics } from './use-chat-topics'
import { BotTopicOverview } from './BotTopicOverview'
import { useRef, useEffect, useMemo, useState } from 'react'
import { MessageSquarePlus, Search } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostDown, useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { orderChatsTab } from '../../../../shared/bots/bot-chat-tree-view'
import {
  BotUsageLimitStopsContext,
  indexUsageLimitStops,
  useBotUsageLimitStops
} from './use-bot-usage-limit-stops'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botChatViewer } from './bot-chat-viewer'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { useBotForWorkspace } from './bot-workspace'
import { BotPanelHeader } from './BotPanelHeader'
import { useBotStartSideChat } from './use-bot-new-chat-launch'
import { useBotNeedsYouCount, useBotNow } from './use-bot-now'
import { updateBotReporting } from './bot-update-reporting'
import { useBotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import { BotChatsPersonFilter } from './BotChatsPersonFilter'
import { botPersonPickName, useBotPeoplePick } from './BotPersonPickItems'
import {
  botPersonPick,
  sameBotPersonPick,
  type BotChatPersonPick
} from '../../../../shared/bots/bot-chat-people'

/** Activity's header, for a bot whose server is down: it says why the tab's actions are off. */
function OfflineHeader({ bot }: { bot: Bot }): React.JSX.Element {
  const now = useBotNow(bot)
  const needsYou = useBotNeedsYouCount(bot, now)
  const picture = useBotPictureSetting(bot, (updates) => updateBotReporting(bot, updates))
  return <BotPanelHeader bot={bot} needsYou={needsYou} picture={picture} offline />
}

export default function BotChatsPanel(): React.JSX.Element | null {
  const workspaceId = useAppStore((s) => s.activeWorktreeId)
  const bot = useBotForWorkspace(workspaceId)
  const viewer = useAppStore(botChatViewer)
  return bot ? (
    <BotChatsTab
      key={JSON.stringify([viewer, bot.hostId, bot.id])}
      bot={bot}
      workspaceId={workspaceId ?? undefined}
    />
  ) : null
}

export function BotChatsTab({
  bot,
  workspaceId
}: {
  bot: Bot
  workspaceId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const tree = useBotOwnChatTree(bot)
  const startSideChat = useBotStartSideChat(bot, workspaceId)
  // Its server is down: the last read shows with its actions off until it's back.
  const offline = useBotHostOffline(bot.hostId)
  const connecting = useBotHostDown(bot.hostId) === 'connecting'
  // The people the filter offers as this viewer sees them, the viewer first; null when unshared.
  const entries = useBotPeoplePick(bot)
  const [picked, setPick] = useState<BotChatPersonPick | null>(null)
  // The viewer's own chats until another pick; a person no longer shared with falls back to it.
  const pick = botPersonPick(entries, picked)
  const own = entries?.[0] !== undefined && sameBotPersonPick(pick, entries[0].pick)
  const pickName = entries && !own ? botPersonPickName(pick, entries) : null
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const chats = useMemo(
    () => orderChatsTab(tree.chats, pinnedBotChatIds),
    [tree.chats, pinnedBotChatIds]
  )
  // Its home's chats and runs, and each listed worker's own workspace.
  const stopWorkspaces = useMemo(
    () => [
      folderWorkspaceKey(bot.folderWorkspaceId),
      ...new Set(
        chats.flatMap((chat) =>
          [...chat.running, ...chat.finished].flatMap((worker) =>
            worker.worktreeId ? [worker.worktreeId] : []
          )
        )
      )
    ],
    [bot.folderWorkspaceId, chats]
  )
  const stops = useBotUsageLimitStops(bot, stopWorkspaces)
  const stopIndex = useMemo(() => indexUsageLimitStops(stops), [stops])
  const [query, setQuery] = useState('')
  const data = useChatTopics(bot)
  const target = useHistoryTarget()
  const selected = target.key === historyKey(bot)
  const topic = selected ? data.groups.find((group) => group.id === target.topic) : undefined
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!selected || target.topic) {
      return
    }
    const frame = requestAnimationFrame(() => field.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [selected, target])
  const clearPersonPick = (): void => setPick({ kind: 'everyone' })
  const results = useBotHistory(bot, chats, query, pick, clearPersonPick)
  const { history, setHistory, setSteps, searching } = results
  const searchLabel = own
    ? t('bots.chats.searchOwn', 'Search your chats')
    : pickName
      ? t('bots.chats.searchPerson', "Search {{name}}'s chats", { name: pickName })
      : t('bots.topics.search', 'Search all chats and messages')

  if (topic && !offline) {
    return (
      <BotTopicOverview
        bot={bot}
        topic={topic}
        data={data}
        chats={chats}
        workspaceId={workspaceId}
      />
    )
  }
  const tabs = [
    ['all', t('bots.topics.everything', 'All history')],
    ['archive', t('bots.topics.archive', 'Archived')],
    ['ended', t('bots.topics.ended', 'Ended')]
  ] as const
  return (
    <BotUsageLimitStopsContext.Provider value={stopIndex}>
      <div
        tabIndex={-1}
        className="@container scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto scroll-stable px-2 pt-2.5 pb-3 outline-none"
      >
        {/* Outside the fieldset, so its settings open offline too and say what's unavailable. */}
        {offline ? <OfflineHeader bot={bot} /> : null}
        <div className="flex items-center justify-between px-2 pb-2">
          <h2 className="text-sm font-semibold">{t('bots.topics.history', 'History')}</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={offline}
            data-bot-chats-new-chat=""
            onClick={() => startSideChat(bot.agent)}
            aria-label={t('bots.newChat.action', 'New chat')}
            title={t('bots.newChat.action', 'New chat')}
          >
            <MessageSquarePlus className="size-3.5" />
          </Button>
        </div>
        <div className="relative px-0.5 pb-2">
          <div className="relative min-w-0">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={field}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchLabel}
              aria-label={searchLabel}
              density="compact"
              inset="leadingIcon"
              adornment={entries ? 'trailing' : 'none'}
              disabled={offline}
            />
            {entries ? (
              <BotChatsPersonFilter
                entries={entries}
                pick={pick}
                onPick={(next) => {
                  setPick(next)
                  setSteps(0)
                }}
              />
            ) : null}
          </div>
        </div>
        {!searching ? (
          <div className="flex gap-1 px-1 pb-2">
            {tabs.map(([key, label]) => (
              <Button
                key={key}
                size="toolbar"
                variant="neutral-toggle"
                aria-pressed={history === key}
                onClick={() => {
                  setHistory(key)
                  setSteps(0)
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : null}
        <BotHistoryResults
          bot={bot}
          tree={tree}
          results={results}
          workspaceId={workspaceId}
          offline={offline}
          connecting={connecting}
          hidePerson={!entries || pick.kind !== 'everyone'}
        />
      </div>
    </BotUsageLimitStopsContext.Provider>
  )
}
