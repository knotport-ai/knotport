import React from 'react'
import { Check, FolderOpen, Globe, Plus, type LucideIcon } from 'lucide-react'
import { RepoMark } from '@/components/repo/RepoMark'
import { RepoMarkStack } from '@/components/repo/RepoMarkStack'
import type { AddProjectMenuAction } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { projectHostCountLabel } from '../../host-picker/project-host-count-label'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TaskProjectPickerGroup } from '../../../../../shared/work-items/task-repo-selection'
import {
  getSelectedTaskProjectSource,
  hasMultipleTaskProjectHostsInGroup,
  selectedTaskProjectGroups
} from './task-project-source-combobox-model'

export type TaskProjectSourceStatus = {
  label: string
  title?: string
  disabled?: boolean
}

const ADD_PROJECT_ACTIONS: readonly {
  action: AddProjectMenuAction
  Icon: LucideIcon
  label: (t: Translate) => string
}[] = [
  {
    action: 'clone',
    Icon: Globe,
    label: (t) =>
      t(
        'auto.components.task.project.source.combobox.cloneFromGitHubUrl',
        'Clone from GitHub / URL…'
      )
  },
  {
    action: 'browse',
    Icon: FolderOpen,
    label: (t) =>
      t('auto.components.task.project.source.combobox.browseLocalFolder', 'Browse local folder…')
  },
  {
    action: 'create',
    Icon: Plus,
    label: (t) =>
      t('auto.components.task.project.source.combobox.createNewProject', 'Create new project…')
  }
]

export function renderTaskProjectTriggerLabel(
  groups: readonly TaskProjectPickerGroup[],
  selected: ReadonlySet<string>,
  t: Translate = translate,
  loading = false
): React.JSX.Element {
  if (groups.length === 0 && loading) {
    return (
      <span className="text-muted-foreground">
        {t('auto.components.task.project.source.combobox.loadingProjects', 'Loading projects')}
      </span>
    )
  }
  if (groups.length === 0) {
    return (
      <span className="text-muted-foreground">
        {t('auto.components.task.project.source.combobox.noProjects', 'No projects')}
      </span>
    )
  }
  const selectedProjectGroups = selectedTaskProjectGroups(groups, selected)
  if (selectedProjectGroups.length === groups.length) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <RepoMarkStack repos={groups.map((group) => group.repo)} />
        <span className="truncate">
          {t('auto.components.task.project.source.combobox.allProjects', 'All projects')}
        </span>
      </span>
    )
  }
  const [first, second, ...rest] = selectedProjectGroups
  if (selectedProjectGroups.length === 1 && first) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        <span
          data-repo-mark-id={first.repo.id}
          title={first.repo.displayName}
          className="inline-flex shrink-0"
        >
          <RepoMark repo={first.repo} size="sm" />
        </span>
        <span className="truncate">{first.repo.displayName}</span>
      </span>
    )
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
      {selectedProjectGroups.length > 0 ? (
        <RepoMarkStack repos={selectedProjectGroups.map((group) => group.repo)} />
      ) : null}
      {first ? <span className="truncate">{first.repo.displayName}</span> : null}
      {second ? (
        <span className="truncate text-muted-foreground">, {second.repo.displayName}</span>
      ) : null}
      {rest.length > 0 ? (
        <span className="shrink-0 text-muted-foreground">+{rest.length}</span>
      ) : null}
    </span>
  )
}

export function getTaskProjectDetail(
  group: TaskProjectPickerGroup,
  selected: ReadonlySet<string>,
  showHostLabels: boolean,
  getRepoHostLabel?: (repo: Repo) => string | null | undefined,
  t?: Translate
): string {
  const selectedSource = getSelectedTaskProjectSource(group, selected)
  const hostLabel = showHostLabels ? getRepoHostLabel?.(selectedSource)?.trim() : ''
  if (hasMultipleTaskProjectHostsInGroup(group)) {
    const hostCount = projectHostCountLabel(group.sources.length, t)
    return hostLabel ? `${hostLabel} · ${hostCount}` : hostCount
  }
  return hostLabel ? `${hostLabel} · ${selectedSource.path}` : selectedSource.path
}

export function getTaskProjectSourceDetail(
  repo: Repo,
  status?: TaskProjectSourceStatus | null
): string {
  return status?.label ? `${repo.path} · ${status.label}` : repo.path
}

export function TaskProjectAllRow({
  groups,
  allSelected,
  onSelectAll,
  onMouseEnter
}: {
  groups: readonly TaskProjectPickerGroup[]
  allSelected: boolean
  onSelectAll: () => void
  onMouseEnter: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="border-b border-border p-1">
      <button
        type="button"
        onClick={onSelectAll}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={onMouseEnter}
        data-task-project-all-row=""
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none',
          allSelected && 'bg-accent/60'
        )}
      >
        <Check
          className={cn(
            'size-3 shrink-0 text-muted-foreground',
            allSelected ? 'opacity-80' : 'opacity-0'
          )}
        />
        <RepoMarkStack repos={groups.map((group) => group.repo)} />
        <span className={cn('min-w-0 flex-1 truncate', allSelected && 'font-medium')}>
          {t('auto.components.task.project.source.combobox.allProjects', 'All projects')}
        </span>
        <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
          {t('auto.components.task.project.source.combobox.repoCount', '{{count}} repos', {
            count: groups.length,
            defaultValue_one: '{{count}} repo'
          })}
        </span>
      </button>
    </div>
  )
}

export function TaskProjectAddSection({
  onSelectAction
}: {
  onSelectAction: (action: AddProjectMenuAction) => void
}): React.JSX.Element {
  const t = useTranslate()
  const addProjectHeading = t(
    'auto.components.task.project.source.combobox.addProjectSection',
    'Add project'
  )
  return (
    <div
      className="border-t border-border p-1"
      role="group"
      aria-label={addProjectHeading}
      data-task-project-add-section=""
    >
      <div className="px-2 py-1 text-2xs font-semibold text-muted-foreground select-none">
        {addProjectHeading}
      </div>
      {ADD_PROJECT_ACTIONS.map(({ action, Icon, label }) => (
        <button
          key={action}
          type="button"
          data-task-project-add-action={action}
          onClick={() => onSelectAction(action)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground focus-visible:outline-none"
        >
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{label(t)}</span>
        </button>
      ))}
    </div>
  )
}
