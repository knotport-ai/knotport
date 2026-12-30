// Reads what a bot's scope is worked out from, as it stands now. A source that can't be read only leaves
// out what it would have said, so a look never waits on one.
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { botLinkedPlaces } from '../../../shared/bot-roster'
import { BOT_ITEM_OPEN_STATUSES } from '../../../shared/bots/bot-items'
import { botLookAround } from '../../../shared/bots/bot-look-around'
import { resolveBotLinkedRepos } from '../../../shared/bots/bot-linked-repos'
import { isChiefOfStaffBot, superagentMay } from '../../../shared/bots/chief-of-staff-policy'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeFolder, localBotHomeFilesystem } from '../bot-home'
import { readBotHomeFiles } from '../bot-preamble'
import { aboutOpenItem, type OpenItem } from '../goals/goal-open-item'
import { githubNameOf } from '../goals/goal-host-prep'
import { readOpenItems } from '../goals/goal-open-work'
import { repoOfTarget, targetLabels } from '../goals/goal-target'
import { gatherDreamSignals } from '../memory/dream-sources'
import {
  botScope,
  type BotScope,
  type ScopeHostRepo,
  type ScopePeerSources,
  type ScopeWorkspace
} from './bot-scope'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_MS = 14 * DAY_MS
const WORKSPACE_ACTIVE_MS = 7 * DAY_MS
const WORKSPACE_ROWS = 200
const OWN_ITEMS = 12
const REQUESTS = 20

async function orElse<T>(what: string, none: T, read: () => Promise<T> | T): Promise<T> {
  try {
    return await read()
  } catch (error) {
    console.warn(`[bots] a bot’s scope was worked out without its ${what}`, error)
    return none
  }
}

export async function readBotScope(
  runtime: KnotportRuntimeService,
  bot: Bot,
  now: number
): Promise<BotScope> {
  const others = runtime.bots.list().filter(({ id, paused }) => id !== bot.id && !paused)
  const [host, open, workspaces, items, requests, own] = await Promise.all([
    orElse('repositories', [], () => hostRepos(runtime)),
    readOpenItems(runtime),
    orElse('workspaces', [], () => openWorkspaces(runtime, now)),
    orElse('items', [], () => ownItems(runtime, bot)),
    orElse('requests', [], () => recentRequests(runtime, bot, now)),
    readTies(runtime, bot)
  ])
  const inHandOf = (botId: string): OpenItem[] =>
    (open?.items ?? []).filter((item) => item.botId === botId)
  // What another bot has in hand is that bot's. Only the one that coordinates them reads it.
  const coordinates = superagentMay(bot, 'bots')
  const reposOf = new Map(
    inHandOf(bot.id).map(({ uid, targets }) => [
      uid,
      targets.flatMap((target) => repoOfTarget(target) ?? [])
    ])
  )
  return botScope(
    {
      ...own,
      workspaces: workspaces.filter((row) => row.bot === bot.name),
      items: items.map(({ uid, ...item }) => ({ ...item, repos: reposOf.get(uid) ?? [] })),
      requests
    },
    await Promise.all(
      others.map(async (other): Promise<ScopePeerSources> => {
        const { memory: _memory, ...ties } = await readTies(runtime, other)
        return {
          ...ties,
          name: other.name,
          coordinates: isChiefOfStaffBot(other),
          linked: coordinates ? ties.linked : [],
          inHand: coordinates
            ? [...new Set(inHandOf(other.id).flatMap((item) => targetLabels(aboutOpenItem(item))))]
            : []
        }
      })
    ),
    host,
    workspaces.filter((row) => row.bot === undefined)
  )
}

/** What its profile says it is for. */
export const readBotSoul = (bot: Bot): Promise<string | null> =>
  localBotHomeFilesystem.readText(join(botHomeFolder(bot), 'SOUL.md'))

/** What a bot is for and openly tied to. */
async function readTies(runtime: KnotportRuntimeService, bot: Bot) {
  const [files, goals, bound] = await Promise.all([
    orElse('own files', { soul: null, memory: null }, () =>
      readBotHomeFiles(localBotHomeFilesystem, botHomeFolder(bot))
    ),
    orElse('goals', [], async () =>
      (await runtime.goals.goals(bot.id)).filter(
        // Its Look around says when it looks, not what it is about.
        ({ kind, status }) => kind !== 'default' && status === 'active'
      )
    ),
    orElse('bindings', [], () => boundRepos(runtime, bot))
  ])
  return {
    soul: files.soul,
    memory: files.memory,
    goals,
    focus: botLookAround(bot).focus,
    bound,
    linked: botLinkedPlaces(bot)
  }
}

function boundRepos(runtime: KnotportRuntimeService, bot: Bot): string[] {
  const { repos } = resolveBotLinkedRepos({
    bot,
    projects: runtime.requireStore().getProjects?.() ?? [],
    repos: runtime.listRepos()
  })
  return [
    ...repos.flatMap((repo) => githubNameOf(repo) ?? []),
    ...(bot.projectGitHubIssueRepo ? [bot.projectGitHubIssueRepo.repository] : [])
  ]
}

function hostRepos(runtime: KnotportRuntimeService): ScopeHostRepo[] {
  return runtime.listRepos().flatMap((entry) => {
    const repo = githubNameOf(entry)
    return repo ? [{ repo, names: [repo.split('/')[1]!, entry.displayName] }] : []
  })
}

/** Workspaces with an open agent that did something lately, and the bot each is under. */
async function openWorkspaces(
  runtime: KnotportRuntimeService,
  now: number
): Promise<(ScopeWorkspace & { bot: string | undefined })[]> {
  const names = new Map(runtime.listRepos().map((repo) => [repo.id, githubNameOf(repo)]))
  const { worktrees } = await runtime.getWorktreePs(WORKSPACE_ROWS)
  return worktrees.flatMap((row) =>
    row.isArchived ||
    row.botHome ||
    row.agents.length === 0 ||
    (row.lastActivityAt ?? 0) <= now - WORKSPACE_ACTIVE_MS
      ? []
      : [
          {
            id: row.worktreeId,
            repo: names.get(row.repoId) ?? null,
            title: row.displayName,
            bot: row.bot
          }
        ]
  )
}

async function ownItems(runtime: KnotportRuntimeService, bot: Bot) {
  const store = await runtime.botItems.existingStore()
  const { items } = (await store?.list({
    botId: bot.id,
    statuses: [...BOT_ITEM_OPEN_STATUSES],
    actsForAccounts: null,
    limit: OWN_ITEMS
  })) ?? { items: [] }
  return items.map(({ uid, number, title, status }) => ({ uid, number, title, status }))
}

/** What its owner asked for in its chats, and said on closing its items. */
async function recentRequests(
  runtime: KnotportRuntimeService,
  bot: Bot,
  now: number
): Promise<string[]> {
  const { signals } = await gatherDreamSignals(runtime, bot, {
    since: now - HISTORY_MS,
    through: now
  })
  return signals.slice(-REQUESTS).map(({ text }) => text)
}
