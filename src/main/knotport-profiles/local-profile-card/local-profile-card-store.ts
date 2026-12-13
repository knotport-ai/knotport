import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  isProfileTopicCategory,
  isProfileTopicColorToken,
  normalizeLocalProfileCard,
  type LocalAgentMarkdownCategory,
  type LocalProfileCard,
  type LocalProfileCardBuiltBy,
  type LocalProfileCardSourceAttribution,
  type ProfileTopicGroup,
  type ProfileTopicNote,
  type SaveLocalProfileCardArgs
} from '../../../shared/knotport-profiles/local-profile-card'
import {
  isProfileCardDesign,
  isProfileCardIcon
} from '../../../shared/knotport-profiles/profile-card-look'
import { getKnotportProfileListState } from '../profile-index-store'
import { getKnotportProfileDirectory } from '../profile-storage-paths'

const LOCAL_PROFILE_CARD_FILE_NAME = 'local-profile-card.json'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCategory(value: unknown): LocalAgentMarkdownCategory | null {
  switch (value) {
    case 'identity':
    case 'instructions':
    case 'memory':
    case 'workspace':
      return value
    default:
      return null
  }
}

export function getLocalProfileCardFilePath(profileDir?: string): string {
  if (profileDir) {
    return join(profileDir, LOCAL_PROFILE_CARD_FILE_NAME)
  }
  const { activeProfileId } = getKnotportProfileListState()
  return join(getKnotportProfileDirectory(activeProfileId), LOCAL_PROFILE_CARD_FILE_NAME)
}

function parsePersistedSources(raw: unknown): LocalProfileCardSourceAttribution[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: LocalProfileCardSourceAttribution[] = []
  for (const item of raw) {
    if (!isRecord(item)) {
      continue
    }
    const category = parseCategory(item.category)
    if (
      typeof item.id === 'string' &&
      typeof item.fileName === 'string' &&
      typeof item.displayPath === 'string' &&
      category !== null
    ) {
      result.push({
        id: item.id,
        fileName: item.fileName,
        displayPath: item.displayPath,
        category
      })
    }
  }
  return result
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter((item): item is string => typeof item === 'string')
}

function parsePersistedTopicGroups(raw: unknown): ProfileTopicGroup[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: ProfileTopicGroup[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.label !== 'string') {
      continue
    }
    const notes: ProfileTopicNote[] = []
    if (Array.isArray(item.notes)) {
      for (const rawNote of item.notes) {
        if (!isRecord(rawNote) || typeof rawNote.text !== 'string') {
          continue
        }
        notes.push({
          text: rawNote.text,
          sourceFile: typeof rawNote.sourceFile === 'string' ? rawNote.sourceFile : '',
          ...(typeof rawNote.date === 'string' ? { date: rawNote.date } : {})
        })
      }
    }
    result.push({
      id: typeof item.id === 'string' ? item.id : '',
      label: item.label,
      category: isProfileTopicCategory(item.category) ? item.category : 'working_on',
      colorToken: isProfileTopicColorToken(item.colorToken) ? item.colorToken : 'cyan',
      ...(typeof item.firstSeen === 'string' ? { firstSeen: item.firstSeen } : {}),
      ...(typeof item.lastSeen === 'string' ? { lastSeen: item.lastSeen } : {}),
      notes
    })
  }
  return result
}

function parseBuiltBy(value: unknown): LocalProfileCardBuiltBy | undefined {
  if (value === 'agent' || value === 'fallback' || value === 'manual') {
    return value
  }
  return undefined
}

export async function readLocalProfileCard(profileDir?: string): Promise<LocalProfileCard | null> {
  const filePath = getLocalProfileCardFilePath(profileDir)
  let rawText: string
  try {
    rawText = await readFile(filePath, 'utf8')
  } catch {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed)) {
      return null
    }
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : Date.now()
    return normalizeLocalProfileCard(
      {
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
        headline: typeof parsed.headline === 'string' ? parsed.headline : '',
        bio: typeof parsed.bio === 'string' ? parsed.bio : '',
        focusAreas: parseStringArray(parsed.focusAreas),
        workingStyle: parseStringArray(parsed.workingStyle),
        workingOnGroups: parsePersistedTopicGroups(parsed.workingOnGroups),
        cardDesign: isProfileCardDesign(parsed.cardDesign) ? parsed.cardDesign : undefined,
        cardIcon: isProfileCardIcon(parsed.cardIcon) ? parsed.cardIcon : null,
        builtBy: parseBuiltBy(parsed.builtBy),
        agentLabel: typeof parsed.agentLabel === 'string' ? parsed.agentLabel : undefined,
        sources: parsePersistedSources(parsed.sources)
      },
      updatedAt
    )
  } catch {
    return null
  }
}

export async function writeLocalProfileCard(
  args: SaveLocalProfileCardArgs,
  profileDir?: string
): Promise<LocalProfileCard> {
  const filePath = getLocalProfileCardFilePath(profileDir)
  const card = normalizeLocalProfileCard(args)
  await mkdir(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}`
  await writeFile(tempPath, `${JSON.stringify(card, null, 2)}\n`, 'utf8')
  await rename(tempPath, filePath)
  return card
}

export async function clearLocalProfileCard(profileDir?: string): Promise<void> {
  const filePath = getLocalProfileCardFilePath(profileDir)
  await rm(filePath, { force: true })
}
