import { Buffer } from 'node:buffer'
import { parse } from 'yaml'

export const SKILL_CARD_MAX_BYTES = 2500

// Emphasis boosters in ALL-CAPS bloat prompts without improving model reliability.
export const ALL_CAPS_BOOSTER_PATTERN =
  /\b(?:CRITICAL|MANDATORY|ALWAYS|NEVER|MUST|IMPORTANT|REQUIRED|STRICTLY|FORBIDDEN|ESSENTIAL|IMPERATIVE|VITAL|URGENT|WARNING|DO NOT)\b/g

function normalizeLineEndings(markdown) {
  return markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function findAllCapsBoosters(markdown) {
  const lines = normalizeLineEndings(markdown).split('\n')
  const findings = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    ALL_CAPS_BOOSTER_PATTERN.lastIndex = 0
    let match = ALL_CAPS_BOOSTER_PATTERN.exec(line)
    while (match !== null) {
      findings.push({ line: index + 1, token: match[0] })
      match = ALL_CAPS_BOOSTER_PATTERN.exec(line)
    }
  }
  return findings
}

export function parseCardFrontmatter(markdown, sourcePath) {
  const normalized = normalizeLineEndings(markdown)
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(normalized)
  if (!match) {
    throw new Error(`Skill card has no YAML frontmatter: ${sourcePath}`)
  }
  let values
  try {
    values = parse(match[1])
  } catch (error) {
    throw new Error(
      `Skill card has invalid YAML frontmatter: ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (
    !values ||
    typeof values !== 'object' ||
    typeof values.name !== 'string' ||
    typeof values.topic !== 'string' ||
    typeof values.summary !== 'string'
  ) {
    throw new Error(`Skill card must declare name, topic, and summary: ${sourcePath}`)
  }
  const name = values.name.trim()
  const topic = values.topic.trim()
  const summary = values.summary.replace(/\s+/g, ' ').trim()
  if (!name || !topic || !summary) {
    throw new Error(`Skill card name, topic, and summary must be non-empty: ${sourcePath}`)
  }
  return { name, topic, summary }
}

export function validateSkillCard(markdown, options) {
  const { sourcePath, expectedName, expectedTopic } = options
  const normalized = normalizeLineEndings(markdown)
  if (!normalized.trim()) {
    throw new Error(`Skill card is empty: ${sourcePath}`)
  }
  const frontmatter = parseCardFrontmatter(normalized, sourcePath)
  if (typeof expectedName === 'string' && frontmatter.name !== expectedName) {
    throw new Error(
      `Skill card ${sourcePath} declares mismatched name "${frontmatter.name}" (expected "${expectedName}").`
    )
  }
  if (typeof expectedTopic === 'string' && frontmatter.topic !== expectedTopic) {
    throw new Error(
      `Skill card ${sourcePath} declares mismatched topic "${frontmatter.topic}" (expected "${expectedTopic}").`
    )
  }
  const bytes = Buffer.byteLength(normalized, 'utf8')
  if (bytes > SKILL_CARD_MAX_BYTES) {
    throw new Error(
      `Skill card ${sourcePath} is ${bytes} bytes, exceeding the ${SKILL_CARD_MAX_BYTES}-byte limit.`
    )
  }
  const boosters = findAllCapsBoosters(normalized)
  if (boosters.length > 0) {
    const details = boosters.map(({ line, token }) => `line ${line}: "${token}"`).join(', ')
    throw new Error(`Skill card ${sourcePath} contains forbidden ALL-CAPS booster(s): ${details}.`)
  }
  return { ...frontmatter, bytes, markdown: normalized }
}
