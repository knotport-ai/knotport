import { openBotHome, openBotHomeTab } from '@/lib/bot-catalog'
import { endSharedBotPendingOpen, rememberSharedBotOpen } from '@/lib/shared-bot-pending-open'
import { endTeammateView } from '@/runtime/teammate-view/teammate-view-owner'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  homeOfPersonWorkspace,
  isPersonWorkspaceKey
} from '../../../../shared/workspace/identity/person-workspace-key'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { revealBotHome } from './BotHoverNeedsYou'
import { sharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'

/** Opens the bot's home as clicking its sidebar row does; false when its home can't open yet. */
// Each row open; a missing Home's open still out yields to any later one.
let rowOpenClick = 0

export function openBotFromSidebar(bot: Bot, onOpened: () => void): boolean {
  endSharedBotPendingOpen()
  rowOpenClick += 1
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const active = useAppStore.getState().activeWorktreeId
  // Clicking the agent's row while viewing a teammate's workspace leaves the view (settling unsaved edits first).
  if (active && isPersonWorkspaceKey(active) && homeOfPersonWorkspace(active) === home) {
    endTeammateView(home, 'agent-row', onOpened)
    return true
  }
  if (openBotHome(bot)) {
    onOpened()
    return true
  }
  // A shared agent its host hasn't listed has no home to open yet: it opens once listed.
  if (rememberSharedBotOpen(bot, (listed, current) => openBotHomeTab(listed, { current }))) {
    onOpened()
    return true
  }
  // A listed shared agent whose Home row this window lacks: read the host's list, then open, unless a
  // later click or the user going elsewhere replaced this one meanwhile.
  const start = useAppStore.getState()
  if (sharedBotHostOf(bot.hostId) && !start.getKnownWorktreeById(home, bot.hostId)) {
    const click = rowOpenClick
    const current = (): boolean => {
      const now = useAppStore.getState()
      return (
        click === rowOpenClick &&
        now.activeView === start.activeView &&
        (now.activeWorktreeId === start.activeWorktreeId || now.activeWorktreeId === home)
      )
    }
    void openBotHomeTab(bot, { current }).then((opened) => opened && onOpened())
    return true
  }
  return false
}

export function openBotHomePanelFromSidebar(bot: Bot, onOpened: () => void): void {
  if (openBotFromSidebar(bot, onOpened)) {
    revealBotHome()
  }
}
