// The one reader of this host's Request access asks, and the host's store of them: it tells the owner of
// new ones through the bot owner notice, serves bots.access.list from its last read, and tells windows and phones, through
// botsChanged, to re-read that. The cloud lists requests per account; each host announces only its own
// bots', and keeps on disk how far it has announced.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accessRequestPerson, botAccessRequestNoticeId } from '../../shared/bots/bot-access-request'
import { botHasConnector } from '../../shared/bot-types'
import type { ConnectorAccessRequest } from '../../shared/connector-bot-access-contract'
import type { BotSlackResult } from '../../shared/connector-bot-slack-contract'
import { CONNECTOR_SOURCE_NAMES } from '../../shared/connectors/external-conversation-link'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { listHostAccessRequests, type BotAccessHostDeps } from './bot-access-host'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import type { BotOwnerNoticeDeps } from './bot-could-not-finish'
import { botOwnerNoticeText } from './bot-owner-notice-copy'

export const BOT_ACCESS_WATCH_INTERVAL_MS = 5 * 60_000

const SEEN_FILE = 'bot-access-requests-seen.json'

// Cloud servers' clocks can disagree, so a request may be saved after a newer-stamped one was read.
export const BOT_ACCESS_LOOKBACK_MS = 5 * 60_000
// Far above the cloud's newest-100 list within a lookback; a record past it is not one this host wrote.
const MAX_RECENT = 500
const MAX_REQUEST_ID_LENGTH = 128

/**
 * How far this host has announced: the newest createdAt it announced, and each id it announced within
 * the lookback before that, with its createdAt. Anything older than the lookback is old, so a request
 * that leaves the cloud's capped list and comes back is never new again, and the record stays small.
 * `owed`: those among them whose notice has not gone out, nor waits on disk to.
 */
export type BotAccessSeen = {
  through: number
  recent: [requestId: string, createdAt: number][]
  owed?: string[]
}

export type BotAccessSeenStore = {
  /** Null before the first read on this profile, or when the record is unreadable. */
  read(): BotAccessSeen | null
  write(seen: BotAccessSeen): void
}

export type BotAccessWatchDeps = BotAccessHostDeps & {
  botsEnabled: () => boolean
  /** The bots' owner notice; windows toast requests themselves. */
  notify: BotOwnerNoticeDeps['notify']
  /** The waiting list changed; windows and phones showing it re-read it. */
  changed: () => void
  /** Requests for which this is true were answered or are gone, so nothing tells of them any more. */
  settled: (isSettled: (requestId: string) => boolean) => void
  seen: BotAccessSeenStore
  now: () => number
}

function requestNotice(
  request: ConnectorAccessRequest,
  botName: string,
  folderWorkspaceId: string,
  chatSessionId: string | null
): OwnerNotice {
  const id = botAccessRequestNoticeId(request.requestId)
  return {
    id,
    // One whose push failed is tried again with the next read.
    tryOf: id,
    title: botOwnerNoticeText('accessAsked', {
      person: accessRequestPerson(request),
      bot: botName
    }),
    body: [CONNECTOR_SOURCE_NAMES[request.source], request.workspaceName]
      .filter(Boolean)
      .join(' · '),
    // A phone's tap opens the bot's Home Chat and the request's decision there.
    worktreeId: folderWorkspaceKey(folderWorkspaceId),
    ...(chatSessionId ? { paneKey: chatPaneKey(chatSessionId) } : {}),
    desktop: false,
    attention: { category: 'approvals', deadlineAt: request.expiresAt }
  }
}

function isNew(request: ConnectorAccessRequest, seen: BotAccessSeen): boolean {
  return (
    seen.owed?.includes(request.requestId) === true ||
    (request.createdAt > seen.through - BOT_ACCESS_LOOKBACK_MS &&
      !seen.recent.some(([id]) => id === request.requestId))
  )
}

/**
 * Moves the mark to the newest of `requests` and keeps only ids inside the lookback from it. A stamp
 * past the host's clock moves the mark no further than the lookback, so a bad one can't hide what follows.
 */
function advance(
  seen: BotAccessSeen,
  requests: readonly ConnectorAccessRequest[],
  now: number
): BotAccessSeen {
  let through = seen.through
  for (const request of requests) {
    through = Math.max(through, Math.min(request.createdAt, now + BOT_ACCESS_LOOKBACK_MS))
  }
  const known = new Map<string, number>([
    ...seen.recent,
    ...requests.map((request): [string, number] => [request.requestId, request.createdAt])
  ])
  return {
    through,
    recent: [...known]
      .filter(([, createdAt]) => createdAt > through - BOT_ACCESS_LOOKBACK_MS)
      .sort(([, a], [, b]) => b - a)
      .slice(0, MAX_RECENT)
  }
}

/** A mark this host could have written: a whole epoch time, not past its own clock's lookback. */
function plausible(seen: BotAccessSeen | null, now: number): BotAccessSeen | null {
  return seen && Number.isSafeInteger(seen.through) && seen.through <= now + BOT_ACCESS_LOOKBACK_MS
    ? seen
    : null
}

function uniqueById(requests: readonly ConnectorAccessRequest[]): ConnectorAccessRequest[] {
  const ids = new Set<string>()
  return requests.filter((request) => !ids.has(request.requestId) && ids.add(request.requestId))
}

/**
 * Reads are serialized. The mark moves past fresh requests before anything is sent, and says whose notice
 * is still owed. Each is taken off once its notice went out or waits on disk, so a crash or a push nobody
 * took announces it again rather than never. A failed save keeps the mark in memory and is retried on the
 * next read; only a restart while saves keep failing loses it, which announces each of those once more.
 */
export type BotAccessRequestWatch = ReturnType<typeof createBotAccessRequestWatch>

export function createBotAccessRequestWatch(deps: BotAccessWatchDeps) {
  // The cloud's last answer: its list, or signed out. A failed one keeps the list before it.
  let last: BotSlackResult<ConnectorAccessRequest[]> | null = null
  // How often the cloud was asked, and up to which of these times `last` knows better.
  let asked = 0
  let known = 0
  let seen: BotAccessSeen | null = null
  let unsaved = false
  let running: Promise<void> | null = null
  // The ids last listed, so a read that finds the same list tells no one.
  let listedIds = ''

  const tellIfChanged = (requests: readonly ConnectorAccessRequest[]): void => {
    const ids = requests
      .map((request) => request.requestId)
      .sort()
      .join('\n')
    if (ids !== listedIds) {
      listedIds = ids
      deps.changed()
    }
  }

  const save = (): void => {
    if (!seen) {
      return
    }
    try {
      deps.seen.write(seen)
      unsaved = false
    } catch (error) {
      unsaved = true
      console.warn('[bots] could not save which access requests were announced', error)
    }
  }

  /** Requests come from a connector's people, so a host without a bot on one has none to read. */
  const canHaveAny = (): boolean => deps.botsEnabled() && deps.bots().some(botHasConnector)

  /** What waits now, by the cloud. When it was asked again since, or a request was answered here, that
   *  counts instead of an answer that only comes now. */
  const ask = async (): Promise<BotSlackResult<ConnectorAccessRequest[]>> => {
    const time = ++asked
    const listed = await listHostAccessRequests(deps)
    if (time <= known && last) {
      return last
    }
    if (listed.ok || listed.error === 'signed_out' || !last) {
      known = time
      last = listed
    }
    if (listed.ok) {
      tellIfChanged(listed.value)
      // Only a list that was read says so: signed out, or with bots off, they may well still wait.
      deps.settled((id) => !listed.value.some(({ requestId }) => requestId === id))
    } else if (listed.error === 'signed_out') {
      // Another account's requests must not stay actionable here.
      tellIfChanged([])
    }
    return listed
  }

  const read = async (): Promise<void> => {
    if (!canHaveAny()) {
      // Requests read while a connector was on aren't actionable without one.
      if (last) {
        last = null
        tellIfChanged([])
      }
      return
    }
    const listed = await ask()
    if (!listed.ok) {
      return
    }
    const now = deps.now()
    const firstRead = seen === null
    const before = seen ?? plausible(deps.seen.read(), now)
    // The first read on a profile, or after an implausible record, only marks what waits: no backlog.
    const announce = before !== null
    const listedOnce = uniqueById(listed.value)
    const fresh = before ? listedOnce.filter((request) => isNew(request, before)) : listedOnce
    const bots = deps.bots()
    const notices = (announce ? fresh : []).flatMap((request) => {
      const bot = bots.find((entry) => entry.id === request.botId)
      return bot
        ? {
            requestId: request.requestId,
            notice: requestNotice(request, bot.name, bot.folderWorkspaceId, bot.chatSessionId)
          }
        : []
    })
    const owed = notices.map(({ requestId }) => requestId)
    seen = { ...advance(before ?? { through: 0, recent: [] }, fresh, now), owed }
    if (fresh.length > 0 || unsaved || firstRead) {
      save()
    }
    const told = await Promise.all(notices.map(({ notice }) => tell(notice)))
    if (seen && told.includes(true)) {
      seen = { ...seen, owed: owed.filter((_, index) => !told[index]) }
      save()
    }
  }

  /** Whether the owner has it, or will: it went out, waits on disk, or there is nobody to send it to. */
  const tell = async (notice: OwnerNotice): Promise<boolean> => {
    try {
      return (await deps.notify(notice)) !== 'failed'
    } catch (error) {
      console.warn('[bots] could not announce an access request', error)
      return false
    }
  }

  /** One read at a time; a read asked for while one runs joins it. */
  const tick = (): Promise<void> => {
    running ??= read()
      .catch((error: unknown) => {
        console.warn('[bots] could not check access requests', error)
      })
      .finally(() => {
        running = null
      })
    return running
  }

  return {
    tick,
    /** Asks the cloud anew what still waits, for a request the owner is about to be told of. It joins no
     *  read, which may be waiting for a push to be taken, and leaves what is new to the next one. False:
     *  the cloud could not say. */
    check: async (): Promise<boolean> => {
      try {
        return !canHaveAny() || (await ask()).ok
      } catch {
        return false
      }
    },
    /** Drops an answered request from the store at once, then reads the cloud after any running read. */
    answered: (requestId: string): Promise<void> => {
      if (last?.ok) {
        known = asked
        last = { ok: true, value: last.value.filter((request) => request.requestId !== requestId) }
        tellIfChanged(last.value)
      }
      deps.settled((id) => id === requestId)
      return (running ?? Promise.resolve()).then(tick)
    },
    /** The last read's answer; the cloud is read only before there is one. */
    list: async (): Promise<BotSlackResult<ConnectorAccessRequest[]>> => {
      if (!last) {
        await tick()
      }
      if (last) {
        return last
      }
      // No bot on a connector: no request can be this host's, so the cloud isn't asked.
      if (!deps.bots().some(botHasConnector)) {
        return { ok: true, value: [] }
      }
      // Bots off: the watch doesn't read, so this asks the cloud itself.
      return listHostAccessRequests(deps)
    },
    /** Whether a request still waits, as far as the last read could tell. */
    waits: (requestId: string): boolean =>
      !last?.ok || last.value.some((request) => request.requestId === requestId),
    /** Cached pending request count from the last successful read; never triggers a cloud fetch. */
    cachedPendingCount: (): number => (last?.ok ? last.value.length : 0),
    /** Reads now, then on the interval; stops with the returned function. */
    start: (): (() => void) => {
      void tick()
      const timer = setInterval(() => void tick(), BOT_ACCESS_WATCH_INTERVAL_MS)
      timer.unref?.()
      return () => clearInterval(timer)
    }
  }
}

export function botAccessSeenFile(userDataPath: string): BotAccessSeenStore {
  const path = join(userDataPath, SEEN_FILE)
  return {
    read: () => {
      if (!existsSync(path)) {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
        if (typeof parsed !== 'object' || parsed === null || !('through' in parsed)) {
          return null
        }
        const { through } = parsed
        const recent = 'recent' in parsed ? parsed.recent : null
        if (typeof through !== 'number' || !Array.isArray(recent) || recent.length > MAX_RECENT) {
          return null
        }
        const entries = recent.flatMap((entry: unknown): [string, number][] =>
          Array.isArray(entry) &&
          typeof entry[0] === 'string' &&
          entry[0].length <= MAX_REQUEST_ID_LENGTH &&
          typeof entry[1] === 'number'
            ? [[entry[0], entry[1]]]
            : []
        )
        const owed: readonly unknown[] =
          'owed' in parsed && Array.isArray(parsed.owed) ? parsed.owed : []
        const ids = owed.filter((id) => typeof id === 'string').slice(0, MAX_RECENT)
        // One bad entry means this host didn't write it.
        return entries.length === recent.length ? { through, recent: entries, owed: ids } : null
      } catch {
        // Unreadable: announce nothing old again; the next read marks what waits.
        return null
      }
    },
    write: (seen) => writeFileAtomically(path, JSON.stringify(seen), { mode: 0o600 })
  }
}
