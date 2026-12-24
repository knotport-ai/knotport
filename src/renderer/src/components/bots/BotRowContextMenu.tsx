import React from 'react'
import { ShareInNetworkMenuItem } from '@/components/artifacts/scoped-shares/share-in-network-menu'
import {
  Bell,
  BellMinus,
  BellOff,
  BellRing,
  Copy,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Settings,
  Trash2,
  UserPlus
} from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { readBotHostState } from '@/lib/bot-catalog-snapshot'
import { MuteMenuItem } from '@/components/sidebar/MuteMenuItem'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { botErrorMessage } from './bot-presentation'
import { openBotSettings } from './bot-settings-open'
import type { BotMute } from './use-bot-mute'
import { useDeleteBot } from './use-delete-bot'
import { StarMenuItem } from '@/components/sidebar/pages/StarMenuItem'
import type { SidebarStarKey } from '../../../../shared/sidebar-list/sidebar-pages'

export type BotSidebarRowPinAction = {
  pinned: boolean
  onToggle: () => void
}

export function BotSidebarRowMenuContent({
  workspaceId,
  hostId,
  isUnread,
  actionsDisabled = false,
  onRename,
  star,
  pin,
  mute,
  menuLead,
  menuItems,
  menuFooter
}: {
  workspaceId: string
  hostId: ExecutionHostId
  isUnread: boolean
  actionsDisabled?: boolean
  onRename: () => void
  star: SidebarStarKey
  pin?: BotSidebarRowPinAction
  /** A bot's mute, on every device. A room without one mutes only this computer's notifications. */
  mute?: BotMute
  menuLead?: React.ReactNode
  menuItems: React.ReactNode
  menuFooter: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const setWorkspaceUnreadByUser = useAppStore((s) => s.setWorkspaceUnreadByUser)
  // A teammate's bot has its other actions off, but its mute is the viewer's own.
  const muteDisabled = readBotHostState(hostId) !== 'live'
  const toggleUnread = (): void => setWorkspaceUnreadByUser(workspaceId, !isUnread, hostId)
  return (
    <ContextMenuContent density="sidebar" className="min-w-[164px] max-w-[220px]">
      {menuLead}
      <ContextMenuItem disabled={actionsDisabled} onSelect={onRename}>
        <Pencil className="size-3.5" />
        {t('bots.row.rename', 'Rename')}
      </ContextMenuItem>
      <StarMenuItem star={star} />
      {pin ? (
        <ContextMenuItem onSelect={pin.onToggle}>
          {pin.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {pin.pinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')}
        </ContextMenuItem>
      ) : null}
      {menuItems}
      <ContextMenuItem disabled={actionsDisabled} onSelect={toggleUnread}>
        {isUnread ? <BellOff className="size-3.5" /> : <Bell className="size-3.5" />}
        {isUnread ? t('bots.row.markRead', 'Mark Read') : t('bots.row.markUnread', 'Mark Unread')}
      </ContextMenuItem>
      {mute ? (
        <MuteMenuItem muted={mute.muted} disabled={muteDisabled} onToggle={mute.toggle} />
      ) : (
        <BotNotificationMuteMenuItem workspaceId={workspaceId} />
      )}
      {menuFooter}
    </ContextMenuContent>
  )
}

export function BotRowMenuItems({
  bot,
  home,
  offline,
  onShare
}: {
  bot: Bot
  home: FolderWorkspace
  offline: boolean
  onShare?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const run = (work: Promise<unknown>): void => {
    work.catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
  return (
    <>
      <ContextMenuItem onSelect={() => openBotSettings(bot.id)}>
        <Settings className="size-3.5" />
        {t('bots.row.settings', 'Bot settings…')}
      </ContextMenuItem>
      {onShare ? (
        <ContextMenuItem disabled={offline} onSelect={onShare}>
          <UserPlus className="size-3.5" />
          {t('bots.row.share', 'Share…')}
        </ContextMenuItem>
      ) : null}
      {offline ? null : (
        <ShareInNetworkMenuItem contextMenu target={{ kind: 'bot', id: bot.id, label: bot.name }} />
      )}
      <ContextMenuItem
        disabled={offline}
        onSelect={() => run(updateBot(bot, { paused: !bot.paused }))}
      >
        {bot.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => window.api.ui.writeClipboardText(home.folderPath)}>
        <Copy className="size-3.5" />
        {t('bots.row.copyPath', 'Copy Path')}
      </ContextMenuItem>
    </>
  )
}

export function BotRowMenuFooter({
  bot,
  offline
}: {
  bot: Bot
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const handleDelete = useDeleteBot(bot)
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        disabled={offline}
        onSelect={() => void handleDelete()}
      >
        <Trash2 className="size-3.5" />
        {t('bots.row.delete', 'Delete bot')}
      </ContextMenuItem>
    </>
  )
}

/** Mounted only while the context menu is open, so closed rows never subscribe to the mute map. */
function BotNotificationMuteMenuItem({ workspaceId }: { workspaceId: string }): React.JSX.Element {
  const t = useTranslate()
  const notificationsMuted = useAppStore(
    (s) => s.notificationsMutedByWorktree?.[workspaceId] === true
  )
  const toggleWorktreeNotificationsMuted = useAppStore((s) => s.toggleWorktreeNotificationsMuted)
  return (
    <ContextMenuItem onSelect={() => toggleWorktreeNotificationsMuted(workspaceId)}>
      {notificationsMuted ? <BellRing className="size-3.5" /> : <BellMinus className="size-3.5" />}
      {notificationsMuted
        ? t(
            'auto.components.sidebar.WorktreeContextMenu.unmuteNotifications',
            'Unmute Notifications'
          )
        : t('auto.components.sidebar.WorktreeContextMenu.muteNotifications', 'Mute Notifications')}
    </ContextMenuItem>
  )
}
