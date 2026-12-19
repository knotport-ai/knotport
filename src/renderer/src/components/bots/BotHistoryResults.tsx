import type { BotChatTree } from './use-bot-chat-tree'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import {
  isBotChatInactiveForHistory,
  type BotChatInactiveOptions
} from '../../../../shared/bots/bot-chat-archive'
import { isPinnedKey } from '../../../../shared/sidebar-pins'
import {
  botChatListView,
  botChatMoreMatchesNote,
  botChatTreeStepIsPartial,
  type BotChatListView
} from '../../../../shared/bots/bot-chat-tree-view'
import {
  createBotChatSearchHook,
  type BotChatSearchAsk
} from '../../../../shared/bots/use-bot-chat-search'
import type { BotChatSearchResult } from '../../../../shared/bots/bot-chat-search'
import { BotChatTreeGroup } from './BotChatTreeGroup'
import { BotChatTreeWorkerRow } from './BotChatTreeWorkerRow'
import { BotChatPaging } from './BotChatRowControls'
import { BotChatsSkeleton } from './BotChatsSkeleton'
import { botChatPickParam, type BotChatPersonPick } from '../../../../shared/bots/bot-chat-people'
import { useBotHomeFrontTab } from './use-bot-sidebar-older-chats'
import { useBotChatInactiveOptions } from './use-bot-inactive-history'
import { useChatTopics } from './use-chat-topics'
import { BotHistoryArchivedGroups, type BotHistoryArchivedGroup } from './BotHistoryArchivedGroups'
import {
  botSidebarListedChats,
  isOrdinaryBotChat
} from '../../../../shared/bots/bot-sidebar-chat-groups'
import { botChatGroupArchiveView } from '../../../../shared/bots/bot-chat-group-archive'
import type { ChatTopics } from '../../../../shared/bots/bot-chat-topics'

const useBotChatSearch = createBotChatSearchHook({ useCallback, useEffect, useMemo, useState })

const NOTE = 'px-2 pt-1 text-2xs text-muted-foreground'
const HEADING = 'px-2 pt-2.5 pb-1 text-xs font-medium text-muted-foreground'
/** Why this bot's chats couldn't be listed. */
function ChatsReadNote({ retry }: { retry: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className={NOTE}>
      {t('bots.chats.readFailed', "Couldn't read this bot's chats.")}{' '}
      <Button variant="link" size="inlineText" onClick={retry}>
        {t('bots.chats.searchRetry', 'Try again')}
      </Button>
    </p>
  )
}

/** Keep search results and folds in the panel when the overview temporarily replaces its list. */
export function useBotHistory(
  bot: Bot,
  chats: BotChatTreeChat[],
  query: string,
  pick: BotChatPersonPick
) {
  const [history, setHistory] = useState<'all' | 'archive' | 'ended'>('all')
  const [steps, setSteps] = useState(0)
  const t = useTranslate()
  // The panel's own folds, apart from the sidebar's: every chat starts folded here.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set())
  const fold = (chatId: string, open: boolean): void =>
    setUnfolded((current) => {
      const next = new Set(current)
      if (open) {
        next.add(chatId)
      } else {
        next.delete(chatId)
      }
      return next
    })
  const { hostId, id: botId } = bot
  const person = botChatPickParam(pick)
  const ask = useCallback<BotChatSearchAsk>(
    (text) =>
      callBotRpc<BotChatSearchResult>({ hostId }, 'bots.chats.search', {
        botId,
        query: text,
        ...(person === undefined ? {} : { person })
      }).catch((error: unknown) => {
        console.error('Failed to search bot chats:', error)
        throw error
      }),
    [hostId, botId, person]
  )
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const pinnedChatSet = useMemo(
    () => (pinnedBotChatIds.length > 0 ? new Set(pinnedBotChatIds) : undefined),
    [pinnedBotChatIds]
  )
  const front = useBotHomeFrontTab(bot.folderWorkspaceId)
  const inactive = useBotChatInactiveOptions(bot, front)
  const records = useMemo(
    () => historyChats(chats, history, { pinnedChatIds: pinnedChatSet, inactive }),
    [chats, history, pinnedChatSet, inactive]
  )
  const search = useBotChatSearch(ask, chats, query)
  const { found, older, noMatch, searchFailed, moreMatches } = botChatListView(records, {
    steps,
    query,
    search,
    pick
  })
  const searching = query.trim() !== ''
  // The host's search answer knows nothing of this viewer's archive: its hits take the list's mark.
  const marked = withListArchiveMarks(found, chats)
  // A search lists the chats it found by their own words, then the workers it found by title.
  const chatHits = marked.filter((hit) => hit.matches === null)
  const workerHits = marked.flatMap(({ chat, matches }) =>
    matches
      ? [...chat.running, ...chat.finished]
          .filter((worker) => matches.has(worker.key))
          .map((worker) => ({ chat, worker }))
      : []
  )
  const formerHomes = chatHits.filter((hit) => hit.chat.formerHomeAt !== undefined)
  const topics = useChatTopics(bot)
  const archivedGroups = useMemo(
    () =>
      searching || history === 'ended'
        ? []
        : historyArchivedGroups(chats, topics, records, pinnedChatSet, inactive),
    [searching, history, chats, topics, records, pinnedChatSet, inactive]
  )
  // A chat of an archived group lists under that group, not on its own as well.
  const grouped = new Set(archivedGroups.flatMap(({ hits }) => hits.map(({ chat }) => chat.chatId)))
  const archived = chatHits.filter(
    (hit) =>
      hit.chat.formerHomeAt === undefined &&
      hit.chat.archivedAt !== undefined &&
      !grouped.has(hit.chat.chatId)
  )
  const inactiveHits = chatHits.filter(
    (hit) =>
      hit.chat.formerHomeAt === undefined &&
      hit.chat.archivedAt === undefined &&
      !hit.chat.closed &&
      !grouped.has(hit.chat.chatId)
  )
  const ended = chatHits.filter(
    (hit) =>
      hit.chat.formerHomeAt === undefined && hit.chat.archivedAt === undefined && hit.chat.closed
  )
  const sections = searching
    ? [[t('bots.chats.title', 'Chats'), chatHits] as const]
    : [
        [t('bots.topics.old', 'Archived Home Chats'), formerHomes] as const,
        [t('bots.topics.archivedChats', 'Archived chats'), archived] as const,
        [t('bots.topics.inactiveChats', 'Inactive chats'), inactiveHits] as const,
        [t('bots.topics.closed', 'Ended chats'), ended] as const
      ]
  return {
    history,
    setHistory,
    steps,
    setSteps,
    sections,
    archivedGroups,
    searching,
    chatHits,
    workerHits,
    search,
    older,
    noMatch,
    searchFailed,
    moreMatches,
    unfolded,
    fold
  }
}

export function BotHistoryResults({
  bot,
  tree,
  results,
  workspaceId,
  offline,
  connecting,
  hidePerson
}: {
  bot: Bot
  tree: BotChatTree
  results: ReturnType<typeof useBotHistory>
  workspaceId?: string
  offline: boolean
  connecting: boolean
  hidePerson: boolean
}) {
  const t = useTranslate()
  const {
    steps,
    setSteps,
    sections,
    archivedGroups,
    searching,
    chatHits,
    workerHits,
    search,
    older,
    noMatch,
    searchFailed,
    moreMatches,
    unfolded,
    fold
  } = results
  return (
    <fieldset disabled={offline} className="contents">
      {tree.chats.length === 0 && tree.state !== 'ready' ? (
        // A host still connecting has nothing to say yet: its chats are loading, not unreadable.
        tree.state === 'loading' || connecting ? (
          <BotChatsSkeleton />
        ) : (
          <ChatsReadNote retry={tree.retry} />
        )
      ) : null}
      {!searching && tree.state === 'ready' && !chatHits.length && !archivedGroups.length ? (
        <p className={NOTE}>
          {t('bots.topics.empty', 'No history here yet. Search to find active chats.')}
        </p>
      ) : null}
      <BotHistoryArchivedGroups
        bot={bot}
        groups={archivedGroups}
        headingClassName={HEADING}
        renderChat={(chat) => (
          <BotChatTreeGroup
            key={chat.chatId}
            bot={bot}
            workspaceId={workspaceId}
            chat={chat}
            hidePerson={hidePerson}
            unfolded={unfolded.has(chat.chatId)}
            onFold={(open) => fold(chat.chatId, open)}
            loadMore={tree.loadMore}
          />
        )}
      />
      {sections.map(([heading, hits]) =>
        hits.length ? (
          <section key={heading} className="mb-3">
            <h3 className={HEADING}>{heading}</h3>
            {hits.map(({ chat }) => (
              <BotChatTreeGroup
                key={chat.chatId}
                bot={bot}
                workspaceId={workspaceId}
                chat={chat}
                hidePerson={hidePerson}
                unfolded={searching ? null : unfolded.has(chat.chatId)}
                onFold={(open) => fold(chat.chatId, open)}
                loadMore={tree.loadMore}
              />
            ))}
          </section>
        ) : null
      )}
      {workerHits.length > 0 ? (
        <>
          <div className={HEADING}>{t('bots.chats.workers', 'Workers')}</div>
          {workerHits.map(({ chat, worker }) => (
            <BotChatTreeWorkerRow
              key={`${chat.chatId}:${worker.key}`}
              bot={bot}
              worker={worker}
              chat={chat.title || t('bots.chats.untitled', 'New chat')}
              showChat
            />
          ))}
        </>
      ) : null}
      {noMatch ? (
        <p className={NOTE}>{t('bots.chats.noMatch', 'No chats or workers match.')}</p>
      ) : null}
      {searchFailed ? (
        <p className={NOTE}>
          {t('bots.chats.searchFailed', "Couldn't search this bot's chats.")}{' '}
          <Button variant="link" size="inlineText" onClick={search?.retry}>
            {t('bots.chats.searchRetry', 'Try again')}
          </Button>
        </p>
      ) : null}
      {moreMatches > 0 ? <p className={NOTE}>{botChatMoreMatchesNote(t, moreMatches)}</p> : null}
      <BotChatPaging
        more={
          older > 0
            ? [
                {
                  label: botChatTreeStepIsPartial(older)
                    ? t('bots.chats.olderStep', 'Show 8 more · {{count}} older', {
                        count: older
                      })
                    : t('bots.chats.older', 'Show {{count}} older', { count: older }),
                  onClick: () => setSteps(steps + 1)
                }
              ]
            : []
        }
        onFewer={steps > 0 ? () => setSteps(0) : null}
        className="px-2 py-1 text-xs"
      />
    </fieldset>
  )
}

function withListArchiveMarks(
  hits: BotChatListView['found'],
  chats: readonly BotChatTreeChat[]
): BotChatListView['found'] {
  const archivedAt = new Map(
    chats.flatMap((chat) => (chat.archivedAt === undefined ? [] : [[chat.chatId, chat.archivedAt]]))
  )
  return hits.map((hit) => {
    const at = archivedAt.get(hit.chat.chatId)
    return at === undefined || hit.chat.archivedAt === at
      ? hit
      : { ...hit, chat: { ...hit.chat, archivedAt: at } }
  })
}

export type HistoryChatsOptions = {
  pinnedChatIds?: ReadonlySet<string>
  inactive?: BotChatInactiveOptions
}

/** History's chats: replaced Home Chats and archived side chats under Archived, ended chats under
 *  Ended, and unpinned chats inactive for >= 3 days alongside them under All history; newest first. */
export function historyChats(
  chats: BotChatTreeChat[],
  filter: 'all' | 'archive' | 'ended',
  options?: HistoryChatsOptions
) {
  const pins = options?.pinnedChatIds
  const inactive = options?.inactive
  return chats
    .filter((chat) => {
      if (chat.formerHomeAt !== undefined || chat.archivedAt !== undefined) {
        return filter !== 'ended'
      }
      if (chat.closed) {
        return filter !== 'archive'
      }
      if (filter !== 'all' || !inactive) {
        return false
      }
      const pinned = pins !== undefined && isPinnedKey(pins, chat.chatId, [chat.liveSessionId])
      return isBotChatInactiveForHistory(chat, pinned, inactive)
    })
    .sort((a, b) => historyTime(b) - historyTime(a))
}

function historyTime(chat: BotChatTreeChat): number {
  return chat.formerHomeAt ?? chat.archivedAt ?? chat.closedAt ?? chat.lastActiveAt
}

/** History's archived groups, newest first, each with the chats of it this tab lists (archived or
 *  inactive, never ended). A group a chat brought back to the sidebar is not archived any more. */
export function historyArchivedGroups(
  chats: readonly BotChatTreeChat[],
  topics: ChatTopics,
  records: readonly BotChatTreeChat[],
  pinnedChatIds: ReadonlySet<string> | undefined,
  inactive: BotChatInactiveOptions | undefined
): BotHistoryArchivedGroup[] {
  if (!topics.groups.some((group) => group.archivedAt !== undefined)) {
    return []
  }
  const listed = botSidebarListedChats(chats, pinnedChatIds, false, 'desktop', inactive).flatMap(
    (chat) => (isOrdinaryBotChat(chat) ? [chat.chatId] : [])
  )
  const { archived } = botChatGroupArchiveView(topics, listed)
  const byGroup = new Map<string, { chat: BotChatTreeChat }[]>()
  for (const chat of records) {
    const groupId = topics.assignments[chat.chatId]?.groupId
    if (groupId && archived.has(groupId) && isOrdinaryBotChat(chat) && !chat.closed) {
      byGroup.set(groupId, [...(byGroup.get(groupId) ?? []), { chat }])
    }
  }
  return topics.groups
    .filter((group) => archived.has(group.id))
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
    .map((group) => ({ group, hits: byGroup.get(group.id) ?? [] }))
}
