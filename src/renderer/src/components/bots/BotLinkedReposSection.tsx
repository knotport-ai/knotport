import React, { useMemo, useState } from 'react'
import { FileDiff, Files, FolderGit2, Server, SquareTerminal, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/ui/EmptyState'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { cn } from '@/lib/class-names'
import {
  openWorkspaceTerminalTab,
  openWorktreeCombinedDiff,
  pickPrimaryWorktreeForRepo,
  summarizeWorktreeGitChanges,
  toggleWorkspaceFileExplorer
} from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { useAppStore } from '@/store'
import { useUserManagedRepos } from '@/store/repos/user-managed-repos'
import { BOT_MAX_SKILL_PROJECTS, type Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  resolveBotLinkedRepos,
  toggleDirectLinkedRepoId
} from '../../../../shared/bots/bot-linked-repos'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botFailureMessage } from './bot-presentation'
import { updateBotReporting } from './bot-update-reporting'
import {
  BotLinkedRepoPickerPopover,
  formatLinkedRepoRemoteHostTag
} from './BotLinkedRepoPickerPopover'
import { BotPanelSection, BotPanelSectionHeader } from './BotPanelSection'
import { useBotPanelFold } from './use-bot-panel-fold'

async function runThenSettle(run: () => Promise<void>, settle: () => void): Promise<void> {
  try {
    await run()
  } catch (error) {
    toast.error(
      botFailureMessage(error) ??
        translate('emptyState.failed.generic', 'Nothing was lost; try again in a moment.')
    )
  } finally {
    settle()
  }
}

export function BotLinkedReposSection({
  bot = null,
  group = null,
  offline = false,
  readOnly = false
}: {
  bot?: Bot | null
  group?: BotGroup | null
  offline?: boolean
  readOnly?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [optimisticGroup, setOptimisticGroup] = useState<BotGroup | null>(null)
  const effectiveGroup =
    group &&
    optimisticGroup &&
    optimisticGroup.id === group.id &&
    optimisticGroup.revision >= group.revision
      ? optimisticGroup
      : group

  const foldKey = bot ? bot.id : effectiveGroup ? `group:${effectiveGroup.id}` : 'repos'
  const fold = useBotPanelFold(foldKey, 'repositories')
  const managedRepos = useUserManagedRepos()
  const allRepos = useAppStore((state) => state.repos)
  const projects = useAppStore((state) => state.projects)
  const sshTargetLabels = useAppStore((state) => state.sshTargetLabels)

  const resolved = useMemo(
    () =>
      resolveBotLinkedRepos({
        bot,
        group: effectiveGroup,
        projects,
        repos: allRepos.length > 0 ? allRepos : managedRepos
      }),
    [allRepos, bot, effectiveGroup, managedRepos, projects]
  )

  const repoPrimarySnapshots = useAppStore(
    useShallow((state) =>
      resolved.entries.map((entry) => {
        const primary = pickPrimaryWorktreeForRepo(state, entry.repo.id)
        if (!primary) {
          return `${entry.repo.id}\u0000\u0000\u00000`
        }
        const changes = summarizeWorktreeGitChanges(state, primary.id)
        return `${entry.repo.id}\u0000${primary.id}\u0000${primary.path}\u0000${changes.changedFileCount}`
      })
    )
  )

  const primaryByRepoId = useMemo(() => {
    const map = new Map<
      string,
      { worktreeId: string; worktreePath: string; changedFileCount: number }
    >()
    for (const snapshot of repoPrimarySnapshots) {
      const [repoId, worktreeId, worktreePath, rawCount] = snapshot.split('\u0000')
      if (repoId && worktreeId && worktreePath) {
        map.set(repoId, {
          worktreeId,
          worktreePath,
          changedFileCount: Number(rawCount) || 0
        })
      }
    }
    return map
  }, [repoPrimarySnapshots])

  if (!bot && !effectiveGroup) {
    return null
  }

  const hostWorkspaceId = bot
    ? folderWorkspaceKey(bot.folderWorkspaceId)
    : effectiveGroup
      ? folderWorkspaceKey(effectiveGroup.folderWorkspaceId)
      : null

  const applyDirectRepoIds = async (nextRepoIds: string[]): Promise<void> => {
    if (saving || offline || readOnly) {
      return
    }
    setSaving(true)
    await runThenSettle(
      async () => {
        if (bot) {
          await updateBotReporting(bot, { skillProjects: nextRepoIds })
        } else if (effectiveGroup) {
          const result = await callBotGroupRpc<{ group: BotGroup }>(
            effectiveGroup,
            'bots.groups.update',
            {
              groupId: effectiveGroup.id,
              revision: effectiveGroup.revision,
              linkedRepoIds: nextRepoIds
            }
          )
          setOptimisticGroup(result.group)
          void refreshBotGroups(true)
        }
      },
      () => setSaving(false)
    )
  }

  const toggleRepo = (repoId: string): void => {
    if (resolved.projectRepoIds.has(repoId)) {
      return
    }
    const next = toggleDirectLinkedRepoId(resolved.directRepoIds, repoId, BOT_MAX_SKILL_PROJECTS)
    void applyDirectRepoIds(next)
  }

  const viewChangedLabel = t('codeTools.viewChangedFiles', 'View changed files')
  const openTerminalLabel = t('codeTools.openTerminal', 'Open terminal')
  const browseFilesLabel = t('codeTools.browseFiles', 'Browse files')
  const unlinkLabel = t('bots.repositories.unlinkRepository', 'Unlink repository')

  const linkPopover = readOnly ? null : (
    <BotLinkedRepoPickerPopover
      open={pickerOpen}
      onOpenChange={setPickerOpen}
      offline={offline}
      saving={saving}
      managedRepos={managedRepos}
      projectRepoIds={resolved.projectRepoIds}
      directRepoIds={resolved.directRepoIds}
      sshTargetLabels={sshTargetLabels}
      onToggleRepo={toggleRepo}
    />
  )

  const count = resolved.entries.length
  // Links the repository list can't name yet (still being read, or kept on another host), or a project
  // not read yet, leave the total unknown: the header then has no count, and only a bot or group that
  // links nothing says so.
  const projectId = bot?.projectId?.trim()
  const linkedIds = new Set([...resolved.projectRepoIds, ...resolved.directRepoIds])
  const known =
    (!projectId || projects.some((project) => project.id === projectId)) && count === linkedIds.size
  const linksNothing = known && count === 0
  const summary = known ? count : undefined
  if (count === 0) {
    return (
      <section data-bot-linked-repos="" className="flex flex-col">
        <BotPanelSectionHeader
          title={t('bots.repositories.title', 'Repositories')}
          summary={summary}
          actions={linkPopover}
          actionsShown
        />
        {linksNothing ? (
          <EmptyState
            size="row"
            kind="first-use"
            title={t('emptyState.bots.noRepositoriesYet', 'No repositories yet')}
          />
        ) : null}
      </section>
    )
  }

  return (
    <BotPanelSection
      title={t('bots.repositories.title', 'Repositories')}
      fold={fold}
      summary={summary}
      actions={linkPopover}
      actionsShown={pickerOpen}
    >
      <div data-bot-linked-repos="" className="flex flex-col gap-0.5">
        {resolved.entries.map((entry) => {
          const primary = primaryByRepoId.get(entry.repo.id) ?? null
          const remoteTag = entry.isRemote
            ? formatLinkedRepoRemoteHostTag(entry.executionHostId, sshTargetLabels)
            : null
          const Icon = entry.isRemote ? Server : FolderGit2
          const openCreateCheckout = (): void => {
            useAppStore.getState().openModal('new-workspace-composer', {
              initialRepoId: entry.repo.id,
              telemetrySource: 'sidebar'
            })
          }
          const handleOpenDiff = (splitRight = false): void => {
            if (!primary) {
              openCreateCheckout()
              return
            }
            openWorktreeCombinedDiff({
              targetWorktreeId: primary.worktreeId,
              targetWorktreePath: primary.worktreePath,
              placementWorkspaceId: hostWorkspaceId,
              splitRight
            })
          }
          const handleOpenTerminal = (): void => {
            if (!primary) {
              openCreateCheckout()
              return
            }
            openWorkspaceTerminalTab(primary.worktreeId)
          }
          const handleBrowseFiles = (): void => {
            if (!primary) {
              openCreateCheckout()
              return
            }
            toggleWorkspaceFileExplorer(primary.worktreeId)
          }

          return (
            <ContextMenu key={entry.repo.id}>
              <ContextMenuTrigger asChild>
                <div
                  data-linked-repo-row={entry.repo.id}
                  className="group/repo relative flex h-7.5 min-w-0 items-center gap-2 rounded-sm px-2 hover:bg-accent focus-within:bg-accent"
                >
                  <button
                    type="button"
                    onClick={handleBrowseFiles}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                      {entry.repo.displayName}
                    </span>
                    {remoteTag ? (
                      <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {remoteTag}
                      </span>
                    ) : null}
                  </button>
                  {primary && primary.changedFileCount > 0 ? (
                    <span
                      className={cn(
                        'shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground',
                        'group-hover/repo:hidden group-focus-within/repo:hidden'
                      )}
                    >
                      {primary.changedFileCount}
                    </span>
                  ) : null}
                  <span className="hidden shrink-0 items-center gap-0.5 group-hover/repo:flex group-focus-within/repo:flex">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost-on-accent"
                          size="icon-xs"
                          aria-label={viewChangedLabel}
                          onClick={(event) => handleOpenDiff(event.metaKey || event.ctrlKey)}
                        >
                          <FileDiff className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {viewChangedLabel}
                      </TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost-on-accent"
                          size="icon-xs"
                          aria-label={openTerminalLabel}
                          onClick={handleOpenTerminal}
                        >
                          <SquareTerminal className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {openTerminalLabel}
                      </TooltipContent>
                    </Tooltip>
                    {!readOnly && entry.canUnlinkDirect ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost-on-accent"
                            size="icon-xs"
                            aria-label={unlinkLabel}
                            disabled={saving || offline}
                            onClick={() => toggleRepo(entry.repo.id)}
                          >
                            <Unlink className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={4}>
                          {unlinkLabel}
                        </TooltipContent>
                      </Tooltip>
                    ) : null}
                  </span>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-48">
                <ContextMenuItem onSelect={() => handleOpenDiff(false)}>
                  <FileDiff className="size-3.5 text-muted-foreground" />
                  {viewChangedLabel}
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleOpenTerminal}>
                  <SquareTerminal className="size-3.5 text-muted-foreground" />
                  {openTerminalLabel}
                </ContextMenuItem>
                <ContextMenuItem onSelect={handleBrowseFiles}>
                  <Files className="size-3.5 text-muted-foreground" />
                  {browseFilesLabel}
                </ContextMenuItem>
                {!readOnly && entry.canUnlinkDirect ? (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      disabled={saving || offline}
                      onSelect={() => toggleRepo(entry.repo.id)}
                    >
                      <Unlink className="size-3.5 text-muted-foreground" />
                      {unlinkLabel}
                    </ContextMenuItem>
                  </>
                ) : null}
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
    </BotPanelSection>
  )
}
