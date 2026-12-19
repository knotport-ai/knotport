import {
  HARNESS_PROFILES,
  isHarnessProfile,
  type HarnessProfile
} from '../../shared/harness/harness-profile'

// Guides wrap guided-only process scaffolding in these HTML comment pairs so
// `frontier-native` callers receive only the crisp contract while `guided` callers
// keep the full step-by-step walkthrough.
export const GUIDED_PROFILE_START_MARKER = '<!-- profile: guided:start -->'
export const GUIDED_PROFILE_END_MARKER = '<!-- profile: guided:end -->'
export const HARNESS_PROFILE_ENV = 'KNOTPORT_HARNESS_PROFILE'

const PROFILE_MARKER_PREFIX = /<!--\s*profile\s*:/i
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/

type FenceState = { char: string; length: number }

function updateFenceState(line: string, current: FenceState | null): FenceState | null {
  if (current === null) {
    const open = FENCE_OPEN.exec(line)
    return open ? { char: open[1][0], length: open[1].length } : null
  }
  const closePattern = new RegExp(`^ {0,3}${current.char}{${current.length},}[ \\t]*$`)
  return closePattern.test(line) ? null : current
}

function formatLocation(sourcePath: string | undefined, lineNumber: number): string {
  return sourcePath ? `${sourcePath}:${lineNumber}` : `line ${lineNumber}`
}

/** Validates `<!-- profile: guided:start -->` / `<!-- profile: guided:end -->` pairing outside code fences. */
export function validateGuideProfileMarkers(markdown: string, sourcePath?: string): void {
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  let fence: FenceState | null = null
  let openStartLine: number | null = null

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const lineNumber = index + 1
    const nextFence = updateFenceState(line, fence)
    if (fence !== null || nextFence !== null) {
      fence = nextFence
      continue
    }
    if (!PROFILE_MARKER_PREFIX.test(line)) {
      continue
    }
    const trimmed = line.trim()
    if (trimmed === GUIDED_PROFILE_START_MARKER) {
      if (openStartLine !== null) {
        throw new Error(
          `${formatLocation(sourcePath, lineNumber)}: nested or unclosed ${GUIDED_PROFILE_START_MARKER} (previous block opened at line ${openStartLine}).`
        )
      }
      openStartLine = lineNumber
      continue
    }
    if (trimmed === GUIDED_PROFILE_END_MARKER) {
      if (openStartLine === null) {
        throw new Error(
          `${formatLocation(sourcePath, lineNumber)}: unmatched ${GUIDED_PROFILE_END_MARKER} with no open ${GUIDED_PROFILE_START_MARKER}.`
        )
      }
      openStartLine = null
      continue
    }
    throw new Error(
      `${formatLocation(sourcePath, lineNumber)}: malformed profile marker "${trimmed}". Expected "${GUIDED_PROFILE_START_MARKER}" or "${GUIDED_PROFILE_END_MARKER}".`
    )
  }

  if (openStartLine !== null) {
    throw new Error(
      `${formatLocation(sourcePath, openStartLine)}: unclosed ${GUIDED_PROFILE_START_MARKER} (missing ${GUIDED_PROFILE_END_MARKER}).`
    )
  }
}

/**
 * Resolves guided-only blocks for a harness profile:
 * - `frontier-native`: strips guided blocks and normalizes surrounding blank lines.
 * - `guided`: keeps guided block bodies intact and unwraps the HTML comment markers.
 */
export function filterGuideProfileBlocks(
  markdown: string,
  profile: HarnessProfile,
  sourcePath?: string
): string {
  validateGuideProfileMarkers(markdown, sourcePath)
  if (!PROFILE_MARKER_PREFIX.test(markdown)) {
    return markdown
  }

  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const hasTrailingNewline = normalized.endsWith('\n')
  const lines = normalized.split('\n')
  if (hasTrailingNewline) {
    lines.pop()
  }

  const output: string[] = []
  let fence: FenceState | null = null
  let inGuided = false

  for (const line of lines) {
    const nextFence = updateFenceState(line, fence)
    const isFenceBoundary = fence !== null || nextFence !== null
    if (isFenceBoundary) {
      fence = nextFence
      if (!inGuided || profile === 'guided') {
        output.push(line)
      }
      continue
    }

    const trimmed = line.trim()
    if (trimmed === GUIDED_PROFILE_START_MARKER) {
      inGuided = true
      continue
    }
    if (trimmed === GUIDED_PROFILE_END_MARKER) {
      inGuided = false
      continue
    }
    if (!inGuided || profile === 'guided') {
      output.push(line)
    }
  }

  const joined = output
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')

  if (joined.length === 0) {
    return ''
  }
  return hasTrailingNewline ? `${joined}\n` : joined
}

/** Reads an explicit profile or falls back to `KNOTPORT_HARNESS_PROFILE`, then `guided`. */
export function resolveEnvOrDefaultProfile(
  explicitProfile: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): HarnessProfile {
  if (explicitProfile !== undefined) {
    if (!isHarnessProfile(explicitProfile)) {
      throw new Error(`--profile must be one of ${HARNESS_PROFILES.join(', ')}.`)
    }
    return explicitProfile
  }
  const fromEnv = env[HARNESS_PROFILE_ENV]?.trim()
  if (fromEnv && isHarnessProfile(fromEnv)) {
    return fromEnv
  }
  return 'guided'
}
