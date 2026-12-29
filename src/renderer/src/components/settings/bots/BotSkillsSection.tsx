import React, { useEffect, useEffectEvent, useRef } from 'react'
import { toast } from 'sonner'
import { useUserManagedRepos } from '@/store/repos/user-managed-repos'
import { Folder, Info, Server, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyStateFailedLine } from '@/components/ui/EmptyState'
import { SkeletonLine, SkeletonText } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BotConnectorRowFrame } from '@/components/bots/BotConnectorRow'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { cn } from '@/lib/class-names'
import { namesLine } from '@/components/bots/bot-settings-row-states'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../shared/bot-types'
import {
  BOT_AGENTS_LISTING_LINKED_SKILLS,
  type BotOwnSkillsView,
  type BotSkillProjectView
} from '../../../../../shared/bots/bot-skill-projects'
import type { BotAgentSkillsFolder } from '../../../../../shared/bots/bot-package'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'
import { LinkProjectRow } from './BotSkillProjectPicker'
import { botSkillSourceNames, useBotOwnSkills, useBotSkillProjects } from './use-bot-skill-projects'
import {
  FolderLine,
  PlainRow,
  ReadingSkills,
  SkillList,
  skillCount,
  type ListedSkill
} from './BotSkillRowParts'

function RemoveButton({ onRemove }: { onRemove: () => void }): React.JSX.Element {
  const t = useTranslate()
  const label = t('settings.bots.skills.remove', 'Remove')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onRemove}>
          <Trash2 />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  )
}

/** The SSH host a project is on, by the name the owner gave it; null for any other host. */
function useSshHostLabel(repo: Repo | undefined): string | null {
  const labels = useAppStore((state) => state.sshTargetLabels)
  const parsed = repo ? parseExecutionHostId(getRepoExecutionHostId(repo)) : null
  return parsed?.kind === 'ssh' ? (labels.get(parsed.targetId) ?? parsed.targetId) : null
}

function remoteDescription(bot: Bot, host: string | null): string {
  return host
    ? translate(
        'settings.bots.skills.remoteSsh',
        'On {{host}} over SSH. {{bot}} runs on this computer, so it can’t load these yet.',
        { host, bot: bot.name }
      )
    : translate(
        'settings.bots.skills.remote',
        'On another host. {{bot}} runs on this computer, so it can’t load these yet.',
        { bot: bot.name }
      )
}

function ProjectRow(props: {
  bot: Bot
  repo: Repo | undefined
  name: string
  view: BotSkillProjectView | undefined
  /** The project was never read, and the last try failed. */
  unread: boolean
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { bot, name, view, unread, onRemove } = props
  const host = useSshHostLabel(props.repo)
  const folderIcon = <Folder className="size-4 text-muted-foreground" />
  if (!view) {
    return (
      <PlainRow
        icon={folderIcon}
        name={name}
        description={unread ? undefined : <ReadingSkills />}
        trailing={unread ? <RemoveButton onRemove={onRemove} /> : null}
      />
    )
  }
  if (view.status !== 'local') {
    return (
      <PlainRow
        icon={<Server className="size-4 text-muted-foreground" />}
        name={view.name}
        description={
          view.status === 'remote'
            ? remoteDescription(bot, host)
            : t('settings.bots.skills.missing', 'This project is no longer in Knotport.')
        }
        trailing={
          <>
            {view.status === 'remote' ? (
              <span className="text-xs whitespace-nowrap text-muted-foreground">
                {t('settings.bots.skills.notYet', 'Not available yet')}
              </span>
            ) : null}
            <RemoveButton onRemove={onRemove} />
          </>
        }
      />
    )
  }
  const { skillsDir, skills } = view
  if (!skillsDir || skills.length === 0) {
    return (
      <PlainRow
        icon={folderIcon}
        name={view.name}
        description={t(
          'settings.bots.skills.none',
          'No skills in this project yet. Run your project’s setup to add its skills; they load in {{bot}}’s next chat.',
          { bot: bot.name }
        )}
        trailing={
          <>
            <span className="text-xs whitespace-nowrap text-muted-foreground">{skillCount(0)}</span>
            <RemoveButton onRemove={onRemove} />
          </>
        }
      />
    )
  }
  return (
    <BotConnectorRowFrame
      icon={folderIcon}
      name={view.name}
      description={skillCount(skills.length)}
      status={null}
      trailing={null}
    >
      <SkillList skills={skills.map((skill) => ({ ...skill, id: skill.name }))} />
      <FolderLine folder={skillsDir} hostId={bot.hostId}>
        <RemoveButton onRemove={onRemove} />
      </FolderLine>
    </BotConnectorRowFrame>
  )
}

/** Which agents load a skill, from the agent folders that reach it; no label when both do. */
function loadedByLabel(
  loadedBy: readonly BotAgentSkillsFolder[] | undefined,
  t: ReturnType<typeof useTranslate>
): string | undefined {
  // Unknown (a host that doesn't say), or both: no label.
  if (!loadedBy || (loadedBy.includes('claude') && loadedBy.includes('agents'))) {
    return undefined
  }
  if (loadedBy.length === 0) {
    return t('settings.bots.skills.notLoaded', 'No agent loads it')
  }
  return loadedBy.includes('claude')
    ? t('settings.bots.skills.claudeOnly', 'Claude only')
    : t('settings.bots.skills.notClaude', 'Not for Claude')
}

/** The bot's own skills: skills/ in its home, which every agent loads, then any only one agent's folder holds. */
function OwnSkillsRow({
  bot,
  own,
  unread
}: {
  bot: Bot
  own: BotOwnSkillsView | undefined
  /** They were never read, and the last try failed. */
  unread: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const name = t('settings.bots.skills.own', '{{bot}}’s own skills', { bot: bot.name })
  const folderIcon = <Folder className="size-4 text-muted-foreground" />
  if (!own) {
    return (
      <PlainRow
        icon={folderIcon}
        name={name}
        description={unread ? undefined : <ReadingSkills />}
        trailing={null}
      />
    )
  }
  const skills: ListedSkill[] = [
    ...own.skills.map((skill) => ({
      ...skill,
      id: skill.folder,
      label: loadedByLabel(skill.loadedBy, t)
    })),
    ...own.agentOnly.map((skill) => ({
      ...skill,
      id: skill.folder,
      label: loadedByLabel(skill.loadedBy, t)
    }))
  ]
  if (skills.length === 0) {
    return (
      <PlainRow
        icon={folderIcon}
        name={name}
        description={t('settings.bots.skills.ownNone', 'No skills of its own yet.')}
        trailing={
          <span className="text-xs whitespace-nowrap text-muted-foreground">{skillCount(0)}</span>
        }
      />
    )
  }
  return (
    <BotConnectorRowFrame
      icon={folderIcon}
      name={name}
      description={skillCount(skills.length)}
      status={null}
      trailing={null}
    >
      <SkillList skills={skills} />
      <FolderLine folder={own.skillsDir} hostId={bot.hostId} />
    </BotConnectorRowFrame>
  )
}

/** Settings › Bots › this bot › Skills: its own skills, then projects whose skills it loads when a chat starts. */
export function BotSkillsSection({
  bot,
  onChange
}: {
  bot: Bot
  onChange: (skillProjects: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const repos = useUserManagedRepos()
  const linked = bot.skillProjects ?? []
  const { views, ...projects } = useBotSkillProjects(bot, `linked to ${bot.id}`, linked)
  const { own, ...ownRead } = useBotOwnSkills(bot)
  const failed = projects.failed || ownRead.failed
  const failure = failed
    ? describeLoadFailure(
        projects.failed ? projects.error : ownRead.error,
        t('emptyState.settings.skillsNoun', 'skills'),
        t,
        { title: t('emptyState.settings.skillsLoadFailed', 'Couldn’t load skills') }
      )
    : null
  // A read that never answered says so in the line above the rows; one that fails again with its
  // skills on screen keeps them and says so in a toast.
  const neverRead = (projects.failed && views === null) || (ownRead.failed && own === undefined)
  // Failures remembered from an earlier visit stay quiet; both reads failing together say it once.
  const toasted = useRef([projects.error, ownRead.error])
  const sayFailedAgain = useEffectEvent(() =>
    toast.error(t('emptyState.settings.skillsLoadFailed', 'Couldn’t load skills'), {
      id: 'bot-skills-read-failed'
    })
  )
  useEffect(() => {
    const errors = [projects.error, ownRead.error]
    const fresh = errors.some((error, index) => error !== null && error !== toasted.current[index])
    toasted.current = errors
    if (fresh && !neverRead) {
      sayFailedAgain()
    }
  }, [projects.error, ownRead.error, neverRead])
  useEffect(() => {
    if (projects.error !== null) {
      console.error('[bots] linked projects’ skills failed to load', projects.error)
    }
  }, [projects.error])
  useEffect(() => {
    if (ownRead.error !== null) {
      console.error('[bots] the bot’s own skills failed to load', ownRead.error)
    }
  }, [ownRead.error])
  const retry = (): void => {
    if (projects.failed) {
      projects.retry()
    }
    if (ownRead.failed) {
      ownRead.retry()
    }
  }
  const agent = botAgentLabel(bot.agent)
  const projectSkills = linked.map((id) => views?.get(id)?.skills.length)
  const hasProjectSkills = projectSkills.some((count) => count !== undefined && count > 0)
  // A project still being read keeps the note's place, since most linked projects have skills; one
  // that couldn't be read keeps it unseen.
  const listingAgent = BOT_AGENTS_LISTING_LINKED_SKILLS.includes(bot.agent)
  const listsSkills =
    listingAgent && (hasProjectSkills || (!projects.failed && projectSkills.includes(undefined)))
  const noteHeld =
    listingAgent && !hasProjectSkills && projects.failed && projectSkills.includes(undefined)
  const noteText = (text: string): React.ReactNode =>
    hasProjectSkills ? text : <SkeletonText>{text}</SkeletonText>
  const sources = botSkillSourceNames(
    own,
    linked.flatMap((id) => repos.find((repo) => repo.id === id)?.displayName ?? [])
  )
  return (
    <section className="space-y-3">
      <SettingsSubsectionHeader
        description={
          failure && neverRead ? (
            <EmptyStateFailedLine
              title={failure.title}
              busy={projects.refreshing || ownRead.refreshing}
              onRetry={retry}
            />
          ) : own === undefined && sources.length === 0 ? (
            <SkeletonLine width={96} />
          ) : (
            namesLine(sources, intlLocale)
          )
        }
      />
      <div className="divide-y divide-settings-divider overflow-hidden rounded-settings-group bg-surface-raised shadow-surface-raised">
        {listsSkills || noteHeld ? (
          <p
            aria-hidden={noteHeld || undefined}
            className={cn(
              'flex gap-2 px-4 py-3 text-xs text-muted-foreground',
              noteHeld && 'invisible'
            )}
          >
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              <span className="font-medium text-foreground">
                {noteText(
                  t(
                    'settings.bots.skills.listedTitle',
                    '{{agent}} can’t load these skills directly.',
                    { agent }
                  )
                )}
              </span>{' '}
              {noteText(
                t(
                  'settings.bots.skills.listedBody',
                  '{{bot}} gets a list of them in its instructions and reads one when it fits. They won’t appear in its / menu.',
                  { bot: bot.name }
                )
              )}
            </span>
          </p>
        ) : null}
        {own === null ? null : <OwnSkillsRow bot={bot} own={own} unread={ownRead.failed} />}
        {linked.map((repoId) => (
          <ProjectRow
            key={repoId}
            bot={bot}
            repo={repos.find((repo) => repo.id === repoId)}
            name={repos.find((repo) => repo.id === repoId)?.displayName ?? repoId}
            view={views?.get(repoId)}
            unread={projects.failed}
            onRemove={() => onChange(linked.filter((id) => id !== repoId))}
          />
        ))}
        <LinkProjectRow bot={bot} repos={repos} linked={linked} onChange={onChange} />
      </div>
    </section>
  )
}
