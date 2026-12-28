import React, { useMemo } from 'react'
import { ChevronDown, GitBranch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { capBotWorkspaceLines } from '../../../../shared/bots/bot-sidebar-workspaces'
import { botChatViewer } from './bot-chat-viewer'
import { openBotChats } from './open-bot-chats'
import { BotSidebarChats } from './BotSidebarChats'
import type { BotChatTree } from './use-bot-chat-tree'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { useBotSidebarPaging } from './bot-sidebar-paging'
import { useBotSidebarExtraWorkspaces } from './use-bot-sidebar-extra-workspaces'
import { useBotsRevealRequest, useBotsRevealSettle } from './bots-sidebar-reveal-context'

/** An unfolded bot's chats with their workspaces; with no chats read, its workspaces flat.
 *  Nothing until the first read lands, so the workers never flash unfolded before their folded chats. */
export function BotSidebarList({
  bot,
  chatTree,
  workspaces,
  allWorkspaces,
  lineageChildrenByParentIdentity,
  activeLine,
  showUnassignedWorkspaces,
  onFoldBot,
  onOpen
}: {
  bot: Bot
  chatTree: BotChatTree
  workspaces: Worktree[]
  /** Every worker line, sleeping ones too, for what the fold of old chats must see. */
  allWorkspaces: readonly Worktree[]
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  activeLine: Worktree | undefined
  showUnassignedWorkspaces: boolean
  onFoldBot: () => void
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const extraWorkspaces = useBotSidebarExtraWorkspaces(bot, allWorkspaces, chatTree)
  const resolvedWorkspaces = useMemo(
    () => (extraWorkspaces.length === 0 ? workspaces : [...workspaces, ...extraWorkspaces]),
    [workspaces, extraWorkspaces]
  )
  const resolvedAllWorkspaces = useMemo(
    () => (extraWorkspaces.length === 0 ? allWorkspaces : [...allWorkspaces, ...extraWorkspaces]),
    [allWorkspaces, extraWorkspaces]
  )
  const viewer = useAppStore(botChatViewer)
  const entryKey = botSidebarEntryKey(bot)
  const reveal = useBotsRevealRequest(entryKey)
  const showUnassigned = showUnassignedWorkspaces || Boolean(reveal?.target.worker)
  const {
    showAllWorkspaces,
    toggleWorkspaces,
    chatSteps,
    setChatSteps,
    showOlderChats,
    toggleOlderChats
  } = useBotSidebarPaging(entryKey, viewer)
  // Once the host answers (or can't), the rows a reveal waits for are as listed as they will get.
  useBotsRevealSettle(entryKey, chatTree.state !== 'loading')
  if (chatTree.state === 'loading') {
    return (
      <div
        role="status"
        aria-label={t('bots.chats.loading', 'Loading chats…')}
        className="space-y-1.5 px-1 py-1"
      >
        <Skeleton shape="control" className="h-5 w-36" />
        <Skeleton shape="control" className="h-5 w-28" />
      </div>
    )
  }
  const recovery =
    chatTree.state === 'failed' || chatTree.refreshFailed || chatTree.tabsUnavailable ? (
      <div className="space-y-0.5">
        <EmptyState
          size="row"
          kind="failed"
          title={
            chatTree.tabsUnavailable
              ? t('bots.chats.tabsUnavailable', "Couldn't refresh tabs.")
              : t('emptyState.bots.chatsLoadFailed', 'Couldn’t load chats')
          }
          primaryAction={{ retry: true, onClick: chatTree.retry }}
        />
        <div className="px-3 pb-1">
          <Button variant="link" size="inlineText" onClick={() => openBotChats(bot)}>
            {t('bots.chats.all', 'All chats')}
          </Button>
        </div>
      </div>
    ) : null
  if (chatTree.chats.length > 0) {
    return (
      <>
        <BotSidebarChats
          key={viewer}
          bot={bot}
          tree={chatTree}
          workspaces={resolvedWorkspaces}
          allWorkspaces={resolvedAllWorkspaces}
          lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
          activeLine={activeLine}
          showUnassignedWorkspaces={showUnassigned}
          steps={chatSteps}
          onStep={setChatSteps}
          showOlder={showOlderChats}
          onToggleOlder={toggleOlderChats}
          onOpen={onOpen}
        />
        {recovery}
      </>
    )
  }
  if (workspaces.length === 0) {
    return (
      recovery ?? (
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.bots.noChatsYet', 'No chats yet')}
        />
      )
    )
  }
  if (!showUnassigned) {
    return recovery
  }
  const capped = capBotWorkspaceLines(workspaces, activeLine)
  const shown = showAllWorkspaces ? workspaces : capped.visible
  return (
    <>
      {recovery}
      {/* Names the lines as workspaces, so they don't read as the bot's chat threads; clicking folds them. */}
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-1 self-start rounded-sm pt-0.5 pb-px pl-1 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-expanded
        onClick={onFoldBot}
      >
        <GitBranch className="size-2.5 shrink-0" />
        <SidebarRowName>
          {t('bots.workspaces.heading', 'Workspaces · {{total}}', {
            total: workspaces.length
          })}
        </SidebarRowName>
        <ChevronDown className="size-2.5 shrink-0" />
      </button>
      <AttachedWorktreeCards
        roots={shown}
        lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
        compactLine
        lineOwnerHostId={bot.hostId}
        onOpen={onOpen}
      />
      {capped.hiddenCount > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="ml-1 self-start"
          onClick={toggleWorkspaces}
        >
          <span className="text-muted-foreground">
            {showAllWorkspaces
              ? t('bots.workspaces.showFewer', 'Show fewer')
              : t('bots.workspaces.showMore', 'Show {{count}} more', {
                  count: capped.hiddenCount
                })}
          </span>
        </Button>
      ) : null}
    </>
  )
}
