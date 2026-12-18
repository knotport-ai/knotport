// Archives each bot's inactive side chats into History › Archived, as Settings › Bots › Archive
// inactive chats says: a pass once startup settles and input is quiet, then every few hours, a batch
// at a time. Only this window knows pins, unread replies, open tabs and listening, so it picks; the
// bot's host checks each pick again (idle, untouched, no tab, no open item) before it archives.
import { useEffect, useRef } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { scheduleAfterInputQuiet } from '@/lib/window-activity/input-quiet-scheduler'
import { useAppStore } from '@/store'
import { useListening } from '@/components/listening/listening-store'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatAutoArchiveCandidates,
  readBotChatArchives,
  type BotChatArchives
} from '../../../../shared/bots/bot-chat-archive'
import {
  BOT_CHAT_AUTO_ARCHIVE_BATCH,
  botChatAutoArchiveIdleMs,
  normalizeBotChatAutoArchiveDays
} from '../../../../shared/bots/bot-chat-auto-archive-days'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import { useBotChatTree, type BotChatTree } from './use-bot-chat-tree'
import { rereadChatTopics } from './use-chat-topics'

/** The first pass waits for startup to settle; later ones come this often. */
const BOT_CHAT_ARCHIVE_FIRST_PASS_MS = 30_000
const BOT_CHAT_ARCHIVE_PASS_EVERY_MS = 6 * 60 * 60 * 1000
/** A full batch leaves more: the next comes soon. */
const NEXT_BATCH_MS = 60_000
/** After a refused or failed pass. */
const RETRY_MS = 15 * 60 * 1000
/** The chats not read yet, or their host down: look again shortly. */
const NOT_READY_MS = 20_000

export function BotChatAutoArchive(): React.JSX.Element | null {
  const days = useAppStore((s) =>
    normalizeBotChatAutoArchiveDays(s.settings?.botChatAutoArchiveDays)
  )
  const ready = useAppStore((s) => s.workspaceSessionReady)
  const bots = useBots(days > 0 && ready)
  if (days === 0 || !ready) {
    return null
  }
  const idleMs = botChatAutoArchiveIdleMs(days)
  return (
    <>
      {bots
        .filter((bot) => !isBotSingleSession(bot))
        .map((bot) => (
          // A new idle period starts its passes over.
          <BotChatArchivePasses
            key={`${botRefKey(bot)}\u0000${idleMs}`}
            bot={bot}
            idleMs={idleMs}
          />
        ))}
    </>
  )
}

/** What one pass reads at its moment, apart from the bot's chats and archive. */
export type BotChatArchiveWindowHolds = {
  pins: ReadonlySet<string>
  openSessionIds: ReadonlySet<string>
  heldSessionIds: ReadonlySet<string>
  /** The bot is listening in this window now: nothing of it archives. */
  listening: boolean
}

function windowHolds(bot: Bot): BotChatArchiveWindowHolds {
  const state = useAppStore.getState()
  const openSessionIds = new Set<string>()
  for (const tabs of Object.values(state.unifiedTabsByWorktree)) {
    for (const tab of tabs ?? []) {
      if (tab.contentType === 'agent-session' && tab.entityId) {
        openSessionIds.add(tab.entityId)
      }
    }
  }
  const { active, threads } = useListening.getState()
  const ofBot = (other: Bot): boolean => other.id === bot.id && other.hostId === bot.hostId
  const heldSessionIds = new Set<string>()
  for (const thread of Object.values(threads)) {
    if (!ofBot(thread.session.bot)) {
      continue
    }
    for (const row of thread.rows) {
      const delegation = row.answer?.delegation
      if (delegation && delegation !== 'pending') {
        heldSessionIds.add(delegation.sessionId)
      }
    }
  }
  return {
    pins: new Set(state.pinnedBotChatIds),
    openSessionIds,
    heldSessionIds,
    listening: active !== null && active !== undefined && ofBot(active.bot)
  }
}

type BotChatTreePassView = Pick<
  BotChatTree,
  'chats' | 'state' | 'landed' | 'refreshFailed' | 'changeUnread' | 'tabsUnavailable'
>

/** The pass's picks, or null when it must wait: a read not settled, a host down or keeping no archive. */
export function botChatArchivePassPicks(input: {
  tree: BotChatTreePassView
  archives: BotChatArchives | null
  offline: boolean
  holds: BotChatArchiveWindowHolds
  now: number
  idleMs: number
}): { chatId: string; activeAt: number }[] | null {
  const { tree, archives, holds } = input
  if (
    input.offline ||
    archives === null ||
    tree.state !== 'ready' ||
    !tree.landed ||
    tree.refreshFailed ||
    tree.changeUnread ||
    tree.tabsUnavailable === true
  ) {
    return null
  }
  if (holds.listening) {
    return []
  }
  return botChatAutoArchiveCandidates({
    chats: tree.chats,
    archives,
    pins: holds.pins,
    openSessionIds: holds.openSessionIds,
    heldSessionIds: holds.heldSessionIds,
    now: input.now,
    idleMs: input.idleMs
  })
}

/** One pass: the archive read fresh from the bot's host, then the picks written, if any. Resolves
 *  to how long until the next pass. */
async function runBotChatArchivePass(
  bot: Bot,
  idleMs: number,
  latest: { tree: BotChatTreePassView; offline: boolean }
): Promise<number> {
  if (latest.offline || latest.tree.state !== 'ready') {
    return NOT_READY_MS
  }
  const archives = readBotChatArchives(
    await callBotRpc<unknown>(bot, 'bots.chats.group.list', { botId: bot.id })
  )
  if (archives === null) {
    // A host that keeps no archive: look again only as often as passes come.
    return BOT_CHAT_ARCHIVE_PASS_EVERY_MS
  }
  const picks = botChatArchivePassPicks({
    ...latest,
    archives,
    holds: windowHolds(bot),
    now: Date.now(),
    idleMs
  })
  if (picks === null) {
    return NOT_READY_MS
  }
  if (picks.length === 0) {
    return BOT_CHAT_ARCHIVE_PASS_EVERY_MS
  }
  await callBotRpc(bot, 'bots.chats.group.write', {
    botId: bot.id,
    change: { action: 'autoArchive', idleMs, chats: picks }
  })
  rereadChatTopics(bot)
  return picks.length >= BOT_CHAT_AUTO_ARCHIVE_BATCH
    ? NEXT_BATCH_MS
    : BOT_CHAT_ARCHIVE_PASS_EVERY_MS
}

function BotChatArchivePasses({ bot, idleMs }: { bot: Bot; idleMs: number }): null {
  // The bot's chats are already read for its unread count; a pass takes them as they are then.
  const tree = useBotChatTree(bot)
  const offline = useBotHostOffline(bot.hostId)
  const latest = useRef({ bot, tree, offline })
  useEffect(() => {
    latest.current = { bot, tree, offline }
  }, [bot, tree, offline])

  // Keyed by bot and idle period, so this loop starts once per mount.
  useEffect(() => {
    let stopped = false
    let cancel = (): void => {}
    const schedule = (delayMs: number): void => {
      cancel = scheduleAfterInputQuiet(pass, {
        delayMs,
        quietMs: 2000,
        idleTimeoutMs: 5000,
        maxWaitMs: delayMs + 5 * 60 * 1000
      })
    }
    function pass(): void {
      const { bot: current, ...view } = latest.current
      void runBotChatArchivePass(current, idleMs, view)
        .catch((error: unknown) => {
          console.warn('[bots] could not archive inactive chats:', error)
          return RETRY_MS
        })
        .then((next) => {
          if (!stopped) {
            schedule(next)
          }
        })
    }
    schedule(BOT_CHAT_ARCHIVE_FIRST_PASS_MS)
    return () => {
      stopped = true
      cancel()
    }
  }, [idleMs])

  return null
}
