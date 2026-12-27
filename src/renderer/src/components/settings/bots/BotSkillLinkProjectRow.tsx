import React, { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { searchRepos } from '@/lib/workspace/catalog/repo-search'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { BOT_MAX_SKILL_PROJECTS, type Bot } from '../../../../../shared/bot-types'
import type { BotSkillProjectView } from '../../../../../shared/bots/bot-skill-projects'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { useBotSkillProjects } from './use-bot-skill-projects'
import { skillCount } from './BotSkillRowParts'

function pickerDetail(view: BotSkillProjectView | undefined): string {
  if (!view) {
    return ''
  }
  if (view.status === 'remote') {
    return translate('settings.bots.skills.notYet', 'Not available yet')
  }
  return view.skills.length > 0
    ? skillCount(view.skills.length)
    : translate('settings.bots.skills.noneShort', 'No skills')
}

export function LinkProjectRow(props: {
  bot: Bot
  repos: readonly Repo[]
  linked: readonly string[]
  onChange: (next: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const views = useBotSkillProjects(
    props.bot,
    props.repos.map((repo) => repo.id),
    open
  )
  const shown = useMemo(() => searchRepos(props.repos, query), [props.repos, query])
  const toggle = (repoId: string): void => {
    props.onChange(
      props.linked.includes(repoId)
        ? props.linked.filter((id) => id !== repoId)
        : [...props.linked, repoId].slice(0, BOT_MAX_SKILL_PROJECTS)
    )
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-3 px-3 py-[9px] text-left transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-raised shadow-surface-raised text-badge-neutral">
            <Plus className="size-4" />
          </span>
          <span className="text-sm font-medium">
            {t('settings.bots.skills.link', 'Link a project')}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(360px,calc(100vw-1rem))]">
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            placeholder={t('settings.bots.skills.search', 'Search projects')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>
              {query.trim()
                ? t('settings.bots.skills.noMatch', 'No projects match your search.')
                : t('emptyState.settings.noProjectsYet', 'No projects yet')}
            </CommandEmpty>
            {shown.map((repo) => {
              const view = views?.get(repo.id)
              const remote = view?.status === 'remote'
              const linked = props.linked.includes(repo.id)
              return (
                <CommandItem
                  key={repo.id}
                  value={repo.id}
                  // A linked project on another host can still be unlinked.
                  disabled={remote && !linked}
                  onSelect={() => toggle(repo.id)}
                >
                  <span className="flex w-full min-w-0 items-center gap-2">
                    <Checkbox checked={linked} tabIndex={-1} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{repo.displayName}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {views ? pickerDetail(view) : null}
                    </span>
                  </span>
                </CommandItem>
              )
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
