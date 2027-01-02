import React, { useMemo, useRef, useState } from 'react'
import { Link2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SignedOutAccountGuide } from '@/components/knotport-profiles/signed-out/SignedOutAccountGuide'
import { useSignedOutAccountReason } from '@/components/knotport-profiles/signed-out/signed-out-account-state'
import { SidebarPageHeader } from '@/components/sidebar/pages/SidebarPageHeader'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { keepClickedRowWhole } from './reveal-bot-sidebar-row'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { findBotGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { GROUPS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { BotGroupSidebarEntry } from './BotGroupSidebarEntry'
import { BotSidebarDragFrame } from './BotSidebarEntry'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'
import { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import { useBotsSidebarReveal } from './bots-sidebar-reveal'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { openJoinInvite } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'
import { LazyBotGroupMembersDialog } from './lazy-bot-dialogs'
import { UnifiedGroupRow } from './UnifiedGroupRow'
import { useBotGroupDelete } from './use-bot-group-delete'
import { useBotHomeWorkers, useBotSidebarArrangement } from './use-bot-sidebar-arrangement'
import { useBotSidebarDrag } from './use-bot-sidebar-drag'
import { useUnifiedGroups } from './use-unified-groups'
import { sortPinnedFirst } from '@/components/sidebar/sidebar-pin-sorting'

const NO_BOTS: readonly Bot[] = []
// Groups never sleep: only bots do.
const NO_ASLEEP: ReadonlySet<string> = new Set()
const noop = (): void => {}

/** The sidebar's Groups page; its + button is where every new group starts (0+ other people, 0+ bots). */
export function SidebarGroupsSection({
  onOpenGroup
}: {
  onOpenGroup: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const groups = useBotGroups()
  const { accountId, groups: unifiedGroups } = useUnifiedGroups()
  const signedOut = useSignedOutAccountReason() !== null
  const pinnedGroupIds = useAppStore((s) => s.pinnedGroupIds)
  const orderedUnifiedGroups = useMemo(
    () => sortPinnedFirst(unifiedGroups, (group) => group.id, pinnedGroupIds),
    [unifiedGroups, pinnedGroupIds]
  )
  const folderWorkspaces = useBotHomeWorkspaces(bots, groups)
  const migratedFolders = useMemo(
    () => new Set(unifiedGroups.flatMap((g) => (g.folderWorkspaceId ? [g.folderWorkspaceId] : []))),
    [unifiedGroups]
  )
  const unmigratedGroups = useMemo(
    () => groups.filter((g) => !migratedFolders.has(g.folderWorkspaceId)),
    [groups, migratedFolders]
  )
  const savedEntries = useMemo(
    () =>
      getHostKeyedBotSidebarEntries(NO_BOTS, unmigratedGroups, folderWorkspaces).flatMap((entry) =>
        entry.kind === 'group' ? [entry] : []
      ),
    [unmigratedGroups, folderWorkspaces]
  )
  const homes = useMemo(
    () => savedEntries.map((entry) => ({ home: entry.home, bot: null })),
    [savedEntries]
  )
  const entries = useBotSidebarArrangement(savedEntries, useBotHomeWorkers(homes), NO_ASLEEP)
  const draggable = useAppStore((s) => s.botSidebarView.sortBy === 'manual')
  const activeRoomId = useAppStore((s) =>
    s.activeView === 'contact-chat' || s.activeView === 'group-chat'
      ? null
      : selectActiveBotGroupRoomId(s)
  )
  const activeUnifiedGroupId = useAppStore((s) =>
    s.activeView === 'group-chat' && s.activeGroupChat?.accountId === accountId
      ? s.activeGroupChat.conversationId
      : null
  )
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id : null
  const deleteGroup = useBotGroupDelete()
  const [editingGroup, setEditingGroup] = useState<BotGroup | GroupConversationView | 'new' | null>(
    null
  )
  const listRef = useRef<HTMLDivElement>(null)
  const drag = useBotSidebarDrag(entries, listRef)
  const reveal = useBotsSidebarReveal(listRef, entries.length > 0, savedEntries, noop, 'group')
  const total = unifiedGroups.length + entries.length

  let unifiedEditGroup: GroupConversationView | undefined
  let legacyEditGroup: BotGroup | undefined
  if (editingGroup !== null && editingGroup !== 'new') {
    if ('kind' in editingGroup) {
      unifiedEditGroup = editingGroup
    } else {
      legacyEditGroup = editingGroup
    }
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">
        <SidebarPageHeader
          summary={
            total === 0
              ? null
              : total === 1
                ? t('sidebar.pages.oneGroup', '1 group')
                : t('sidebar.pages.groups', '{{count}} groups', { count: total })
          }
        >
          {invitesOffered() ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('invites.join.title', 'Join with an invite')}
                  onClick={() => openJoinInvite()}
                >
                  <Link2 className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t('invites.join.title', 'Join with an invite')}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="page-action"
            onClick={() => setEditingGroup('new')}
          >
            <Plus aria-hidden />
            <span>{t('bots.groups.newGroup', 'New group')}</span>
          </Button>
        </SidebarPageHeader>
        <div
          ref={listRef}
          data-bot-sidebar-list={GROUPS_GROUP_KEY}
          onClick={keepClickedRowWhole}
          className="bot-sidebar-scrollbar relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain pb-2 pl-1 [overflow-anchor:none]"
        >
          {total === 0 ? (
            <div className="px-2.5 py-1.5">
              <p className="text-xs text-muted-foreground">
                {t('sidebar.groups.emptyHint', 'Create a group with people or bots')}
              </p>
              {invitesOffered() ? (
                <Button
                  type="button"
                  variant="link-muted"
                  size="inlineText"
                  className="mt-1"
                  onClick={() => openJoinInvite()}
                >
                  {t('invites.join.haveOne', 'Have an invite link or code?')}
                </Button>
              ) : null}
              {signedOut ? (
                <SignedOutAccountGuide
                  variant="secondary-pill"
                  className="mt-2"
                  message={t(
                    'sidebar.groups.signInHint',
                    'Groups with people need an account. Bot-only groups work now.'
                  )}
                />
              ) : null}
            </div>
          ) : (
            <>
              {orderedUnifiedGroups.map((unified) => (
                <UnifiedGroupRow
                  key={unified.id}
                  group={unified}
                  accountId={accountId}
                  localBots={bots}
                  isActive={activeUnifiedGroupId === unified.id}
                  onSelect={() => {
                    if (accountId) {
                      useAppStore
                        .getState()
                        .openGroupChat({ accountId, conversationId: unified.id })
                    }
                    onOpenGroup()
                  }}
                  onManageMembers={() => setEditingGroup(unified)}
                  onThreadActivated={onOpenGroup}
                />
              ))}
              {entries.length > 0 ? (
                <BotsRevealProvider value={reveal}>
                  <BotSidebarVirtualRows
                    entries={entries}
                    draggingId={drag.draggingId}
                    revealId={reveal.request?.target.entryKey}
                    renderEntry={(entry, index) => (
                      <BotSidebarDragFrame
                        id={entry.id}
                        drag={draggable ? drag.rowDrag(entry.id, index) : undefined}
                      >
                        <BotGroupSidebarEntry
                          group={entry.group}
                          home={entry.home}
                          members={botGroupMemberBots(entry.group, bots)}
                          isActive={activeGroupId === entry.group.id}
                          activeRoomId={activeRoomId}
                          onOpen={onOpenGroup}
                          onManageMembers={() => setEditingGroup(entry.group)}
                          onDelete={() => void deleteGroup(entry.group)}
                          dragHandle={draggable}
                        />
                      </BotSidebarDragFrame>
                    )}
                  />
                  {drag.indicator}
                </BotsRevealProvider>
              ) : null}
            </>
          )}
        </div>
      </div>
      {editingGroup ? (
        <LazyBotGroupMembersDialog
          group={legacyEditGroup}
          unifiedGroup={unifiedEditGroup}
          onClose={() => setEditingGroup(null)}
        />
      ) : null}
    </>
  )
}
