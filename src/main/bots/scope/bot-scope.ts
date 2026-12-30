// What a bot looks after, worked out each time from what it is now: its SOUL.md, its goals, its MEMORY.md,
// what its owner bound to it, and its own items, workspaces and requests. Nothing here is a setting. A bot
// whose memory turns to a repository reads that one from then on, and no list says what it may never read.
// Pure: `bot-scope-host.ts` reads the sources.
import type { Goal } from '../../../shared/bots/bot-goals'
import type { BotItemStatus } from '../../../shared/bots/bot-items'
import { soulSpecialty } from '../../../shared/bot-roster'

/** What ties a repository to a bot, the surest first. */
export const SCOPE_GROUNDS = [
  'bound',
  'goals',
  'profile',
  'memory',
  'workspaces',
  'items',
  'requests'
] as const
export type ScopeGround = (typeof SCOPE_GROUNDS)[number]

/** What the bot itself is about. The others only show where it has been, which may be in passing. */
const OWN_GROUNDS: ReadonlySet<ScopeGround> = new Set(['bound', 'goals', 'profile', 'memory'])

/** A repository added to this computer: `owner/repo`, and what people call it. */
export type ScopeHostRepo = { repo: string; names: readonly string[] }

export type ScopeWorkspace = { id: string; repo: string | null; title: string }
export type ScopeItem = { number: number; title: string; status: BotItemStatus; repos: string[] }

/** One bot's own sources, as they read now. */
export type ScopeSources = {
  soul: string | null
  memory: string | null
  goals: readonly Pick<Goal, 'title' | 'intent' | 'scope'>[]
  /** What its owner told its Look around to look for; empty when they left that to it. */
  focus: string
  /** Repositories its owner bound to it. */
  bound: readonly string[]
  linked: readonly string[]
  workspaces: readonly ScopeWorkspace[]
  items: readonly ScopeItem[]
  /** What its owner asked it lately, oldest first. */
  requests: readonly string[]
}

/** Another bot here, by what may be known of it: its purpose and what it is openly tied to, never its
 *  memory, its chats or what its items say. */
export type ScopePeerSources = Pick<
  ScopeSources,
  'soul' | 'goals' | 'focus' | 'bound' | 'linked'
> & {
  name: string
  coordinates: boolean
  /** What its open items are about, as a person reads it: "acme/api#12". Only for a bot that coordinates
   *  the others, as are its places. */
  inHand: readonly string[]
}

export type ScopeRepo = {
  repo: string
  grounds: ScopeGround[]
  /** Other bots that look after it. */
  others: string[]
}
export type ScopePeer = Pick<ScopePeerSources, 'name' | 'coordinates' | 'linked' | 'inHand'> & {
  purpose: string | null
  repos: string[]
}

export type BotScope = Pick<ScopeSources, 'linked' | 'requests'> & {
  purpose: string | null
  goals: { title: string; intent: string }[]
  repos: ScopeRepo[]
  workspaces: ScopeWorkspace[]
  /** Open workspaces no bot has, in repositories this one is about. */
  unclaimed: ScopeWorkspace[]
  items: Omit<ScopeItem, 'repos'>[]
  peers: ScopePeer[]
}

/** Only Latin letters part one name from another: text without spaces between words names one too. */
const WORD = '[\\w-]'
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const says = (text: string, name: string): boolean =>
  new RegExp(`(?<!${WORD}|[/.])${escaped(name)}(?!${WORD}|/)`, 'iu').test(text)

/** Shorter names are too often a word of their own. */
const MIN_NAME = 3

/** Repositories a text names in full: one this computer has, or any by its address or with a number. */
function namedInFull(text: string, host: readonly ScopeHostRepo[]): string[] {
  const addressed = [
    ...text.matchAll(/github\.com[/:]([\w.-]+\/[\w.-]*[\w-])/gi),
    ...text.matchAll(/(?<![\w./-])([\w-][\w.-]*\/[\w.-]*[\w-])#\d+/g)
  ].map(([, repo]) => repo!.toLowerCase().replace(/\.git$/, ''))
  return [...addressed, ...host.flatMap(({ repo }) => (says(text, repo) ? [repo] : []))]
}

/** Repositories a text calls only by their name, such as "the api one". */
const namedShortly = (text: string, host: readonly ScopeHostRepo[]): string[] =>
  host.flatMap(({ repo, names }) =>
    names.some((name) => name.length >= MIN_NAME && says(text, name)) ? [repo] : []
  )

/** The repositories a bot's purpose, goals and bindings tie it to. */
function tiedTo(
  { soul, goals, focus, bound }: Pick<ScopeSources, 'soul' | 'goals' | 'focus' | 'bound'>,
  host: readonly ScopeHostRepo[]
): Map<string, ScopeGround[]> {
  const about = [...goals.flatMap(({ title, intent }) => [title, intent]), focus].join('\n')
  return gather([
    ['bound', bound],
    [
      'goals',
      [
        ...goals.flatMap(({ scope }) => scope.repos),
        ...namedInFull(about, host),
        ...namedShortly(about, host)
      ]
    ],
    ['profile', [...namedInFull(soul ?? '', host), ...namedShortly(soul ?? '', host)]]
  ])
}

function gather(
  found: readonly (readonly [ScopeGround, readonly string[]])[]
): Map<string, ScopeGround[]> {
  const grounds = new Map<string, ScopeGround[]>()
  for (const [ground, repos] of found) {
    for (const repo of new Set(repos.map((name) => name.toLowerCase()))) {
      grounds.set(repo, [...(grounds.get(repo) ?? []), ground])
    }
  }
  return grounds
}

export function botScope(
  own: ScopeSources,
  peers: readonly ScopePeerSources[],
  host: readonly ScopeHostRepo[],
  /** Open workspaces no bot has. */
  open: readonly ScopeWorkspace[] = []
): BotScope {
  const others = peers.map((peer) => ({ ...peer, repos: [...tiedTo(peer, host).keys()] }))
  // A coordinator is tied to everything, so it takes no repository from a bot that has it.
  const lookedAfterBy = (repo: string): string[] =>
    others
      .filter(({ coordinates, repos }) => !coordinates && repos.includes(repo))
      .map(({ name }) => name)
  const memory = own.memory ?? ''
  const grounds = gather([
    ...[...tiedTo(own, host)].flatMap(([repo, found]) =>
      found.map((ground) => [ground, [repo]] as const)
    ),
    [
      'memory',
      [
        ...namedInFull(memory, host),
        // Its name alone may be said in passing, so another bot's repository takes more than that.
        ...namedShortly(memory, host).filter((repo) => lookedAfterBy(repo).length === 0)
      ]
    ],
    ['workspaces', own.workspaces.flatMap(({ repo }) => repo ?? [])],
    ['items', own.items.flatMap(({ repos }) => repos)],
    ['requests', own.requests.flatMap((text) => namedInFull(text, host))]
  ])
  const repos = [...grounds]
    .map(([repo, found]) => ({ repo, grounds: found, others: lookedAfterBy(repo) }))
    // Having once been asked about what another bot looks after does not make it this one's.
    .filter((entry) => entry.others.length === 0 || entry.grounds.some((g) => OWN_GROUNDS.has(g)))
    .toSorted((a, b) => surest(a) - surest(b) || (a.repo < b.repo ? -1 : 1))
  const about = new Set(
    repos.flatMap((entry) =>
      entry.others.length === 0 && entry.grounds.some((g) => OWN_GROUNDS.has(g)) ? entry.repo : []
    )
  )
  return {
    purpose: soulSpecialty(own.soul),
    goals: own.goals.map(({ title, intent }) => ({ title, intent })),
    repos,
    linked: own.linked,
    workspaces: [...own.workspaces],
    unclaimed: open.filter(({ repo }) => repo !== null && about.has(repo)),
    items: own.items.map(({ repos: _repos, ...item }) => item),
    requests: own.requests,
    peers: others.map(({ soul, name, coordinates, linked, inHand, repos: tied }) => ({
      name,
      coordinates,
      linked,
      inHand,
      purpose: soulSpecialty(soul),
      repos: tied
    }))
  }
}

const surest = ({ grounds }: ScopeRepo): number =>
  Math.min(...grounds.map((ground) => SCOPE_GROUNDS.indexOf(ground)))
