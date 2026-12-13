// Owner-local persistence for pre-execution trust of external requesters per Bot.
// Stored under the active profile's userData directory so trust survives restarts without
// ever crossing the cloud server or leaving the Bot owner's desktop.
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'

const TRUST_STORE_FILE_NAME = 'bot-trusted-requesters.json'

type TrustStoreFilePayload = {
  version: 1
  bots: Record<string, string[]>
}

export type NonOwnerTrustStore = {
  isTrusted(botId: string, requesterAccountId: string): boolean
  trust(botId: string, requesterAccountId: string): Promise<void>
  revoke(botId: string, requesterAccountId: string): Promise<void>
  listTrusted(botId: string): string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeId(value: string): string {
  return value.trim()
}

function parseTrustFile(rawText: string): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed) || !isRecord(parsed.bots)) {
      return map
    }
    for (const [botId, accounts] of Object.entries(parsed.bots)) {
      const cleanBotId = normalizeId(botId)
      if (!cleanBotId || !Array.isArray(accounts)) {
        continue
      }
      const set = new Set<string>()
      for (const accountId of accounts) {
        if (typeof accountId === 'string') {
          const cleanAccount = normalizeId(accountId)
          if (cleanAccount) {
            set.add(cleanAccount)
          }
        }
      }
      if (set.size > 0) {
        map.set(cleanBotId, set)
      }
    }
  } catch {
    return new Map()
  }
  return map
}

function serializeTrustMap(map: ReadonlyMap<string, ReadonlySet<string>>): TrustStoreFilePayload {
  const bots: Record<string, string[]> = {}
  for (const [botId, accounts] of [...map.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (accounts.size > 0) {
      bots[botId] = [...accounts].sort()
    }
  }
  return { version: 1, bots }
}

export function getNonOwnerTrustStoreFilePath(profileUserDataDir?: string): string {
  const baseDir = profileUserDataDir ?? getProfileUserDataPath()
  return join(baseDir, TRUST_STORE_FILE_NAME)
}

export class FileNonOwnerTrustStore implements NonOwnerTrustStore {
  private loadedPath: string | null = null
  private cache = new Map<string, Set<string>>()
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly resolveFilePath: () => string = getNonOwnerTrustStoreFilePath) {}

  private ensureLoaded(): { filePath: string; cache: Map<string, Set<string>> } {
    const filePath = this.resolveFilePath()
    if (this.loadedPath !== filePath) {
      this.loadedPath = filePath
      try {
        const raw = readFileSync(filePath, 'utf8')
        this.cache = parseTrustFile(raw)
      } catch {
        this.cache = new Map()
      }
    }
    return { filePath, cache: this.cache }
  }

  private persist(filePath: string, snapshot: TrustStoreFilePayload): Promise<void> {
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`
    const run = async (): Promise<void> => {
      await mkdir(dirname(filePath), { recursive: true })
      const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`
      await writeFile(tempPath, serialized, 'utf8')
      await rename(tempPath, filePath)
    }
    const next = this.writeQueue.then(run, run)
    this.writeQueue = next.catch(() => undefined)
    return next
  }

  isTrusted(botId: string, requesterAccountId: string): boolean {
    const cleanBot = normalizeId(botId)
    const cleanRequester = normalizeId(requesterAccountId)
    if (!cleanBot || !cleanRequester) {
      return false
    }
    const { cache } = this.ensureLoaded()
    return cache.get(cleanBot)?.has(cleanRequester) ?? false
  }

  async trust(botId: string, requesterAccountId: string): Promise<void> {
    const cleanBot = normalizeId(botId)
    const cleanRequester = normalizeId(requesterAccountId)
    if (!cleanBot || !cleanRequester) {
      return
    }
    const { filePath, cache } = this.ensureLoaded()
    let set = cache.get(cleanBot)
    if (!set) {
      set = new Set<string>()
      cache.set(cleanBot, set)
    }
    if (set.has(cleanRequester)) {
      return
    }
    set.add(cleanRequester)
    await this.persist(filePath, serializeTrustMap(cache))
  }

  async revoke(botId: string, requesterAccountId: string): Promise<void> {
    const cleanBot = normalizeId(botId)
    const cleanRequester = normalizeId(requesterAccountId)
    if (!cleanBot || !cleanRequester) {
      return
    }
    const { filePath, cache } = this.ensureLoaded()
    const set = cache.get(cleanBot)
    if (!set || !set.delete(cleanRequester)) {
      return
    }
    if (set.size === 0) {
      cache.delete(cleanBot)
    }
    await this.persist(filePath, serializeTrustMap(cache))
  }

  listTrusted(botId: string): string[] {
    const cleanBot = normalizeId(botId)
    if (!cleanBot) {
      return []
    }
    const { cache } = this.ensureLoaded()
    const set = cache.get(cleanBot)
    return set ? [...set].sort() : []
  }
}

export function createInMemoryNonOwnerTrustStore(
  initial?: Record<string, readonly string[]>
): NonOwnerTrustStore {
  const map = new Map<string, Set<string>>()
  if (initial) {
    for (const [botId, accounts] of Object.entries(initial)) {
      const cleanBot = normalizeId(botId)
      if (!cleanBot) {
        continue
      }
      const set = new Set(accounts.map(normalizeId).filter(Boolean))
      if (set.size > 0) {
        map.set(cleanBot, set)
      }
    }
  }
  return {
    isTrusted(botId, requesterAccountId) {
      return map.get(normalizeId(botId))?.has(normalizeId(requesterAccountId)) ?? false
    },
    async trust(botId, requesterAccountId) {
      const cleanBot = normalizeId(botId)
      const cleanRequester = normalizeId(requesterAccountId)
      if (!cleanBot || !cleanRequester) {
        return
      }
      let set = map.get(cleanBot)
      if (!set) {
        set = new Set()
        map.set(cleanBot, set)
      }
      set.add(cleanRequester)
    },
    async revoke(botId, requesterAccountId) {
      const cleanBot = normalizeId(botId)
      const cleanRequester = normalizeId(requesterAccountId)
      const set = map.get(cleanBot)
      if (!set) {
        return
      }
      set.delete(cleanRequester)
      if (set.size === 0) {
        map.delete(cleanBot)
      }
    },
    listTrusted(botId) {
      const set = map.get(normalizeId(botId))
      return set ? [...set].sort() : []
    }
  }
}

export const desktopNonOwnerTrustStore: NonOwnerTrustStore = new FileNonOwnerTrustStore()
