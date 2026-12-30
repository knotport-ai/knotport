// What every bot on this computer has open, by what each item's links are about.
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { CiTargets, type CiSightings } from './goal-ci-target'
import { itemTargets, type OpenItem, type OpenItems, type WorkAbout } from './goal-open-item'
import { isWholeRunPage, targetOfItemLink } from './goal-target'

const readers = new WeakMap<object, CiTargets>()

/** One reader per host, so a run is read once. */
function ciTargets(runtime: KnotportRuntimeService): CiTargets {
  const reader = readers.get(runtime) ?? new CiTargets()
  readers.set(runtime, reader)
  return reader
}

/** By link, the failure behind each Actions run among these, asked of GitHub where it is not known yet. */
export const ciTargetsOf = (
  runtime: KnotportRuntimeService,
  links: readonly string[]
): Promise<CiSightings> => ciTargets(runtime).of(links)

/** Work with every other run known by now to show the same failure, and without the address of one that shows
 *  another by now. That is all the items file can go by: it has the addresses of runs, and not what each of
 *  them shows. */
export const withKnownRuns = (runtime: KnotportRuntimeService, about: WorkAbout): WorkAbout => {
  const { same, other } = ciTargets(runtime).showing({
    scopeKey: about.target,
    seenAt: about.seenAt
  })
  const own = about.pages.filter((page) => !(isWholeRunPage(page) && other.includes(page)))
  return { ...about, pages: [...new Set([...own, ...same])] }
}

/** Every open item that is the owner's, of every bot. Null when they could not be read: a yes then waits,
 *  since nothing says whether it would start something twice. An answer goes by the runs already known,
 *  and never waits on GitHub: only a draft and the background minute `ask` it about more. */
export async function readOpenItems(
  runtime: KnotportRuntimeService,
  { ask = false }: { ask?: boolean } = {}
): Promise<OpenItems | null> {
  try {
    // Before the read, so a yes given while it goes on is never taken for one this already shows.
    const mark = await runtime.goals.startMark()
    const store = await runtime.botItems.existingStore()
    const rows = store ? await store.openLinks({ actsForAccounts: null }) : []
    const runs = rows.flatMap(({ links }) => links.map(({ ref }) => ref))
    const sightings = ask ? await ciTargetsOf(runtime, runs) : ciTargets(runtime).already(runs)
    return { mark, items: rows.map((row) => openItem(row, sightings)) }
  } catch (error) {
    console.warn('[goals] the open items could not be read', error)
    return null
  }
}

function openItem(
  {
    links,
    ...item
  }: Omit<OpenItem, 'targets' | 'shows'> & {
    links: readonly { kind: string; ref: string }[]
  },
  sightings: CiSightings
): OpenItem {
  const shows = links.flatMap((link) => {
    const page = targetOfItemLink(link)
    const shown = sightings[link.ref]
    return page && shown ? [[page, { scopeKey: shown.key, seenAt: shown.at }] as const] : []
  })
  return { ...item, targets: itemTargets(links), shows: Object.fromEntries(shows) }
}
