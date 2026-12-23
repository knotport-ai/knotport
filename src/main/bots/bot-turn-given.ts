// What a bot chat's agent was given, as far as Knotport knows: per session, in memory.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { BotHomeFilesystem } from './bot-home'
import type { BotTurnSkills } from './bot-turn-linked-skills'
import type { BotHomeFiles } from './bot-preamble'
import {
  botLaunchedTurnRules,
  type BotLaunchedRules,
  type BotTurnRules
} from './bot-turn-rules-update'

export type BotMemoryTopics = ReadonlyMap<string, { fingerprint: string; text: string }>

export function botTurnFingerprint(text: string | null): string {
  return createHash('sha256')
    .update(text ?? '', 'utf8')
    .digest('hex')
    .slice(0, 32)
}

export async function readBotMemoryTopics(
  fs: Pick<BotHomeFilesystem, 'readText'> & Partial<Pick<BotHomeFilesystem, 'listNames'>>,
  folder: string
): Promise<BotMemoryTopics> {
  const topics = new Map<string, { fingerprint: string; text: string }>()
  const names = (await fs.listNames?.(join(folder, 'memory')).catch(() => [])) ?? []
  for (const name of names.filter((n) => n.endsWith('.md')).toSorted()) {
    const text = await fs.readText(join(folder, 'memory', name)).catch(() => null)
    if (text !== null) {
      topics.set(name, { fingerprint: botTurnFingerprint(text), text })
    }
  }
  return topics
}

export type BotTurnGiven = BotTurnSkills & {
  folder: string
  soul: string | null
  memory: string | null
  lastHad: { soul: string | null; memory: string | null }
  recentChats: string | null
  /** The checkouts last sent, by fingerprint. */
  checkouts: string | null
  memoryRecord: number
  scannedThrough: number | null
  knotportRules: BotTurnRules
}

export function launchedBotTurnGiven(launch: {
  botId: string
  folder: string
  files: BotHomeFiles
  delivered: boolean
  memoryRecord: number
  skillProjects: string | null
  knotportRules: BotLaunchedRules
  prior: BotTurnGiven | undefined
}): BotTurnGiven {
  const { files, delivered, prior } = launch
  return {
    botId: launch.botId,
    folder: launch.folder,
    soul: delivered ? botTurnFingerprint(files.soul) : null,
    memory: delivered ? botTurnFingerprint(files.memory) : null,
    lastHad: {
      soul: prior?.soul ?? prior?.lastHad.soul ?? null,
      memory: prior?.memory ?? prior?.lastHad.memory ?? null
    },
    recentChats: null,
    checkouts: null,
    memoryRecord: launch.memoryRecord,
    scannedThrough: null,
    skillsNow: null,
    skills: botTurnFingerprint(null),
    skillProjects: launch.skillProjects,
    knotportRules: botLaunchedTurnRules(launch.knotportRules)
  }
}
