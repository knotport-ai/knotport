import { useEffect } from 'react'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { defaultLandingBot } from '@/components/start-page/start-page-conversations'
import { hasReceivedExplicitBotLink } from '@/hooks/ipc-events/bot-deep-link-ipc-bridge'
import { openBotHomeTab, readHostBots, subscribeToBotCatalog } from '@/lib/bot-catalog'
import { readLocalDefaultsPending } from '@/lib/bot-catalog-snapshot'
import { onWorkspaceActivation } from '@/lib/workspace/activation/workspace-activation-signal'
import { useAppStore } from '@/store'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Bot } from '../../../../shared/bot-types'
import { isDefaultSuperagent } from '../../../../shared/bots/default-bots'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  BOTS_GROUP_KEY,
  getLineageGroupKey
} from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isLocalDesktopHost } from '../platform/web-client-location'

function expandDefaultBot(bot: Bot): void {
  const state = useAppStore.getState()
  const workspace = folderWorkspaceKey(bot.folderWorkspaceId)
  if (state.activeWorktreeId !== workspace || state.activeWorkspaceExecutionHostId !== bot.hostId) {
    return
  }
  const collapsed = new Set(state.collapsedGroups)
  const sectionWasFolded = collapsed.delete(BOTS_GROUP_KEY)
  const botWasFolded = collapsed.delete(getLineageGroupKey(workspace))
  if (sectionWasFolded || botWasFolded) {
    state.setCollapsedGroups(collapsed)
  }
}

/** The owner desktop's startup default. A visit after restoration has priority over the default. */
export function DefaultBotStartup(): null {
  useEffect(() => {
    if (!isLocalDesktopHost()) {
      return
    }
    let baseline: ReturnType<typeof useAppStore.getState> | undefined
    let finished = false
    let opening = false
    let retryTimer: number | undefined
    let tries = 0
    const unsubscribes: (() => void)[] = []
    const finish = (): void => {
      finished = true
      window.clearTimeout(retryTimer)
      for (const unsubscribe of unsubscribes.splice(0)) {
        unsubscribe()
      }
    }

    const current = (): boolean => {
      if (!baseline || finished || hasReceivedExplicitBotLink()) {
        return false
      }
      const state = useAppStore.getState()
      const activeTab = selectFrontTab(state)
      const restoredTab = selectFrontTab(baseline)
      return (
        state.activeView === baseline.activeView &&
        state.activeWorktreeId === baseline.activeWorktreeId &&
        state.activeWorkspaceExecutionHostId === baseline.activeWorkspaceExecutionHostId &&
        state.activeModal === baseline.activeModal &&
        state.activePendingCreationId === baseline.activePendingCreationId &&
        (activeTab?.lastFocusedAt === undefined ||
          activeTab.lastFocusedAt === restoredTab?.lastFocusedAt)
      )
    }

    const tryOpen = (): void => {
      const state = useAppStore.getState()
      if (
        finished ||
        opening ||
        !state.workspaceSessionReady ||
        !state.terminalStartupRestorationReady
      ) {
        return
      }
      baseline ??= state
      if (!current() || state.activeModal !== 'none' || state.activePendingCreationId) {
        finish()
        return
      }
      if (readLocalDefaultsPending()) {
        return
      }
      const bots = readHostBots(LOCAL_EXECUTION_HOST_ID)
      const primary = bots.find(isDefaultSuperagent)
      const bot =
        primary ??
        (state.activeWorktreeId || state.activeView !== 'terminal'
          ? null
          : defaultLandingBot(
              getHostKeyedBotSidebarEntries(bots, [], selectFolderWorkspaces(state) ?? []),
              state.pinnedBotIds
            ))
      if (!bot) {
        return
      }
      opening = true
      tries++
      void openBotHomeTab(bot, { startup: true, current })
        .then((opened) => {
          if (opened) {
            finish()
            if (primary && !hasReceivedExplicitBotLink()) {
              expandDefaultBot(primary)
            }
          }
          return opened
        })
        .catch(() => false)
        .then((opened) => {
          if (opened) {
            return
          }
          if (current() && tries < 5) {
            retryTimer = window.setTimeout(() => {
              opening = false
              tryOpen()
            }, 300)
          } else {
            finish()
          }
        })
    }

    unsubscribes.push(
      onWorkspaceActivation((source) => {
        if (baseline && source !== 'startup') {
          finish()
        }
      }),
      useAppStore.subscribe((state, previous) => {
        if (baseline && !opening && !current()) {
          finish()
          return
        }
        if (
          state.terminalStartupRestorationReady !== previous.terminalStartupRestorationReady ||
          state.workspaceSessionReady !== previous.workspaceSessionReady ||
          selectFolderWorkspaces(state) !== selectFolderWorkspaces(previous)
        ) {
          tryOpen()
        }
      })
    )
    unsubscribes.push(subscribeToBotCatalog(tryOpen))
    if (finished) {
      // The first subscription can publish the catalog synchronously.
      finish()
    } else {
      tryOpen()
    }
    return finish
  }, [])
  return null
}
