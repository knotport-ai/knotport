import { isValidDigestNote, isValidTopicLabel } from './profile-digest-quality'

export const PROFILE_TOPIC_CATEGORIES = [
  'working_on',
  'interests',
  'can_help',
  'looking_for',
  'earlier'
] as const

export type ProfileTopicCategory = (typeof PROFILE_TOPIC_CATEGORIES)[number]

export const PROFILE_TOPIC_COLOR_TOKENS = ['cyan', 'amber', 'violet', 'emerald', 'pink'] as const

export type ProfileTopicColorToken = (typeof PROFILE_TOPIC_COLOR_TOKENS)[number]

export type ProfileTopicNote = {
  text: string
  sourceFile: string
  date?: string
}

export type ProfileTopicGroup = {
  id: string
  label: string
  category: ProfileTopicCategory
  colorToken: ProfileTopicColorToken
  firstSeen?: string
  lastSeen?: string
  notes: ProfileTopicNote[]
}

export const LOCAL_PROFILE_CARD_MAX_TOPIC_GROUPS = 16
export const LOCAL_PROFILE_CARD_MAX_TOPIC_LABEL = 60
export const LOCAL_PROFILE_CARD_MAX_NOTES_PER_TOPIC = 8
export const LOCAL_PROFILE_CARD_MAX_NOTE_TEXT = 220

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

const TOPIC_CATEGORY_ORDER: Record<ProfileTopicCategory, number> = {
  working_on: 0,
  interests: 1,
  can_help: 2,
  looking_for: 3,
  earlier: 4
}

export function isProfileTopicCategory(value: unknown): value is ProfileTopicCategory {
  return (
    typeof value === 'string' && (PROFILE_TOPIC_CATEGORIES as readonly string[]).includes(value)
  )
}

export function isProfileTopicColorToken(value: unknown): value is ProfileTopicColorToken {
  return (
    typeof value === 'string' && (PROFILE_TOPIC_COLOR_TOKENS as readonly string[]).includes(value)
  )
}

export function topicColorTokenForIndex(index: number): ProfileTopicColorToken {
  const safeIndex = Math.abs(index) % PROFILE_TOPIC_COLOR_TOKENS.length
  return PROFILE_TOPIC_COLOR_TOKENS[safeIndex] ?? 'cyan'
}

export function slugifyTopicId(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || 'topic'
}

function cleanText(value: string | undefined, maxLength: number): string {
  if (!value) {
    return ''
  }
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1).trimEnd()}…`
}

function cleanIsoDate(value: string | undefined): string | undefined {
  if (!value) {
    return undefined
  }
  const trimmed = value.trim().slice(0, 10)
  return ISO_DATE_ONLY_RE.test(trimmed) ? trimmed : undefined
}

const PUBLIC_TOPIC_CATEGORIES: ReadonlySet<ProfileTopicCategory> = new Set([
  'working_on',
  'interests',
  'can_help',
  'looking_for'
])

/**
 * Strips all private evidence notes, source filenames, and owner-only timeline topics
 * before profile topic groups leave this machine or appear on public surfaces.
 */
export function stripPrivateTopicGroupEvidence(
  rawGroups: readonly ProfileTopicGroup[] | undefined
): ProfileTopicGroup[] {
  return normalizeProfileTopicGroups(rawGroups)
    .filter((group) => PUBLIC_TOPIC_CATEGORIES.has(group.category))
    .map((group) => ({
      id: group.id,
      label: group.label,
      category: group.category,
      colorToken: group.colorToken,
      notes: []
    }))
}

export function normalizeProfileTopicGroups(
  rawGroups: readonly ProfileTopicGroup[] | undefined
): ProfileTopicGroup[] {
  if (!rawGroups || rawGroups.length === 0) {
    return []
  }
  const mergedByKey = new Map<string, ProfileTopicGroup>()
  const usedIds = new Set<string>()

  for (const raw of rawGroups) {
    const label = cleanText(raw.label, LOCAL_PROFILE_CARD_MAX_TOPIC_LABEL)
    if (!label || !isValidTopicLabel(label)) {
      continue
    }
    const category: ProfileTopicCategory = isProfileTopicCategory(raw.category)
      ? raw.category
      : 'working_on'
    const key = `${category}:${label.toLowerCase()}`
    const existing = mergedByKey.get(key)
    const notes: ProfileTopicNote[] = existing ? [...existing.notes] : []
    const seenNotes = new Set(notes.map((n) => n.text.toLowerCase()))

    for (const rawNote of raw.notes ?? []) {
      const text = cleanText(rawNote.text, LOCAL_PROFILE_CARD_MAX_NOTE_TEXT)
      if (!text || !isValidDigestNote(text)) {
        continue
      }
      const noteKey = text.toLowerCase()
      if (seenNotes.has(noteKey)) {
        continue
      }
      seenNotes.add(noteKey)
      const sourceFile = cleanText(rawNote.sourceFile, 80)
      const date = cleanIsoDate(rawNote.date)
      notes.push({ text, sourceFile, ...(date ? { date } : {}) })
      if (notes.length >= LOCAL_PROFILE_CARD_MAX_NOTES_PER_TOPIC) {
        break
      }
    }

    const dates = [
      cleanIsoDate(existing?.firstSeen),
      cleanIsoDate(existing?.lastSeen),
      cleanIsoDate(raw.firstSeen),
      cleanIsoDate(raw.lastSeen),
      ...notes.map((n) => n.date)
    ]
      .filter((d): d is string => Boolean(d))
      .sort()
    const firstSeen = dates[0]
    const lastSeen = dates.at(-1)

    if (existing) {
      existing.notes = notes
      if (firstSeen) {
        existing.firstSeen = firstSeen
      }
      if (lastSeen) {
        existing.lastSeen = lastSeen
      }
      continue
    }
    if (mergedByKey.size >= LOCAL_PROFILE_CARD_MAX_TOPIC_GROUPS) {
      continue
    }

    const baseId = cleanText(raw.id, 48) || slugifyTopicId(label)
    let uniqueId = baseId
    let suffix = 2
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix++}`
    }
    usedIds.add(uniqueId)

    const colorToken = isProfileTopicColorToken(raw.colorToken)
      ? raw.colorToken
      : topicColorTokenForIndex(mergedByKey.size)

    mergedByKey.set(key, {
      id: uniqueId,
      label,
      category,
      colorToken,
      ...(firstSeen ? { firstSeen } : {}),
      ...(lastSeen ? { lastSeen } : {}),
      notes
    })
  }

  return [...mergedByKey.values()].sort(
    (a, b) => TOPIC_CATEGORY_ORDER[a.category] - TOPIC_CATEGORY_ORDER[b.category]
  )
}
