import {
  deduplicateStrings,
  LOCAL_PROFILE_CARD_MAX_BIO,
  LOCAL_PROFILE_CARD_MAX_DISPLAY_NAME,
  LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS,
  LOCAL_PROFILE_CARD_MAX_HEADLINE,
  LOCAL_PROFILE_CARD_MAX_WORKING_STYLE,
  normalizeProfileTopicGroups,
  slugifyTopicId,
  topicColorTokenForIndex,
  type LocalAgentMarkdownCategory,
  type LocalAgentMarkdownExtracted,
  type ProfileTopicCategory,
  type ProfileTopicGroup,
  type ProfileTopicNote
} from './local-profile-card'
import {
  containsRedactedOrSecret,
  extractIsoDate,
  formatIsoDateFromMs,
  GENERIC_SECTION_HEADINGS,
  isNoiseOrDirectiveLine,
  isValidDigestNote,
  isValidExplicitFocusTag,
  isValidTopicLabel,
  redactSecrets,
  stripInlineMarkdown,
  stripMarkdownFrontmatterAndCode
} from './profile-digest-quality'

export { redactSecrets }

const EXCERPT_MAX_LENGTH = 220
const IDENTITY_FILE_NAMES = new Set(['user.md', 'identity.md', 'soul.md', 'profile.md', 'about.md'])
const STYLE_HEADING_RE =
  /\b(?:working\s*style|style|preferences?|communication|how\s+i\s+work|collaboration)\b/i
const FOCUS_HEADING_RE =
  /\b(?:focus|projects?|working\s+on|current\s+work|skills?|stack|tech(?:nology|nologies)?|expertise|domains?|areas?|interests?|tools?|languages?|topics?)\b/i
const BIO_HEADING_RE =
  /\b(?:about|bio|summary|overview|profile|identity|who\s+i\s+am|background)\b/i
const CAN_HELP_HEADING_RE = /\b(?:can\s+help|offer|help\s+with|mentoring)\b/i
const LOOKING_FOR_HEADING_RE = /\b(?:looking\s+for|seeking|open\s+to|want\s+to\s+meet)\b/i
const EARLIER_HEADING_RE = /\b(?:earlier|past\s+projects?|previously|archive)\b/i
const DATE_PREFIX_RE = /^\[?20\d{2}-\d{2}-\d{2}\]?\s*[-–—·:]?\s*/

export function isInternalAgentNoise(text: string): boolean {
  return isNoiseOrDirectiveLine(text)
}

export function sanitizeProfileDisplayName(raw: string): string {
  const cleaned = raw
    .replace(/\s*[—–|·•]\s*.*$/, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return !cleaned || isNoiseOrDirectiveLine(cleaned)
    ? ''
    : clampText(cleaned, LOCAL_PROFILE_CARD_MAX_DISPLAY_NAME)
}

function clampText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1).trimEnd()}…`
}

function splitTagList(raw: string): string[] {
  return raw
    .split(/[,;|/·•]/)
    .map((part) => stripInlineMarkdown(part).replace(/^#/, '').trim())
    .filter((part) => isValidExplicitFocusTag(part))
}

function extractKeyValueField(line: string): { key: string; value: string } | null {
  const match = line.match(/^([A-Za-z][A-Za-z0-9 _-]{1,28}):\s+(.+)$/)
  return match
    ? { key: match[1].trim().toLowerCase(), value: stripInlineMarkdown(match[2]).trim() }
    : null
}

function classifyTopicCategory(heading: string): ProfileTopicCategory {
  if (CAN_HELP_HEADING_RE.test(heading)) {
    return 'can_help'
  }
  if (LOOKING_FOR_HEADING_RE.test(heading)) {
    return 'looking_for'
  }
  if (EARLIER_HEADING_RE.test(heading)) {
    return 'earlier'
  }
  return /\b(?:interests?|themes?|reading|hobbies)\b/i.test(heading) ? 'interests' : 'working_on'
}

function cleanTopicHeading(heading: string): string {
  return heading.replace(DATE_PREFIX_RE, '').trim()
}

function isNamedTopicHeading(heading: string): boolean {
  const normalized = cleanTopicHeading(heading)
  return Boolean(
    normalized &&
    isValidTopicLabel(normalized) &&
    !GENERIC_SECTION_HEADINGS.has(normalized.toLowerCase())
  )
}

const NAME_KEYS = new Set(['name', 'display name', 'user', 'author'])
const HEADLINE_KEYS = new Set(['role', 'headline', 'title', 'position', 'occupation'])
const BIO_KEYS = new Set(['bio', 'about', 'summary'])
const FOCUS_KEYS = new Set([
  'focus',
  'focus areas',
  'stack',
  'skills',
  'tags',
  'interests',
  'domains',
  'tools'
])
const STYLE_KEYS = new Set(['style', 'working style', 'tone', 'preferences'])

export function parseLocalAgentMarkdown(
  rawContent: string,
  fileName: string,
  category: LocalAgentMarkdownCategory,
  modifiedAtMs?: number
): { excerpt: string; extracted: LocalAgentMarkdownExtracted } {
  const lines = redactSecrets(stripMarkdownFrontmatterAndCode(rawContent)).split('\n')
  const isIdentityFile =
    category === 'identity' || IDENTITY_FILE_NAMES.has(fileName.trim().toLowerCase())
  const canExtractTopics = isIdentityFile || category === 'memory'

  let currentHeading = ''
  let currentDate = formatIsoDateFromMs(modifiedAtMs)
  let displayName: string | undefined
  let headline: string | undefined
  const bioCandidates: string[] = []
  const workingStyle: string[] = []
  const focusAreas: string[] = []
  const facts: string[] = []
  const excerptParts: string[] = []
  const groupBuckets = new Map<
    string,
    { label: string; category: ProfileTopicCategory; notes: ProfileTopicNote[] }
  >()

  const addTopicNote = (
    rawLabel: string,
    topicCategory: ProfileTopicCategory,
    noteText?: string,
    noteDate?: string
  ): void => {
    const label = cleanTopicHeading(rawLabel)
    if (!isValidTopicLabel(label)) {
      return
    }
    const key = `${topicCategory}:${label.toLowerCase()}`
    const bucket = groupBuckets.get(key) ?? { label, category: topicCategory, notes: [] }
    if (noteText && isValidDigestNote(noteText)) {
      bucket.notes.push({
        text: noteText,
        sourceFile: fileName,
        ...(noteDate ? { date: noteDate } : {})
      })
    }
    groupBuckets.set(key, bucket)
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) {
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const headingText = stripInlineMarkdown(headingMatch[2])
      const headingDate = extractIsoDate(headingText)
      if (headingDate) {
        currentDate = headingDate
      }
      if (
        !headingText ||
        containsRedactedOrSecret(headingText) ||
        isNoiseOrDirectiveLine(headingText)
      ) {
        currentHeading = ''
        continue
      }
      currentHeading = headingText
      if (
        headingMatch[1].length === 1 &&
        isIdentityFile &&
        !displayName &&
        headingText.length <= 48 &&
        !/^(?:user|identity|soul|profile|about|memory|agents|claude)$/i.test(headingText)
      ) {
        displayName = sanitizeProfileDisplayName(headingText) || undefined
      }
      continue
    }

    const bulletMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)$/)
    const contentLine = stripInlineMarkdown(bulletMatch ? bulletMatch[1] : trimmed)
    if (!contentLine || contentLine.length < 3 || isNoiseOrDirectiveLine(contentLine)) {
      continue
    }

    const lineDate = extractIsoDate(contentLine) ?? currentDate
    const cleanBody = contentLine.replace(DATE_PREFIX_RE, '').trim()
    if (!cleanBody || isNoiseOrDirectiveLine(cleanBody)) {
      continue
    }
    if (excerptParts.length < 4) {
      excerptParts.push(cleanBody)
    }

    const kv = extractKeyValueField(cleanBody)
    if (kv && kv.value && !isNoiseOrDirectiveLine(kv.value)) {
      if (!displayName && NAME_KEYS.has(kv.key)) {
        displayName = sanitizeProfileDisplayName(kv.value) || undefined
        continue
      }
      if (!headline && HEADLINE_KEYS.has(kv.key)) {
        headline = clampText(kv.value, LOCAL_PROFILE_CARD_MAX_HEADLINE)
        continue
      }
      if (BIO_KEYS.has(kv.key)) {
        bioCandidates.push(kv.value)
        continue
      }
      if (FOCUS_KEYS.has(kv.key)) {
        focusAreas.push(...splitTagList(kv.value))
        continue
      }
      if (STYLE_KEYS.has(kv.key)) {
        workingStyle.push(kv.value)
        continue
      }
      if (canExtractTopics && isValidTopicLabel(kv.key) && !GENERIC_SECTION_HEADINGS.has(kv.key)) {
        const rawTopicName = cleanBody.slice(0, cleanBody.indexOf(':')).trim()
        addTopicNote(rawTopicName, classifyTopicCategory(currentHeading), kv.value, lineDate)
        focusAreas.push(rawTopicName)
        continue
      }
    }

    if (canExtractTopics && isNamedTopicHeading(currentHeading) && isValidDigestNote(cleanBody)) {
      addTopicNote(currentHeading, classifyTopicCategory(currentHeading), cleanBody, lineDate)
    }

    if (bulletMatch) {
      if (STYLE_HEADING_RE.test(currentHeading)) {
        workingStyle.push(cleanBody)
      } else if (FOCUS_HEADING_RE.test(currentHeading)) {
        if (isValidTopicLabel(cleanBody) && !cleanBody.includes('. ')) {
          focusAreas.push(cleanBody)
          addTopicNote(cleanBody, classifyTopicCategory(currentHeading), undefined, lineDate)
        } else {
          focusAreas.push(...splitTagList(cleanBody).slice(0, 3))
          facts.push(cleanBody)
        }
      } else if (BIO_HEADING_RE.test(currentHeading)) {
        bioCandidates.push(cleanBody)
      } else {
        facts.push(cleanBody)
      }
      continue
    }

    if (BIO_HEADING_RE.test(currentHeading) || (!currentHeading && bioCandidates.length === 0)) {
      bioCandidates.push(cleanBody)
    } else if (STYLE_HEADING_RE.test(currentHeading)) {
      workingStyle.push(cleanBody)
    } else if (FOCUS_HEADING_RE.test(currentHeading)) {
      focusAreas.push(...splitTagList(cleanBody))
    } else if (bioCandidates.length === 0 && isIdentityFile) {
      bioCandidates.push(cleanBody)
    } else {
      facts.push(cleanBody)
    }
  }

  const rawGroups: ProfileTopicGroup[] = [...groupBuckets.values()]
    .filter((bucket) => bucket.notes.length > 0 || bucket.category !== 'working_on')
    .map((bucket, index) => ({
      id: slugifyTopicId(bucket.label),
      label: bucket.label,
      category: bucket.category,
      colorToken: topicColorTokenForIndex(index),
      notes: bucket.notes
    }))
  const topicGroups = normalizeProfileTopicGroups(rawGroups)

  const bio =
    bioCandidates.length > 0
      ? clampText(bioCandidates.slice(0, 2).join(' '), LOCAL_PROFILE_CARD_MAX_BIO)
      : undefined
  if (!headline && isIdentityFile && bio) {
    const firstSentence = bio.split(/(?<=[.!?])\s+/)[0]
    if (firstSentence && firstSentence.length <= LOCAL_PROFILE_CARD_MAX_HEADLINE) {
      headline = firstSentence.replace(/\.$/, '')
    }
  }

  return {
    excerpt: clampText(excerptParts.join(' · '), EXCERPT_MAX_LENGTH),
    extracted: {
      ...(displayName ? { displayName } : {}),
      ...(headline ? { headline } : {}),
      ...(bio ? { bio } : {}),
      workingStyle: deduplicateStrings(workingStyle, LOCAL_PROFILE_CARD_MAX_WORKING_STYLE),
      focusAreas: deduplicateStrings(focusAreas, LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS, 48),
      facts: deduplicateStrings(facts, 6),
      ...(topicGroups.length > 0 ? { topicGroups } : {})
    }
  }
}
