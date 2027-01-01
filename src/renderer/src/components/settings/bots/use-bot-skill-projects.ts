import { useCallback, useMemo } from 'react'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { translate } from '@/i18n/i18n'
import { callBotRpc, type BotOnHost, type BotRef } from '@/lib/bot-hosts'
import type {
  BotOwnSkillsView,
  BotSkillProjectView
} from '../../../../../shared/bots/bot-skill-projects'

export const projectViews = createAsyncCache<BotSkillProjectView[]>()
export const ownSkills = createAsyncCache<BotOwnSkillsView | null>()

/** The projects' skills as the bot's host reads them: its projects are that host's. */
export function scanBotSkillProjects(
  bot: BotOnHost,
  repoIds: readonly string[]
): Promise<BotSkillProjectView[]> {
  return callBotRpc<{ projects: BotSkillProjectView[] }>(bot, 'bots.skillProjects.scan', {
    repoIds
  }).then((answer) => answer.projects)
}

/** Logs why a read failed, once, as it ends; the screen says it in the person's words. */
function logFailure(line: string): (error: unknown) => never {
  return (error) => {
    console.error(line, error)
    throw error
  }
}

/** `views` is null until this host's first read of the list lands. */
export type BotSkillProjectsRead = {
  views: Map<string, BotSkillProjectView> | null
  /** The latest read failed; what was read before stands. */
  failed: boolean
  /** Why it failed, for the failed state's Details. */
  error: unknown
  /** A read asked for again is on its way. */
  refreshing: boolean
  retry: () => void
}

/** The projects' skills, read again whenever `repoIds` changes. What was read before stands meanwhile,
 *  and the new answer replaces it whole, so a project taken off the list leaves nothing behind. */
export function useBotSkillProjects(
  bot: BotOnHost,
  /** Which list of projects this is, such as one bot's. Two lists on one host don't share answers. */
  list: string,
  repoIds: readonly string[]
): BotSkillProjectsRead {
  const { hostId } = bot
  const wanted = repoIds.join('\n')
  const { data, error, refreshing, refresh } = useCachedAsync(
    projectViews,
    { host: hostId, key: list },
    useCallback(
      () =>
        scanBotSkillProjects({ hostId }, wanted ? wanted.split('\n') : []).catch(
          logFailure(`[bots] skills of the projects (${list}) failed to load`)
        ),
      [hostId, list, wanted]
    ),
    { revision: wanted }
  )
  const views = useMemo(
    () => (data ? new Map(data.map((project) => [project.repoId, project])) : null),
    [data]
  )
  return { views, failed: error !== null, error, refreshing, retry: refresh }
}

/** The bot's own skills as its host reads them, read again when its agent changes; `own` is undefined
 *  until the first read lands, null from a host too old to send them. */
export function useBotOwnSkills(bot: BotRef & { agent: string }): {
  own: BotOwnSkillsView | null | undefined
  /** The latest read failed; what was read before stands. */
  failed: boolean
  /** Why it failed, for the failed state's Details. */
  error: unknown
  /** A read asked for again is on its way. */
  refreshing: boolean
  retry: () => void
} {
  const { hostId, id, agent } = bot
  const { data, error, refreshing, refresh } = useCachedAsync(
    ownSkills,
    { host: hostId, key: `${id}\n${agent}` },
    useCallback(
      () =>
        callBotRpc<{ own?: BotOwnSkillsView }>({ hostId }, 'bots.skillProjects.scan', {
          repoIds: [],
          botId: id
        })
          .then((answer) => answer.own ?? null)
          .catch(logFailure('[bots] the bot’s own skills failed to load')),
      [hostId, id]
    )
  )
  return { own: data, failed: error !== null, error, refreshing, retry: refresh }
}

/** What a bot loads skills from, as a names line lists it: its own skills, when it has any, then its projects. */
export function botSkillSourceNames(
  own: BotOwnSkillsView | null | undefined,
  projectNames: readonly string[]
): string[] {
  const hasOwn = own ? own.skills.length + own.agentOnly.length > 0 : false
  return [
    ...(hasOwn ? [translate('settings.bots.skills.ownShort', 'Own skills')] : []),
    ...projectNames
  ]
}
