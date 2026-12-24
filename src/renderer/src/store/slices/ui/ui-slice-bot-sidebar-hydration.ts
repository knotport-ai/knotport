import type { PersistedUIState } from '../../../../../shared/knotport-profiles/persisted-ui-state-types'
import { normalizeBotSidebarView } from '../../../../../shared/bots/bot-sidebar-view'
import { normalizeBotChatFolds } from '../../../../../shared/bots/bot-chat-tree'
import type { BotItemActivityMark } from '../../../../../shared/bots/bot-item-activity-marks'
import { hydrateBotItemActivityMarks } from './bot-item-activity-marks-write'
import type { UISlice } from './ui-slice-contract'
import { hydrateAgentReadState } from './ui-slice-hydration-values'
import { withActivityMarkSeeds } from '../../../../../shared/agent-status/activity-marks/activity-mark-seeds'
import { hydrateSidebarPins, type SidebarPinsState } from './sidebar-pins'

// Why re-exported: hydration actions import both on one line, keeping that file within max-lines.
export { hydrateOneShotNoticesSeen, sanitizeTaskResumeState } from './ui-slice-hydration-values'

export function hydrateBotSidebarState(
  ui: PersistedUIState,
  localMarks: Record<string, BotItemActivityMark>,
  localPins?: SidebarPinsState
): Pick<
  UISlice,
  | 'hideBotCreatedWorkspaces'
  | 'botSidebarView'
  | 'botChatFolds'
  | 'botItemActivityMarks'
  | 'sidebarProjectsFirst'
  | 'pinnedBotIds'
  | 'pinnedBotChatIds'
  | 'pinnedContactIds'
  | 'pinnedGroupIds'
> {
  return {
    hideBotCreatedWorkspaces: ui.hideBotCreatedWorkspaces !== false,
    botSidebarView: normalizeBotSidebarView(ui.botSidebarView),
    botChatFolds: normalizeBotChatFolds(ui.botChatFolds),
    botItemActivityMarks: hydrateBotItemActivityMarks(ui.botItemActivityMarks, localMarks),
    sidebarProjectsFirst: ui.sidebarProjectsFirst === true,
    ...hydrateSidebarPins(ui, localPins)
  }
}

/** Agents' read state with the bots sidebar's, so hydration stays one spread. */
export function hydrateReadAndBotState(
  ui: PersistedUIState,
  localMarks: Record<string, BotItemActivityMark>,
  localSeeds: readonly string[],
  localPins?: SidebarPinsState
) {
  return {
    ...hydrateAgentReadState(ui),
    ...hydrateBotSidebarState(ui, localMarks, localPins),
    // Seeds only grow: a broadcast from before this window's last seed write must not take it back.
    activityMarkSeeds: withActivityMarkSeeds(localSeeds, ui.activityMarkSeeds)
  }
}
