import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { RAIL_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { Activity, Terminal } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ResourcePtyPanel, type ResourcePtyEndAllConfirmation } from './pty/ResourcePtyPanel'
import React, { useCallback, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Popover, PopoverAnchor, PopoverContent, PopoverLayer } from '@/components/ui/popover'
import { DaemonActionDialog } from '../../shared/useDaemonActions'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import { useResourceUsageStatusController } from './use-resource-usage-status-controller'
import { useStatusResourceDestination } from '../composition/status-resource-destination'
import { formatTerminalSessionCount } from './popover/resource-manager-terminal-copy'
import {
  renderDaemonUnreachableBanner,
  renderResourceUsagePopoverHeaderActions,
  renderResourceUsageSummary
} from './popover/resource-usage-popover-summary'
import {
  renderResourceUsagePopoverBody,
  renderResourceUsagePopoverFooter
} from './popover/resource-usage-popover-body'
import { renderResourceUsageKillDialog } from './popover/resource-usage-kill-dialog'
import { WorkspaceSpaceCompactPanel } from '../workspace-storage/WorkspaceSpaceCompactPanel'

export function ResourceUsageStatusSegment(): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const controller = useResourceUsageStatusController()
  const popoverRef = useRef<HTMLDivElement>(null)
  const [endAllConfirmation, setEndAllConfirmation] =
    useState<ResourcePtyEndAllConfirmation | null>(null)
  const {
    open,
    setOpen,
    sortOption,
    setSortOption,
    collapsedRepos,
    collapsedWorktrees,
    appCollapsed,
    setAppCollapsed,
    activeWorktreeId,
    killConfirm,
    setKillConfirm,
    killing,
    setPopoverBodyNode,
    daemonActions,
    resourceSnapshot,
    memoryUnavailable,
    runtimeHostResources,
    runtimeHostNotices,
    recordFeatureInteraction,
    unifiedRepos,
    teammateRows,
    orphanCount,
    triggerSessionCount,
    memoryMetricCopy,
    ownerSplit,
    commitToneClass,
    commitBadgeLabel,
    daemonUnreachable,
    sessionsOnlyError,
    resourceManagerTooltipLines,
    toggleRepo,
    toggleWorktree,
    navigateToWorktree,
    navigateToTab,
    openChat,
    takeChatOpenedClose,
    sharedAgentUsage,
    deleteWorktree,
    handleOpenWorkspaceCleanup,
    handleKillSession,
    handleKillOrphans,
    runKillConfirmed,
    openSpaceResults
  } = controller

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        takeChatOpenedClose()
        recordFeatureInteraction('resource-manager')
      }
      setOpen(nextOpen)
    },
    [recordFeatureInteraction, setOpen, takeChatOpenedClose]
  )
  const warning = daemonUnreachable
    ? t('auto.components.status.bar.ResourceUsageStatusSegment.ca95d077db', 'Daemon unreachable')
    : sessionsOnlyError
      ? t(
          'auto.components.status.bar.ResourceUsageStatusSegment.e7cf14ec78',
          'Terminal sessions unavailable. The list may be stale.'
        )
      : undefined
  const title = t('statusBar.resources.resourceManager', 'Resource Manager')
  const note = [
    resourceManagerTooltipLines.find((line) => line.id === 'space-scan')?.text,
    commitToneClass && t('statusBar.resources.highTrackedCommit', 'High tracked memory commit')
  ]
    .filter(Boolean)
    .join(' · ')
  const destination = useStatusResourceDestination(
    'resources',
    {
      title,
      count: formatTerminalSessionCount(triggerSessionCount, t),
      brief:
        triggerSessionCount === null
          ? undefined
          : t('controlCenter.terminals', '{{count}} terminals', {
              count: triggerSessionCount,
              defaultValue_one: '{{count}} terminal'
            }),
      note,
      warning
    },
    () => handleOpenChange(true)
  )

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={destination.anchorRef} />

      <PopoverContent
        ref={popoverRef}
        aria-label={title}
        {...RAIL_POPOVER_PLACEMENT}
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        // Why max-h: the popover fits its content and keeps the footer under it; only past the cap does the list scroll.
        tone="status"
        className="flex max-h-[min(40rem,var(--radix-popover-content-available-height))] w-[328px] max-w-[calc(100vw-2rem)] flex-col"
        onOpenAutoFocus={destination.onOpenAutoFocus}
        onEscapeKeyDown={destination.onEscapeKeyDown}
        onCloseAutoFocus={(event) => {
          if (takeChatOpenedClose()) {
            event.preventDefault()
          } else {
            destination.onCloseAutoFocus(event)
          }
        }}
        // Why: activating a tab focuses xterm's DOM node; Radix would read that as focus-outside and close. Outside-click and Escape still close.
        onFocusOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (killConfirm || endAllConfirmation) {
            event.preventDefault()
          } else {
            destination.onInteractOutside()
          }
        }}
      >
        <Tabs
          value={controller.selectedTab}
          onValueChange={controller.setSelectedTab}
          className="min-h-0 flex-1"
        >
          {/* Why: one child, so the header row sits flush on the content; the tabs are the header, with no separate title bar. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex h-9 shrink-0 items-stretch gap-4 px-2">
              <TabsList variant="line" size="header">
                <TabsTrigger value="resources">
                  <Activity aria-hidden="true" className="size-3" />
                  {t('resourceManager.resources', 'Resources')}
                </TabsTrigger>
                <TabsTrigger value="ptys">
                  <Terminal aria-hidden="true" className="size-3" />
                  {t('resourceManager.ptys', 'PTYs')}
                  {controller.localPtyInventory.observedAt !== null && (
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {controller.localPtyInventory.sessionInventory.count}
                    </span>
                  )}
                </TabsTrigger>
              </TabsList>
              <div className="min-w-0 flex-1" />
              <div className="flex items-center">
                {renderResourceUsagePopoverHeaderActions(
                  {
                    daemonActions,
                    stale:
                      controller.selectedTab === 'resources' &&
                      !daemonUnreachable &&
                      sessionsOnlyError,
                    staleSince:
                      controller.resourcesObservedAt === null
                        ? null
                        : new Date(controller.resourcesObservedAt).toLocaleTimeString(intlLocale),
                    onRefresh:
                      controller.selectedTab === 'ptys'
                        ? () => void controller.localPtyInventory.refreshSessions()
                        : controller.refreshResources
                  },
                  t
                )}
              </div>
            </div>
            <TabsContent
              value="resources"
              className="flex min-h-0 flex-col data-[state=inactive]:hidden"
            >
              {controller.actionError && (
                <p role="alert" className="px-3 py-2 text-xs text-destructive">
                  {controller.actionError}
                </p>
              )}
              {daemonUnreachable && renderDaemonUnreachableBanner({ daemonActions }, t)}
              {ownerSplit && (
                <div className="max-h-48 shrink-0 overflow-y-auto scrollbar-sleek">
                  {renderResourceUsageSummary(
                    {
                      ownerSplit,
                      hostTotalMemory: resourceSnapshot?.host.totalMemory,
                      commitBadgeLabel,
                      commitToneClass
                    },
                    t
                  )}
                </div>
              )}
              {renderResourceUsagePopoverBody(
                {
                  setPopoverBodyNode,
                  unifiedRepos,
                  teammateRows,
                  resourceSnapshot,
                  memoryUnavailable,
                  sortOption,
                  setSortOption,
                  memoryMetricCopy,
                  collapsedRepos,
                  toggleRepo,
                  collapsedWorktrees,
                  activeWorktreeId,
                  toggleWorktree,
                  navigateToWorktree,
                  navigateToTab,
                  openChat,
                  sharedAgentUsage,
                  deleteWorktree,
                  handleKillSession,
                  appCollapsed,
                  setAppCollapsed,
                  daemonUnreachable,
                  runtimeHostNotices,
                  runtimeHostResources
                },
                t
              )}
              <div className="mt-2 shrink-0">
                {renderResourceUsagePopoverFooter(
                  {
                    handleOpenWorkspaceCleanup,
                    orphanCount,
                    handleKillOrphans
                  },
                  t
                )}
                <WorkspaceSpaceCompactPanel onOpenFullPage={openSpaceResults} />
              </div>
            </TabsContent>
            <TabsContent
              value="ptys"
              className="flex min-h-0 flex-col data-[state=inactive]:hidden"
            >
              <ResourcePtyPanel
                active={controller.ptyViewActive}
                inventory={controller.localPtyInventory}
                actions={controller.ptyActions}
                bindings={controller.ptySessionBindings}
                worktrees={controller.allWorktrees}
                repos={controller.repos}
                projectGroups={controller.projectGroups}
                runtimePaneTitlesByTabId={controller.runtimePaneTitlesByTabId}
                liveTabs={controller.resourceSessionBindings.tabsByWorktree}
                activityStamps={controller.ptyActivityStamps}
                onNavigate={navigateToTab}
                onConfirmEndAll={setEndAllConfirmation}
              />
            </TabsContent>
          </div>
        </Tabs>
      </PopoverContent>
      {/* Why: hoisted to a sibling of PopoverContent — nested, the Dialog unmounts with the popover mid-interaction and the kill-confirm flow disappears. PopoverLayer still stacks them above the popover, which stays open beneath. */}
      <PopoverLayer>
        {renderResourceUsageKillDialog(
          {
            killConfirm,
            setKillConfirm,
            killing,
            runKillConfirmed
          },
          t
        )}
        <Dialog
          open={endAllConfirmation !== null}
          onOpenChange={(next) => {
            if (!next) {
              setEndAllConfirmation(null)
            }
          }}
        >
          <DialogContent
            size="confirm"
            initialFocus="cancel"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              popoverRef.current
                ?.querySelector<HTMLElement>('[data-resource-pty-body]')
                ?.focus({ preventScroll: true })
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t('resourceManager.pty.endAllConfirmTitle', 'End all terminals?')}
              </DialogTitle>
              <DialogDescription>
                {!!endAllConfirmation?.runningCount && (
                  <>
                    {t(
                      'resourceManager.pty.endAllRunningCount',
                      '{{count}} sessions are running agents or other programs.',
                      {
                        count: endAllConfirmation.runningCount,
                        defaultValue_one:
                          '{{count}} session is running an agent or another program.'
                      }
                    )}{' '}
                  </>
                )}
                {!!endAllConfirmation?.unverifiableCount && (
                  <>
                    {t(
                      'resourceManager.pty.endAllUnverifiableCount',
                      "Couldn't check for running work in {{count}} terminals.",
                      {
                        count: endAllConfirmation.unverifiableCount,
                        defaultValue_one: "Couldn't check for running work in {{count}} terminal."
                      }
                    )}{' '}
                  </>
                )}
                {t(
                  'resourceManager.pty.endAllConfirmWarning',
                  'Ending these terminals stops their processes and can lose unsaved work.'
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogCancel />
              <Button
                variant="destructive"
                size="sm"
                disabled={
                  controller.localPtyInventory.sessionsError ||
                  controller.localPtyInventory.rereading
                }
                onClick={() => {
                  if (endAllConfirmation) {
                    setEndAllConfirmation(null)
                    endAllConfirmation.confirm()
                  }
                }}
              >
                {t('resourceManager.pty.endAll', 'End all')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <DaemonActionDialog api={daemonActions} />
      </PopoverLayer>
    </Popover>
  )
}
