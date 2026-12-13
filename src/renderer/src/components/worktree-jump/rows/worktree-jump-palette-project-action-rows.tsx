import type React from 'react'
import { FolderTree } from 'lucide-react'
import { CommandItem } from '@/components/ui/command'
import { RepoMark } from '@/components/repo/RepoMark'
import { getPaletteHostBadge } from '@/components/cmd-j/palette-host-badge'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ProjectTargetPaletteItem,
  QuickActionPaletteItem,
  SettingsPaletteItem
} from '../worktree-jump-palette-model'
import type { WorktreeJumpPaletteController } from '../use-worktree-jump-palette-controller'
import { PaletteHostBadgeChip } from './worktree-jump-palette-row-content'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { BROWSER_NAVIGATION_ACTION_ID } from '../../cmd-j/browser-navigation-action'

export function WorktreeJumpPaletteProjectRow({
  entry,
  renderKey,
  controller
}: {
  entry: ProjectTargetPaletteItem
  renderKey: string
  controller: WorktreeJumpPaletteController
}): React.JSX.Element {
  const t = useTranslate()
  const result = entry.result
  const isProject = result.kind === 'project'
  const hostBadge = isProject
    ? getPaletteHostBadge(
        getRepoExecutionHostId(result.repo),
        controller.hostOptions,
        controller.hostFilterActive
      )
    : null
  const badgeLabel = isProject
    ? t('auto.components.WorktreeJumpPalette.projectBadge', 'Project')
    : t('auto.components.WorktreeJumpPalette.repoGroupBadge', 'Repo group')

  return (
    <CommandItem
      value={renderKey}
      onSelect={() => controller.handleSelectItem(entry)}
      shape="palette-row"
    >
      <div className="flex h-5 w-4 shrink-0 items-center justify-center self-start text-muted-foreground/85">
        <FolderTree className="size-3.5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[12.5px] leading-4 font-medium text-foreground">
                {result.title}
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground/80">{badgeLabel}</span>
            </div>
          </div>
          {isProject ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <PaletteHostBadgeChip badge={hostBadge} />
              <span
                data-slot="palette-location-chip"
                className="inline-flex max-w-[180px] items-center gap-1 text-[11.5px] leading-4 text-muted-foreground"
              >
                <RepoMark repo={result.repo} />
                <span className="truncate">{result.repo.displayName}</span>
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </CommandItem>
  )
}

export function WorktreeJumpPaletteActionRow({
  entry,
  renderKey,
  controller
}: {
  entry: SettingsPaletteItem | QuickActionPaletteItem
  renderKey: string
  controller: WorktreeJumpPaletteController
}): React.JSX.Element {
  const t = useTranslate()
  const result = entry.result
  const Icon = result.icon
  const kindLabel =
    entry.type === 'settings'
      ? t('auto.components.WorktreeJumpPalette.settingsBadge', 'Settings')
      : result.id === BROWSER_NAVIGATION_ACTION_ID
        ? t('worktreeJumpPalette.websiteBadge', 'Website')
        : t('auto.components.WorktreeJumpPalette.actionBadge', 'Action')

  return (
    <CommandItem
      value={renderKey}
      disabled={entry.type === 'quick-action' && entry.result.disabled}
      onSelect={() => controller.handleSelectItem(entry)}
      shape="palette-row"
    >
      <div className="flex h-5 w-4 shrink-0 items-center justify-center self-start text-muted-foreground/85">
        <Icon className="size-3.5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12.5px] leading-4 font-medium text-foreground">
            {result.title}
          </span>
          <span className="shrink-0 text-2xs text-muted-foreground/80">{kindLabel}</span>
        </div>
        <div className="mt-1 truncate text-[12px] leading-5 text-muted-foreground/88">
          {result.description}
        </div>
      </div>
    </CommandItem>
  )
}
