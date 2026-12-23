import React, { useMemo } from 'react'
import {
  MENU_ICON_STROKE_WIDTH,
  FileDiff,
  Files,
  SquareTerminal
} from '@/components/icons/motion-line-icons'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useFocusedChatWorkers } from '@/lib/focused-chat-workers'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import {
  openWorkspaceTerminalTab,
  openWorktreeCombinedDiff,
  resolveConversationCodeTargetsFromState,
  toggleWorkspaceFileExplorer,
  type WorkspaceCodeTarget
} from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { useAppStore } from '@/store'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'
import { recomputeOn } from '@/lib/recompute-on'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../../shared/bots/bot-group'

export function useConversationWorkspaceTargets(
  worktreeId: string,
  bot: Bot | null,
  botGroup: BotGroup | null
): readonly WorkspaceCodeTarget[] {
  const { workers } = useFocusedChatWorkers(true)
  const workerWorktreeIds = useMemo(
    () =>
      workers
        .map((worker) => worker.worktreeId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    [workers]
  )
  const targetSnapshots = useAppStore(
    useShallow((state) =>
      resolveConversationCodeTargetsFromState({
        state,
        worktreeId,
        bot,
        botGroup,
        extraWorkerWorktreeIds: workerWorktreeIds
      }).map(
        (target) =>
          `${target.worktreeId}\u0000${target.worktreePath}\u0000${target.label}\u0000${target.branchLabel ?? ''}\u0000${target.source}\u0000${target.changes.changedFileCount}\u0000${target.changes.additions}\u0000${target.changes.deletions}\u0000${Number(target.changes.hasDiff)}`
      )
    )
  )
  // `targetSnapshots` encodes all live target + diff-count changes with primitive equality.
  return useMemo(
    () =>
      recomputeOn([targetSnapshots], () =>
        resolveConversationCodeTargetsFromState({
          state: useAppStore.getState(),
          worktreeId,
          bot,
          botGroup,
          extraWorkerWorktreeIds: workerWorktreeIds
        })
      ),
    [bot, botGroup, targetSnapshots, workerWorktreeIds, worktreeId]
  )
}

function WorkspaceTargetMenu({
  button,
  label,
  children
}: {
  button: React.JSX.Element
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  return (
    <ContextMenu onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <ContextMenuTrigger asChild data-conversation-target-menu="">
            {button}
          </ContextMenuTrigger>
        </TooltipTrigger>
        {!open && (
          <TooltipContent side="bottom" sideOffset={4}>
            {label}
          </TooltipContent>
        )}
      </Tooltip>
      <ContextMenuContent className="w-56">{children}</ContextMenuContent>
    </ContextMenu>
  )
}

export function ConversationWorkspaceActions({
  worktreeId,
  groupId,
  bot,
  botGroup
}: {
  worktreeId: string
  groupId?: string
  bot: Bot | null
  botGroup: BotGroup | null
}): React.JSX.Element {
  const t = useTranslate()
  const targets = useConversationWorkspaceTargets(worktreeId, bot, botGroup)
  const explorerShortcut = useOptionalShortcutLabel('sidebar.explorer.toggle')

  const diffTargets = useMemo(() => targets.filter((target) => target.changes.hasDiff), [targets])
  const totalChangedFiles = useMemo(
    () => diffTargets.reduce((sum, target) => sum + target.changes.changedFileCount, 0),
    [diffTargets]
  )

  const viewChangedLabel = t('codeTools.viewChangedFiles', 'View changed files')
  const browseFilesLabel = t('codeTools.browseFiles', 'Browse files')
  const openTerminalLabel = t('codeTools.openTerminal', 'Open terminal')

  const handleOpenSingleDiff = (event: React.MouseEvent): void => {
    event.stopPropagation()
    const splitRight = event.metaKey || event.ctrlKey
    const primaryTarget = diffTargets[0] ?? targets[0]
    if (!primaryTarget) {
      const state = useAppStore.getState()
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
      return
    }
    openWorktreeCombinedDiff({
      targetWorktreeId: primaryTarget.worktreeId,
      targetWorktreePath: primaryTarget.worktreePath,
      placementWorkspaceId: worktreeId,
      targetGroupId: groupId,
      splitRight
    })
  }

  const handleOpenTerminal = (event: React.MouseEvent): void => {
    event.stopPropagation()
    void openNewTerminalTabInWorkspace(useAppStore.getState, worktreeId, groupId)
  }

  const menuRows = targets
  const diffChoices =
    diffTargets.length > 1
      ? diffTargets
      : targets.length > 1 && diffTargets.length === 0
        ? targets
        : null

  const diffButton = (
    <Button
      type="button"
      variant="pane-title"
      size={totalChangedFiles > 0 ? 'xs' : 'icon-xs'}
      aria-label={viewChangedLabel}
      data-conversation-action="view-changed-files"
      onClick={diffChoices ? undefined : handleOpenSingleDiff}
    >
      <FileDiff className="size-3 shrink-0" />
      {totalChangedFiles > 0 ? <span className="tabular-nums">{totalChangedFiles}</span> : null}
    </Button>
  )

  const browseButton = (
    <Button
      type="button"
      variant="pane-title"
      size="icon-xs"
      aria-label={browseFilesLabel}
      data-conversation-action="browse-files"
      onClick={(event) => {
        event.stopPropagation()
        toggleWorkspaceFileExplorer()
      }}
    >
      <Files className="size-3" />
    </Button>
  )

  const terminalButton = (
    <Button
      type="button"
      variant="pane-title"
      size="icon-xs"
      aria-label={openTerminalLabel}
      data-conversation-action="open-terminal"
      onClick={handleOpenTerminal}
    >
      <SquareTerminal className="size-3" />
    </Button>
  )

  return (
    <>
      {diffChoices ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>{diffButton}</DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {viewChangedLabel}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-64">
            {diffChoices.map((target) => (
              <DropdownMenuItem
                key={target.key}
                onSelect={(event) => {
                  const splitRight =
                    ('metaKey' in event && Boolean(event.metaKey)) ||
                    ('ctrlKey' in event && Boolean(event.ctrlKey))
                  openWorktreeCombinedDiff({
                    targetWorktreeId: target.worktreeId,
                    targetWorktreePath: target.worktreePath,
                    placementWorkspaceId: worktreeId,
                    targetGroupId: groupId,
                    splitRight
                  })
                }}
              >
                <FileDiff
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={MENU_ICON_STROKE_WIDTH}
                />
                <span className="min-w-0 flex-1 truncate">
                  {target.branchLabel && target.branchLabel !== target.label
                    ? `${target.label} · ${target.branchLabel}`
                    : target.label}
                </span>
                {target.changes.hasDiff ? (
                  <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
                    {target.changes.additions + target.changes.deletions > 0 ? (
                      <>
                        <span className="text-status-success">+{target.changes.additions}</span>{' '}
                        <span className="text-destructive">-{target.changes.deletions}</span>
                      </>
                    ) : (
                      target.changes.changedFileCount
                    )}
                  </span>
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{diffButton}</TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {viewChangedLabel}
          </TooltipContent>
        </Tooltip>
      )}

      {targets.length > 1 ? (
        <WorkspaceTargetMenu
          button={browseButton}
          label={explorerShortcut ? `${browseFilesLabel} (${explorerShortcut})` : browseFilesLabel}
        >
          {menuRows.map((target) => (
            <ContextMenuItem
              key={target.key}
              onSelect={() => toggleWorkspaceFileExplorer(target.worktreeId)}
            >
              <Files
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={MENU_ICON_STROKE_WIDTH}
              />
              <span className="min-w-0 flex-1 truncate">{target.label}</span>
            </ContextMenuItem>
          ))}
        </WorkspaceTargetMenu>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{browseButton}</TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {explorerShortcut ? `${browseFilesLabel} (${explorerShortcut})` : browseFilesLabel}
          </TooltipContent>
        </Tooltip>
      )}

      {targets.length > 1 ? (
        <WorkspaceTargetMenu button={terminalButton} label={openTerminalLabel}>
          {menuRows.map((target) => (
            <ContextMenuItem
              key={target.key}
              onSelect={() => openWorkspaceTerminalTab(target.worktreeId, groupId)}
            >
              <SquareTerminal
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={MENU_ICON_STROKE_WIDTH}
              />
              <span className="min-w-0 flex-1 truncate">{target.label}</span>
            </ContextMenuItem>
          ))}
        </WorkspaceTargetMenu>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{terminalButton}</TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {openTerminalLabel}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  )
}
