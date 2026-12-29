// Link a project: every project on this computer, with what each would bring the bot.
import React, { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState, EmptyStateFailedLine } from '@/components/ui/EmptyState'
import { SkeletonLine } from '@/components/ui/skeleton'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { searchRepos } from '@/lib/workspace/catalog/repo-search'
import { BOT_MAX_SKILL_PROJECTS, type Bot } from '../../../../../shared/bot-types'
import type { BotSkillProjectView } from '../../../../../shared/bots/bot-skill-projects'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { skillCount } from './BotSkillRowParts'
import { useBotSkillProjects } from './use-bot-skill-projects'

function pickerDetail(view: BotSkillProjectView | undefined): string {
  if (!view || view.status === 'missing') {
    return ''
  }
  if (view.status === 'remote') {
    return translate('settings.bots.skills.notYet', 'Not available yet')
  }
  return view.skills.length > 0
    ? skillCount(view.skills.length)
    : translate('settings.bots.skills.noneShort', 'No skills')
}

/**
 * Enter and Space on Try again press it, as on any button. Past it, the menu would take Enter as choosing
 * its highlighted project and stop the press.
 */
function keepKeysOnRetry(event: React.KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.stopPropagation()
  }
}

type ProjectPickerProps = {
  bot: Bot
  repos: readonly Repo[]
  linked: readonly string[]
  onChange: (next: string[]) => void
}

/** The open picker. It reads every project's skills each time it opens. */
function ProjectPicker(props: ProjectPickerProps): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const { views, failed, refreshing, retry } = useBotSkillProjects(
    props.bot,
    'every project',
    props.repos.map((repo) => repo.id)
  )
  const failedTitle = t('emptyState.settings.skillsLoadFailed', 'Couldn’t load skills')
  const placeholder = t('settings.bots.skills.search', 'Search projects')
  const shown = useMemo(() => searchRepos(props.repos, query), [props.repos, query])
  // Only a project read as this host's can be linked; a linked one can always be unlinked.
  const linkable = (repoId: string): boolean => views?.get(repoId)?.status === 'local'
  const usable = props.repos.some((repo) => linkable(repo.id) || props.linked.includes(repo.id))
  // With no choice to make, the failure stands alone where the list stood; with choices read before, they
  // stay, and the failure says so in the search row, which has room for it.
  const standsAlone = failed && (views === null || !usable)
  const toggle = (repoId: string): void => {
    props.onChange(
      props.linked.includes(repoId)
        ? props.linked.filter((id) => id !== repoId)
        : [...props.linked, repoId].slice(0, BOT_MAX_SKILL_PROJECTS)
    )
  }
  /** The list; `held` draws it as it stood, unseen and unchosen, under a failure standing alone. */
  const list = (held: boolean): React.JSX.Element => (
    <>
      <CommandEmpty>
        {query.trim()
          ? t('settings.bots.skills.noMatch', 'No projects match your search.')
          : t('emptyState.settings.noProjectsYet', 'No projects yet')}
      </CommandEmpty>
      {shown.map((repo) => {
        const view = views?.get(repo.id)
        const linked = props.linked.includes(repo.id)
        return (
          <CommandItem
            key={repo.id}
            value={repo.id}
            disabled={held || (!linked && !linkable(repo.id))}
            onSelect={() => toggle(repo.id)}
          >
            <span className="flex w-full min-w-0 items-center gap-2">
              <Checkbox checked={linked} tabIndex={-1} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{repo.displayName}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {view === undefined && (held || !failed) ? (
                  <SkeletonLine width={48} />
                ) : (
                  pickerDetail(view)
                )}
              </span>
            </span>
          </CommandItem>
        )
      })}
    </>
  )
  return (
    <Command shouldFilter={false}>
      <CommandInput
        autoFocus
        placeholder={placeholder}
        value={query}
        onValueChange={setQuery}
        // The field is never narrower than its placeholder, which an unseen copy holds in its column. A
        // notice beside it takes the rest of the row and, where a language's words need it, folds onto a
        // second line, which the row's height has room for.
        wrapperClassName="grid grid-cols-[auto_minmax(auto,1fr)_auto]"
        iconClassName="col-start-1 row-start-1"
        className="col-start-2 row-start-1 min-w-0"
        leading={
          <span
            aria-hidden
            className="invisible col-start-2 row-start-1 text-[13px] whitespace-nowrap"
          >
            {placeholder}
          </span>
        }
        trailing={
          failed && !standsAlone ? (
            <span
              className="col-start-3 row-start-1 ml-2 text-xs text-muted-foreground"
              onKeyDown={keepKeysOnRetry}
            >
              <EmptyStateFailedLine folds title={failedTitle} busy={refreshing} onRetry={retry} />
            </span>
          ) : undefined
        }
      />
      <CommandList>
        {standsAlone ? (
          <div className="grid">
            <div aria-hidden inert className="invisible col-start-1 row-start-1">
              {list(true)}
            </div>
            <div className="col-start-1 row-start-1 self-center" onKeyDown={keepKeysOnRetry}>
              <EmptyState
                size="menu"
                kind="failed"
                title={failedTitle}
                primaryAction={{ retry: true, busy: refreshing, onClick: retry }}
              />
            </div>
          </div>
        ) : (
          list(false)
        )}
      </CommandList>
    </Command>
  )
}

/** The row that opens the picker, last under the bot's linked projects. */
export function LinkProjectRow(props: ProjectPickerProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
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
        <ProjectPicker {...props} />
      </PopoverContent>
    </Popover>
  )
}
