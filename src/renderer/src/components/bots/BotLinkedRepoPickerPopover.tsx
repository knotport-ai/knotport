import React from 'react'
import { FolderPlus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { BOT_MAX_SKILL_PROJECTS } from '../../../../shared/bot-types'
import type { ResolvedLinkedRepo } from '../../../../shared/bots/bot-linked-repos'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'

export function formatLinkedRepoRemoteHostTag(
  executionHostId: ResolvedLinkedRepo['executionHostId'],
  sshTargetLabels: ReadonlyMap<string, string>
): string | null {
  const parsed = parseExecutionHostId(executionHostId)
  if (!parsed || parsed.kind === 'local') {
    return null
  }
  if (parsed.kind === 'ssh') {
    return sshTargetLabels.get(parsed.targetId) ?? parsed.targetId
  }
  return 'Remote'
}

export function BotLinkedRepoPickerPopover({
  open,
  onOpenChange,
  offline,
  saving,
  managedRepos,
  projectRepoIds,
  directRepoIds,
  sshTargetLabels,
  onToggleRepo
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  offline: boolean
  saving: boolean
  managedRepos: readonly Repo[]
  projectRepoIds: ReadonlySet<string>
  directRepoIds: readonly string[]
  sshTargetLabels: ReadonlyMap<string, string>
  onToggleRepo: (repoId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const linkLabel = t('bots.repositories.linkRepository', 'Link repository')
  const [query, setQuery] = React.useState('')

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQuery('')
        }
        onOpenChange(next)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={linkLabel}
              disabled={offline}
              data-bot-link-repo-trigger=""
            >
              <Plus className="size-3.5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {linkLabel}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" tone="menu" className="w-72">
        <Command label={linkLabel}>
          <div className="shrink-0 px-2 pt-2 pb-1">
            <CommandInput
              variant="pill"
              value={query}
              onValueChange={setQuery}
              placeholder={t('bots.repositories.searchPlaceholder', 'Search repositories…')}
            />
          </div>
          <CommandList className="max-h-60">
            <CommandEmpty>
              {t('bots.repositories.noMatchingRepos', 'No matching repositories.')}
            </CommandEmpty>
            {managedRepos.map((repo) => {
              const fromProject = projectRepoIds.has(repo.id)
              const checked = fromProject || directRepoIds.includes(repo.id)
              const atCap = !checked && directRepoIds.length >= BOT_MAX_SKILL_PROJECTS
              const remoteTag = formatLinkedRepoRemoteHostTag(
                repo.executionHostId ?? (repo.connectionId ? `ssh:${repo.connectionId}` : 'local'),
                sshTargetLabels
              )
              return (
                <CommandItem
                  key={repo.id}
                  value={`${repo.displayName} ${repo.id}`}
                  disabled={fromProject || atCap || saving || offline}
                  onSelect={() => onToggleRepo(repo.id)}
                >
                  <Checkbox
                    checked={checked}
                    tabIndex={-1}
                    aria-hidden
                    className="pointer-events-none size-3.5"
                  />
                  <span className="min-w-0 flex-1 truncate">{repo.displayName}</span>
                  {remoteTag ? (
                    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {remoteTag}
                    </span>
                  ) : null}
                </CommandItem>
              )
            })}
          </CommandList>
          <div className="border-t border-border p-1">
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => {
                onOpenChange(false)
                useAppStore.getState().openModal('add-repo')
              }}
            >
              <FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {t('bots.repositories.addNewRepository', 'Add new repository…')}
              </span>
            </button>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
