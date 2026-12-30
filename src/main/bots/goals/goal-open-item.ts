// An open item as work on something. The items file and the goals file ask the same question of one, so
// both ask it here: before a yes starts anything, and again in the write that makes or starts its item.
import type { BotItemLinkInput } from '../bot-items-input'
import { keptLink } from './goal-link'
import {
  twoFailures,
  workKindOf,
  workKinship,
  type Kinship,
  type Sighting,
  type Work
} from './goal-same-work'
import {
  isCiTarget,
  isOneThing,
  isWholeRunPage,
  targetOfItemLink,
  targetOfLink
} from './goal-target'

/** An item still open, of any bot, and what its links are about. */
export type OpenItem = {
  uid: string
  number: number
  botId: string
  title: string
  /** What they open. */
  targets: readonly string[]
  /** Of the runs among them, the failure each is known to show. */
  shows?: Readonly<Record<string, Sighting>>
}

/** What the items file said, which can't be read in the same write as the goals. `mark` is how far the
 *  goals file had counted its starts when that read began. */
export type OpenItems = { mark: number; items: readonly OpenItem[] }

/** What work is about, wherever that is looked for. */
export type WorkAbout = Work & {
  target: string | null
  /** What its own addresses open, and every other run known to show the same failure in the same days. A
   *  run is one failure's only once GitHub said so, and always itself. */
  pages: readonly string[]
  seenAt: number
}

/** An item says what kind of work it is only by its title, and it is whoever has it that does it. */
export const workOfTitle = (title: string): Work => ({
  title,
  actionKind: 'suggest',
  workKind: workKindOf('suggest', title),
  assigneeBotId: null
})

/** What each of these addresses opens, for the ones that open one thing. */
export const pagesOf = (links: readonly string[]): string[] =>
  links.map(targetOfLink).filter(isOneThing)

/** Whether an open item is on what this is about: the same thing, and in the same days where that is a
 *  failure, or on a page of it. A run's own address is no such page once both are known to be of two
 *  failures: it was run again in between. */
export function isOnThis(
  item: Pick<OpenItem, 'targets' | 'shows'>,
  { target, pages, seenAt }: Pick<WorkAbout, 'target' | 'pages' | 'seenAt'>
): boolean {
  const about = { scopeKey: target, seenAt }
  return item.targets.some((page) => {
    const shown = item.shows?.[page]
    const other = shown !== undefined && twoFailures(shown, about)
    return (
      (shown !== undefined && isCiTarget(target) && !other) ||
      ((page === target || pages.includes(page)) && !(other && isWholeRunPage(page)))
    )
  })
}

/** An item as it was when it was made or started for something: a run it is there for shows what was read of it
 *  then, whatever it shows since it was run again. */
export const asStartedFor = (
  item: OpenItem,
  { scopeKey, seenAt, links }: Sighting & { links: readonly string[] }
): OpenItem =>
  isCiTarget(scopeKey)
    ? {
        ...item,
        shows: {
          ...item.shows,
          ...Object.fromEntries(
            pagesOf(links)
              .filter(isWholeRunPage)
              .map((page) => [page, { scopeKey, seenAt }])
          )
        }
      }
    : item

/** What an open item is about, for whoever only reads it: a run it links to is there for the failure it
 *  shows, too. */
export const aboutOpenItem = ({ targets, shows = {} }: OpenItem): string[] => [
  ...new Set([...targets, ...Object.values(shows).flatMap(({ scopeKey }) => scopeKey ?? [])])
]

/** Whether an open item already does this, by what its title says. */
export const kinshipOfItem = (item: OpenItem, about: WorkAbout): Kinship =>
  isOnThis(item, about) ? workKinship(about, workOfTitle(item.title), about.target) : 'apart'

/** What an item's own links are about. */
export const itemTargets = (links: readonly { kind: string; ref: string }[]): string[] => [
  ...new Set(links.map(targetOfItemLink).filter(isOneThing))
]

/** A proposal's links as its item holds them, so the item is found again by what it is about. The item's bot
 *  reads them all, so what only another bot saw is not among them. */
export function itemLinksOf({
  links: urls,
  othersLinks,
  linksWeak
}: {
  links: readonly string[]
  othersLinks: readonly string[]
  linksWeak: boolean
}): BotItemLinkInput[] {
  const own = linksWeak ? [] : urls.filter((url) => !othersLinks.includes(url))
  const links = own.flatMap((url): BotItemLinkInput[] => {
    const kept = keptLink(url)
    const pull = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(kept ?? '')
    return kept === null
      ? []
      : [pull ? { kind: 'pr', ref: `${pull[1]}#${pull[2]}` } : { kind: 'url', ref: kept }]
  })
  return [...new Map(links.map((link) => [`${link.kind} ${link.ref}`, link])).values()]
}
