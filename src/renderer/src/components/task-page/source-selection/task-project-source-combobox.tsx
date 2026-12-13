import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Command, CommandInput, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RepoMark } from '@/components/repo/RepoMark'
import type { AddProjectMenuAction } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { isRepoSearchQueryTooLarge, searchRepos } from '@/lib/workspace/catalog/repo-search'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TaskProjectPickerGroup } from '../../../../../shared/work-items/task-repo-selection'
import {
  getSelectedTaskProjectSource,
  hasMultipleTaskProjectHosts,
  hasMultipleTaskProjectHostsInGroup,
  isTaskProjectGroupSelected,
  selectedTaskProjectGroups
} from './task-project-source-combobox-model'
import {
  getTaskProjectDetail,
  getTaskProjectSourceDetail,
  renderTaskProjectTriggerLabel,
  TaskProjectAddSection,
  TaskProjectAllRow,
  type TaskProjectSourceStatus
} from './task-project-source-combobox-parts'

type TaskProjectSourceComboboxProps = {
  groups: TaskProjectPickerGroup[]
  /** No repo catalog has answered yet: say so instead of "No projects". */
  loading?: boolean
  selected: ReadonlySet<string>
  onChange: (next: ReadonlySet<string>) => void
  onSelectAll: () => void
  onAddProjectAction?: (action: AddProjectMenuAction) => void
  getRepoHostLabel?: (repo: Repo) => string | null | undefined
  getRepoSourceStatus?: (repo: Repo) => TaskProjectSourceStatus | null | undefined
  triggerClassName?: string
}

export default function TaskProjectSourceCombobox({
  groups,
  loading = false,
  selected,
  onChange,
  onSelectAll,
  onAddProjectAction,
  getRepoHostLabel,
  getRepoSourceStatus,
  triggerClassName
}: TaskProjectSourceComboboxProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [sourceMenuProjectKey, setSourceMenuProjectKey] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [commandValue, setCommandValue] = useState('')
  const sourceMenuCloseTimerRef = useRef<number | null>(null)
  const sourceMenuHoverRef = useRef<{
    projectKey: string | null
    row: boolean
    content: boolean
  }>({ projectKey: null, row: false, content: false })

  const filteredGroups = useMemo(() => {
    if (isRepoSearchQueryTooLarge(query)) {
      return []
    }
    const trimmed = query.trim()
    if (!trimmed) {
      return groups
    }
    return groups.filter((group) => searchRepos(group.sources, trimmed).length > 0)
  }, [groups, query])
  const showHostLabels = useMemo(() => hasMultipleTaskProjectHosts(groups), [groups])
  const allSelected =
    groups.length > 0 && selectedTaskProjectGroups(groups, selected).length === groups.length

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setQuery('')
      setSourceMenuProjectKey(null)
      sourceMenuHoverRef.current = { projectKey: null, row: false, content: false }
    }
  }, [])

  const clearSourceMenuCloseTimer = useCallback(() => {
    if (sourceMenuCloseTimerRef.current !== null) {
      window.clearTimeout(sourceMenuCloseTimerRef.current)
      sourceMenuCloseTimerRef.current = null
    }
  }, [])

  const setSourceMenuHover = useCallback(
    (projectKey: string, region: 'row' | 'content', hovered: boolean) => {
      clearSourceMenuCloseTimer()
      if (sourceMenuHoverRef.current.projectKey !== projectKey) {
        sourceMenuHoverRef.current = { projectKey, row: false, content: false }
      }
      sourceMenuHoverRef.current[region] = hovered
      if (hovered) {
        setSourceMenuProjectKey(projectKey)
        return
      }
      sourceMenuCloseTimerRef.current = window.setTimeout(() => {
        const hover = sourceMenuHoverRef.current
        if (hover.projectKey === projectKey && !hover.row && !hover.content) {
          setSourceMenuProjectKey((current) => (current === projectKey ? null : current))
          sourceMenuHoverRef.current = { projectKey: null, row: false, content: false }
        }
        sourceMenuCloseTimerRef.current = null
      }, 100)
    },
    [clearSourceMenuCloseTimer]
  )

  useEffect(() => clearSourceMenuCloseTimer, [clearSourceMenuCloseTimer])

  const toggleProject = useCallback(
    (group: TaskProjectPickerGroup) => {
      const next = new Set(selected)
      const selectedSource = group.sources.find((source) => next.has(source.id))
      if (selectedSource) {
        if (selectedTaskProjectGroups(groups, selected).length <= 1) {
          return
        }
        for (const source of group.sources) {
          next.delete(source.id)
        }
      } else {
        next.add(group.repo.id)
      }
      onChange(next)
    },
    [groups, onChange, selected]
  )

  const selectProjectSource = useCallback(
    (group: TaskProjectPickerGroup, source: Repo) => {
      const status = getRepoSourceStatus?.(source)
      if (status?.disabled) {
        return
      }
      const next = new Set(selected)
      for (const candidate of group.sources) {
        next.delete(candidate.id)
      }
      next.add(source.id)
      onChange(next)
      setSourceMenuProjectKey(null)
      sourceMenuHoverRef.current = { projectKey: null, row: false, content: false }
    },
    [getRepoSourceStatus, onChange, selected]
  )

  const handleSelectAll = useCallback(() => {
    if (allSelected) {
      const first = groups[0]
      if (!first) {
        return
      }
      onChange(new Set([first.repo.id]))
      return
    }
    onSelectAll()
  }, [allSelected, groups, onChange, onSelectAll])

  const handleAddProjectAction = useCallback(
    (action: AddProjectMenuAction) => {
      handleOpenChange(false)
      onAddProjectAction?.(action)
    },
    [handleOpenChange, onAddProjectAction]
  )

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          role="combobox"
          aria-expanded={open}
          className={cn('w-full justify-between', triggerClassName)}
        >
          {renderTaskProjectTriggerLabel(groups, selected, t, loading)}
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        tone="panel"
        align="start"
        className="w-[min(360px,calc(100vw-1rem))] min-w-[var(--radix-popover-trigger-width)]"
      >
        <Command
          surface="menu"
          shouldFilter={false}
          value={commandValue}
          onValueChange={setCommandValue}
        >
          <CommandInput
            variant="picker"
            autoFocus
            placeholder={t(
              'auto.components.task.project.source.combobox.searchProjects',
              'Search projects...'
            )}
            value={query}
            onValueChange={setQuery}
          />
          {groups.length > 0 ? (
            <TaskProjectAllRow
              groups={groups}
              allSelected={allSelected}
              onSelectAll={handleSelectAll}
              onMouseEnter={() => setCommandValue('')}
            />
          ) : null}
          <CommandList>
            <div className="p-1">
              {filteredGroups.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-muted-foreground">
                  {groups.length === 0 && query.trim().length === 0
                    ? loading
                      ? t(
                          'auto.components.task.project.source.combobox.loadingProjects',
                          'Loading projects'
                        )
                      : t(
                          'auto.components.taskPageEmptyState.noProjectsAddedTitle',
                          'No projects added yet'
                        )
                    : t(
                        'auto.components.task.project.source.combobox.noMatches',
                        'No projects match your search.'
                      )}
                </div>
              ) : null}
              {filteredGroups.map((group) => {
                const selectedProject = isTaskProjectGroupSelected(group, selected)
                const selectedSource = getSelectedTaskProjectSource(group, selected)
                const detail = getTaskProjectDetail(
                  group,
                  selected,
                  showHostLabels,
                  getRepoHostLabel,
                  t
                )
                const hasSourceMenu = group.sources.length > 1
                const showSourceHostLabels = hasMultipleTaskProjectHostsInGroup(group)
                return (
                  <div
                    key={group.projectKey}
                    data-task-project-row={group.repo.id}
                    onMouseEnter={() => {
                      setCommandValue(group.repo.id)
                      if (hasSourceMenu) {
                        setSourceMenuHover(group.projectKey, 'row', true)
                      }
                    }}
                    onMouseLeave={() => {
                      if (hasSourceMenu) {
                        setSourceMenuHover(group.projectKey, 'row', false)
                      }
                    }}
                    className={cn(
                      'group/source-row flex items-stretch rounded-md transition-colors hover:bg-accent hover:text-accent-foreground',
                      commandValue === group.repo.id && 'bg-accent text-accent-foreground'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleProject(group)}
                      onMouseDown={(event) => event.preventDefault()}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs focus-visible:outline-none"
                    >
                      <Check
                        className={cn(
                          'size-3 shrink-0 text-muted-foreground',
                          selectedProject ? 'opacity-80' : 'opacity-0'
                        )}
                      />
                      <span
                        data-repo-mark-id={group.repo.id}
                        title={group.repo.displayName}
                        className="inline-flex shrink-0"
                      >
                        <RepoMark repo={group.repo} size="sm" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">
                          {group.repo.displayName}
                        </div>
                        <p className="mt-0.5 truncate text-3xs text-muted-foreground">{detail}</p>
                      </div>
                    </button>
                    {hasSourceMenu ? (
                      <Popover
                        open={sourceMenuProjectKey === group.projectKey}
                        onOpenChange={(nextOpen) =>
                          setSourceMenuProjectKey(nextOpen ? group.projectKey : null)
                        }
                      >
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            title={t(
                              'auto.components.task.project.source.combobox.chooseSource',
                              'Choose task source'
                            )}
                            onClick={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                            }}
                            onMouseDown={(event) => event.preventDefault()}
                            className="flex w-8 shrink-0 items-center justify-center text-muted-foreground"
                          >
                            <ChevronRight className="size-3.5" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          tone="panel"
                          side="right"
                          align="start"
                          sideOffset={6}
                          className="w-[min(280px,calc(100vw-1rem))]"
                          onMouseEnter={() => setSourceMenuHover(group.projectKey, 'content', true)}
                          onMouseLeave={() =>
                            setSourceMenuHover(group.projectKey, 'content', false)
                          }
                        >
                          <div className="p-1">
                            {group.sources.map((source) => {
                              const status = getRepoSourceStatus?.(source)
                              const sourceSelected = source.id === selectedSource.id
                              const sourceDetail = getTaskProjectSourceDetail(source, status)
                              return (
                                <button
                                  key={source.id}
                                  type="button"
                                  disabled={status?.disabled}
                                  title={status?.title}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => selectProjectSource(group, source)}
                                  className={cn(
                                    'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                                    status?.disabled && 'cursor-not-allowed opacity-50'
                                  )}
                                >
                                  <Check
                                    className={cn(
                                      'size-3 text-muted-foreground',
                                      sourceSelected ? 'opacity-70' : 'opacity-0'
                                    )}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs">
                                      {showSourceHostLabels
                                        ? (getRepoHostLabel?.(source) ?? source.displayName)
                                        : source.displayName}
                                    </div>
                                    <p className="mt-0.5 truncate text-3xs text-muted-foreground">
                                      {sourceDetail}
                                    </p>
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        </PopoverContent>
                      </Popover>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </CommandList>
          {onAddProjectAction ? (
            <TaskProjectAddSection onSelectAction={handleAddProjectAction} />
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
