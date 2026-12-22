import React, { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { botTarget } from '@/lib/bot-hosts'
import { buildWorktreeAgentRows } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows'
import { selectLiveAgentStatusEntriesForWorktree } from '@/components/sidebar/workspace-card/activity/worktree-agent-row-selectors'
import { useNow } from '@/lib/window-activity/use-now'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { BotHostDown } from '@/lib/bot-host-views'
import {
  useBotPairedServerAsk,
  useBotWaits,
  useListedBotItemsNeedingOwner
} from '@/lib/bot-catalog'
import { usePublishedBotNeedsYou } from './bot-needs-you-published'
import { useStructuredAgentSessionsStarting } from '@/components/native-chat/session/status/structured-agent-session-status-hooks'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { formatWaitTime } from './bot-wait-copy'
import { CONNECTOR_SOURCE_ICONS } from '../native-chat/NativeChatConnectorAskerTag'
import { selectBotRowLine, type BotRowLine, type BotRowPlace } from './bot-row-activity-line'
import {
  botRowActivityAt,
  botRowLineText,
  botRowReplyingAt
} from '../../../../shared/bots/bot-row-line'
import { countLiveBotWorkspaces } from '../../../../shared/bots/bot-sidebar-workspaces'
import { useBotStatusWorkerWorkspaces, useLiveWorkspaceStatuses } from './use-bot-worker-statuses'
import { useBotOthersWorkScope, useBotOwnChats } from '@/lib/bot-own-work'
import { useBotHomeStatus } from './use-bot-home-status'
import {
  botRowLimit,
  usageLimitStopText,
  type BotRowLimit
} from '../../../../shared/bots/bot-usage-limit-stop'
import { useBotUsageLimitStops } from './use-bot-usage-limit-stops'

const NO_LINKS: NonNullable<FolderWorkspace['externalConversations']> = []
const NO_ENTRIES: AgentStatusEntry[] = []

/** What the bot row's second line says, if anything. `needsYou`, where the caller reads the bot's
 *  Needs you count, is the count the line falls back to. */
export function useBotRowLine(
  bot: Bot,
  home: FolderWorkspace,
  needsYou?: number
): {
  line: BotRowLine | null
  limit: BotRowLimit | null
  now: number
  needsYou: boolean
  needsYouCount: number
  activeTaskCount: number
  workers: ReturnType<typeof countLiveBotWorkspaces>
} {
  const t = useTranslate()
  const links = home.externalConversations ?? NO_LINKS
  const chats = useBotOwnChats(bot.paused ? null : bot)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const pinnedPaneKeys = useMemo(() => {
    if (bot.paused || pinnedBotChatIds.length === 0) {
      return undefined
    }
    const keys = new Set<string>()
    for (const sessionId of pinnedBotChatIds) {
      keys.add(chatPaneKey(sessionId))
    }
    return keys
  }, [bot.paused, pinnedBotChatIds])
  const paneKeys = useMemo(
    () =>
      bot.paused
        ? []
        : [
            ...(bot.chatSessionId ? [chatPaneKey(bot.chatSessionId)] : []),
            ...links.map((link) => link.paneKey),
            ...(chats ?? []).map((chat) => chat.paneKey)
          ],
    [bot.paused, bot.chatSessionId, links, chats]
  )
  // Its chats' and threads' own status rows: a settled chat has no tab, so the home's row list drops it.
  const ownEntries = useAppStore(
    useShallow((state) =>
      paneKeys.flatMap((paneKey) => {
        const entry = state.agentStatusByPaneKey.get(paneKey)
        return entry ? [entry] : []
      })
    )
  )
  // The rest of its home's open sessions (runs, Look around), which count only as needing you or working.
  const homeEntries = useAppStore((state) =>
    bot.paused
      ? NO_ENTRIES
      : selectLiveAgentStatusEntriesForWorktree(state, folderWorkspaceKey(home.id))
  )
  // Other people's chats and workers in the Home are theirs, not this reader's work.
  const others = useBotOthersWorkScope(bot)
  const entries = useMemo(() => {
    const own = new Set(ownEntries.map((entry) => entry.paneKey))
    return [
      ...ownEntries,
      ...homeEntries.filter((entry) => !own.has(entry.paneKey) && !others.hasPane(entry.paneKey))
    ]
  }, [ownEntries, homeEntries, others])
  const sessionIds = useMemo(
    () =>
      bot.paused
        ? []
        : [...(bot.chatSessionId ? [bot.chatSessionId] : []), ...links.map((l) => l.sessionId)],
    [bot.paused, bot.chatSessionId, links]
  )
  const startingSessionIds = useStructuredAgentSessionsStarting(sessionIds, botTarget(bot))
  const waits = useBotWaits(bot)
  const pairedServerAsk = useBotPairedServerAsk(bot)
  const statusWorkers = useBotStatusWorkerWorkspaces(bot, home)
  const workerIds = useMemo(
    () => (bot.paused ? [] : statusWorkers.map((worktree) => worktree.id)),
    [bot.paused, statusWorkers]
  )
  const workerStatuses = useLiveWorkspaceStatuses(workerIds)
  const stopWorkspaces = useMemo(
    () => (bot.paused ? [] : [folderWorkspaceKey(home.id), ...workerIds]),
    [bot.paused, home.id, workerIds]
  )
  const [stop] = useBotUsageLimitStops(bot, stopWorkspaces)
  const workers = useMemo(() => countLiveBotWorkspaces(workerStatuses), [workerStatuses])
  const now = useNow(60_000)
  const rows = useMemo(() => buildWorktreeAgentRows({ tabs: [], entries, now }), [entries, now])
  // Its home's own status also reads terminal pane titles, which `rows` (built without tabs) misses.
  const homeStatus = useBotHomeStatus(bot, folderWorkspaceKey(home.id))
  // The panel, tab badge or toggle's count when one is mounted for the bot; else the rows' own asks
  // plus the items its host's list counted. Neither starts a read.
  const published = usePublishedBotNeedsYou(bot)
  const listedItems = useListedBotItemsNeedingOwner(bot)
  // Any of its own rows or workers working or waiting: the line is theirs, not the stop's.
  const busy = useMemo(
    () =>
      homeStatus === 'working' ||
      homeStatus === 'permission' ||
      workers.working > 0 ||
      workers.permission > 0 ||
      rows.some(
        (row) =>
          row.rowSource !== 'subagent' &&
          (row.state === 'working' || row.state === 'blocked' || row.state === 'waiting')
      ),
    [homeStatus, rows, workers]
  )
  const ownAskingCount = useMemo(
    () =>
      bot.paused
        ? 0
        : (pairedServerAsk ? 1 : 0) +
          rows.filter(
            (row) =>
              row.rowSource !== 'subagent' && (row.state === 'blocked' || row.state === 'waiting')
          ).length,
    [bot.paused, pairedServerAsk, rows]
  )
  const needsYouCount = bot.paused
    ? 0
    : (needsYou ?? published ?? ownAskingCount + workers.permission + (listedItems ?? 0))
  const activeTaskCount = bot.paused ? 0 : workers.working
  const hasNeedsYou = !bot.paused && needsYouCount > 0
  const line = selectBotRowLine(
    {
      paused: bot.paused,
      pairedServerAsk,
      startingSessionIds,
      rows,
      chatSessionId: bot.chatSessionId,
      links,
      chats,
      waits,
      workers,
      needsYou: needsYou ?? published ?? undefined,
      itemsNeedingYou: listedItems ?? undefined,
      pinnedPaneKeys,
      now
    },
    t
  )
  const limit = botRowLimit(stop, line, busy, bot.chatSessionId, links, t)
  return { line, limit, now, needsYou: hasNeedsYou, needsYouCount, activeTaskCount, workers }
}

/** How long ago the line's activity was, shown on the row's first line. */
export function botRowLineAge(
  line: BotRowLine | null,
  now: number,
  intlLocale: string
): string | null {
  return line?.kind === 'activity' && line.at !== null
    ? formatUiShortTimeAgo(line.at, intlLocale, now)
    : null
}

/** The second line: its text truncates first, the trailing control stays. */
export function BotRowLineView({
  line,
  limit = null,
  title,
  fallback = null,
  unread,
  now,
  down = null,
  leading = null,
  trailing = null
}: {
  line: BotRowLine | null
  limit?: BotRowLimit | null
  title?: string
  /** Shown when there is no line: the bot's purpose, so the row has no blank line. */
  fallback?: string | null
  unread: boolean
  now: number
  /** Its server can't be reached (away, or still connecting), so the line says so in place of its
   *  last activity. */
  down?: BotHostDown
  /** Before the text: a paired server's host pill, as a remote workspace's second line has. */
  leading?: React.ReactNode
  trailing?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
      {leading}
      <span title={title} className={cn('min-w-0 flex-1 truncate', unread && 'text-foreground')}>
        <BotRowLineText line={line} limit={limit} fallback={fallback} now={now} down={down} />
      </span>
      {trailing}
    </div>
  )
}

/** The line's words, with a place's label and icon, for a container that truncates them. */
export function BotRowLineText({
  line,
  limit = null,
  fallback = null,
  now,
  down = null
}: {
  line: BotRowLine | null
  limit?: BotRowLimit | null
  /** Shown when there is no line: the bot's purpose. */
  fallback?: string | null
  now: number
  down?: BotHostDown
}): React.JSX.Element {
  const t = useTranslate()
  if (down) {
    return <>{botHostDownText(t, down)}</>
  }
  if (limit) {
    const stopText = usageLimitStopText(t, limit.stop)
    return limit.place ? <ActivityAtLabel place={limit.place} text={stopText} /> : <>{stopText}</>
  }
  if (line?.kind === 'activity' && line.place) {
    const cleanText = formatPlainTextPreview(line.text)
    return cleanText ? (
      <ActivityAtLabel place={line.place} text={cleanText} />
    ) : (
      <BotRowPlaceLabel place={line.place} />
    )
  }
  if (line?.kind === 'replying' && line.place) {
    return <ReplyingAtLabel place={line.place} />
  }
  if (line) {
    const rendered = lineText(t, line, now)
    return <>{line.kind === 'activity' ? formatPlainTextPreview(rendered) : rendered}</>
  }
  return <>{fallback ? formatPlainTextPreview(fallback) : ''}</>
}

/** The hover card's copy of the row's line, whole and with markdown stripped. */
export function BotHoverLatestLine({
  line,
  now,
  belowShareLine = false
}: {
  line: BotRowLine | null
  now: number
  /** The share line above already draws the divider. */
  belowShareLine?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (!line || line.kind === 'paused') {
    return null
  }
  const age =
    line.kind === 'activity' && line.at !== null
      ? formatUiRelativeTime(line.at - now, intlLocale)
      : null
  const text = formatPlainTextPreview(lineText(t, line, now))
  return (
    <div
      className={cn(
        'line-clamp-3 text-xs leading-snug text-foreground',
        belowShareLine ? 'mt-2' : 'mt-2.5 border-t border-border pt-2'
      )}
    >
      {age ? <span className="text-muted-foreground">{age} · </span> : null}
      {text}
    </div>
  )
}

function BotRowPlaceLabel({ place }: { place: BotRowPlace }): React.JSX.Element {
  const SourceIcon = place.source ? CONNECTOR_SOURCE_ICONS[place.source] : undefined
  return (
    <span className="font-medium text-foreground">
      {SourceIcon ? <SourceIcon className="mr-1 inline-block size-3 align-[-2px]" /> : null}
      {place.label}
    </span>
  )
}

const PLACE_SLOT = '\u0000'

function ReplyingAtLabel({ place }: { place: BotRowPlace }): React.JSX.Element {
  const t = useTranslate()
  return <PlaceInWords place={place} words={botRowReplyingAt(t, place, PLACE_SLOT)} />
}

function ActivityAtLabel({ place, text }: { place: BotRowPlace; text: string }): React.JSX.Element {
  const t = useTranslate()
  return <PlaceInWords place={place} words={botRowActivityAt(t, place, text, PLACE_SLOT)} />
}

/** `words` with the place's label and icon where they hold `PLACE_SLOT`. */
function PlaceInWords({ place, words }: { place: BotRowPlace; words: string }): React.JSX.Element {
  const [before = '', after = ''] = words.split(PLACE_SLOT)
  return (
    <>
      {before}
      <BotRowPlaceLabel place={place} />
      {after}
    </>
  )
}

// Takes the render's t, not module translate(): React Compiler memoizes this call on its arguments,
// so a module translate() here kept the previous language after a switch.
function lineText(t: Translate, line: BotRowLine, now: number): string {
  return botRowLineText(line, t, (by) => formatWaitTime(by, now))
}

/** Single-line stripped preview text for a compact sidebar row. */
export function formatSingleLineSidebarPreview(
  raw: string | null | undefined,
  name: string
): string | null {
  const stripped = formatPlainTextPreview(raw)
  if (!stripped || stripped.toLowerCase() === name.trim().toLowerCase()) {
    return null
  }
  return stripped
}

/** What a bot's line says while its server can't be reached. */
export function botHostDownText(t: Translate, down: Exclude<BotHostDown, null>): string {
  return down === 'connecting'
    ? t('bots.row.connecting', 'Connecting…')
    : t('bots.row.disconnected', 'Disconnected')
}
