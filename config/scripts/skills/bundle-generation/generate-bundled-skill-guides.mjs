import { constants } from 'node:fs'
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { parse } from 'yaml'
import skillRenames from '../../../../src/shared/skills/bundled/bundled-skill-renames.json' with { type: 'json' }
import {
  SHARED_STUB_SOURCE,
  parseSharedStubBlocks,
  renderSharedStubBody
} from './skill-stub-composition.mjs'
import {
  ALL_CAPS_BOOSTER_PATTERN,
  SKILL_CARD_MAX_BYTES,
  findAllCapsBoosters,
  parseCardFrontmatter,
  validateSkillCard
} from './skill-card-validation.mjs'

const SCRIPT_DIR = import.meta.dirname
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../..', '..')

const CANONICAL_GUIDE_NAMES = [
  'knotport-computer-use',
  'knotport-linear-tickets',
  'knotport-cli',
  'knotport-emulator',
  'knotport-emulator-android',
  'knotport-linear',
  'knotport-per-workspace-env',
  'knotport-plugin-authoring',
  'knotport-orchestration',
  'listening-copilot'
]

// Aliases preserve renamed discovery stubs; append ledger entries, never remove them.
const GUIDE_ALIASES = {
  // Lookup only: an entry in bundled-skill-renames.json would also let the installer replace computer-use folders on disk.
  'knotport-computer-use': [
    ...new Set(['computer-use', ...(skillRenames['knotport-computer-use'] ?? [])])
  ],
  'knotport-linear-tickets': [],
  'knotport-cli': [],
  'knotport-emulator': [],
  'knotport-emulator-android': [],
  'knotport-linear': [],
  'knotport-per-workspace-env': [],
  'knotport-plugin-authoring': [],
  'knotport-orchestration': [],
  'listening-copilot': []
}

// Stubbed topics install thin projections but skills get serves full version-matched guides.
// Migration is one-way: old fat installs need new stubs to converge, so only add STUB_TOPICS; bodies live in skill-stubs/<topic>.md.
const STUB_TOPICS = [
  'knotport-computer-use',
  'knotport-linear-tickets',
  'knotport-cli',
  'knotport-emulator',
  'knotport-emulator-android',
  'knotport-linear',
  'knotport-per-workspace-env',
  'knotport-plugin-authoring',
  'knotport-orchestration'
]

const GUIDED_PROFILE_START_MARKER = '<!-- profile: guided:start -->'
const GUIDED_PROFILE_END_MARKER = '<!-- profile: guided:end -->'
const PROFILE_MARKER_PREFIX = /<!--\s*profile\s*:/i
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/

function normalizeMarkdown(markdown) {
  return markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function updateFenceState(line, current) {
  if (current === null) {
    const open = FENCE_OPEN.exec(line)
    return open ? { char: open[1][0], length: open[1].length } : null
  }
  const closePattern = new RegExp(`^ {0,3}${current.char}{${current.length},}[ \\t]*$`)
  return closePattern.test(line) ? null : current
}

// Fail verify:bundled-skill-guides immediately on unclosed, nested, unmatched, or malformed profile markers.
function validateGuideProfileMarkers(markdown, sourcePath) {
  const lines = normalizeMarkdown(markdown).split('\n')
  let fence = null
  let openStartLine = null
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
    const location = sourcePath ? `${sourcePath}:${lineNumber}` : `line ${lineNumber}`
    if (trimmed === GUIDED_PROFILE_START_MARKER) {
      if (openStartLine !== null) {
        throw new Error(
          `${location}: nested or unclosed ${GUIDED_PROFILE_START_MARKER} (previous block opened at line ${openStartLine}).`
        )
      }
      openStartLine = lineNumber
      continue
    }
    if (trimmed === GUIDED_PROFILE_END_MARKER) {
      if (openStartLine === null) {
        throw new Error(
          `${location}: unmatched ${GUIDED_PROFILE_END_MARKER} with no open ${GUIDED_PROFILE_START_MARKER}.`
        )
      }
      openStartLine = null
      continue
    }
    throw new Error(
      `${location}: malformed profile marker "${trimmed}". Expected "${GUIDED_PROFILE_START_MARKER}" or "${GUIDED_PROFILE_END_MARKER}".`
    )
  }
  if (openStartLine !== null) {
    const location = sourcePath ? `${sourcePath}:${openStartLine}` : `line ${openStartLine}`
    throw new Error(
      `${location}: unclosed ${GUIDED_PROFILE_START_MARKER} (missing ${GUIDED_PROFILE_END_MARKER}).`
    )
  }
}

function parseFrontmatter(markdown, sourcePath) {
  const normalized = normalizeMarkdown(markdown)
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(normalized)
  if (!match) {
    throw new Error(`Guide source has no YAML frontmatter: ${sourcePath}`)
  }
  let values
  try {
    values = parse(match[1])
  } catch (error) {
    throw new Error(
      `Guide source has invalid YAML frontmatter: ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (
    !values ||
    typeof values !== 'object' ||
    typeof values.name !== 'string' ||
    typeof values.description !== 'string'
  ) {
    throw new Error(`Guide source must declare name and description: ${sourcePath}`)
  }
  return {
    name: values.name,
    description: values.description.replace(/\s+/g, ' ').trim()
  }
}

function frontmatterBlock(markdown, sourcePath) {
  const normalized = normalizeMarkdown(markdown)
  const match = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/.exec(normalized)
  if (!match) {
    throw new Error(`Guide source has no YAML frontmatter block: ${sourcePath}`)
  }
  return match[0]
}

// Reuse byte-identical guide routing frontmatter; expand stub markers and normalize body to LF plus one trailing newline.
function composeStubProjection(guideMarkdown, stubBody, sourcePath, { sharedBlocks }) {
  const block = frontmatterBlock(guideMarkdown, sourcePath)
  const composed = renderSharedStubBody(normalizeMarkdown(stubBody), {
    blocks: sharedBlocks,
    sourcePath
  })
  const body = composed.replace(/^\n+/, '').replace(/\n*$/, '\n')
  return `${block}\n${body}`
}

async function readSharedStubBlocks(repoRoot) {
  const sourcePath = path.join(repoRoot, ...SHARED_STUB_SOURCE.split('/'))
  let markdown
  try {
    markdown = normalizeMarkdown(await readFile(sourcePath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`Stub topics require the shared fragment: ${SHARED_STUB_SOURCE}`)
    }
    throw error
  }
  return parseSharedStubBlocks(markdown, SHARED_STUB_SOURCE)
}

function constantName(name) {
  return `${name.replace(/-/g, '_').toUpperCase()}_MARKDOWN`
}

function referenceConstantName(guideName, referenceName) {
  return `${`${guideName}_${referenceName}`.replace(/-/g, '_').toUpperCase()}_REFERENCE_MARKDOWN`
}

function cardConstantName(guideName, cardName) {
  return `${`${guideName}_${cardName}`.replace(/-/g, '_').toUpperCase()}_CARD_MARKDOWN`
}

function serializeMarkdown(markdown) {
  const lines = markdown.split('\n').map((line) => `  ${JSON.stringify(line)},`)
  return `[\n${lines.join('\n')}\n].join('\\n')`
}

function serializeEmbeddedModule(guides) {
  const referenceConstants = guides.flatMap((guide) =>
    guide.references.map((reference) => referenceConstantName(guide.name, reference.name))
  )
  // Flattened guide/reference constant names can collide and silently serve the wrong reference.
  if (new Set(referenceConstants).size !== referenceConstants.length) {
    throw new Error(`Guide reference constant names collide: ${referenceConstants.join(', ')}`)
  }
  const cardConstants = guides.flatMap((guide) =>
    (guide.cards ?? []).map((card) => cardConstantName(guide.name, card.name))
  )
  if (new Set(cardConstants).size !== cardConstants.length) {
    throw new Error(`Guide card constant names collide: ${cardConstants.join(', ')}`)
  }
  const markdownConstants = guides
    .flatMap((guide) => {
      const constants = [
        `// oxfmt-ignore\nconst ${constantName(guide.name)} = ${serializeMarkdown(guide.markdown)}`
      ]
      for (const reference of guide.references) {
        constants.push(
          `// oxfmt-ignore\nconst ${referenceConstantName(guide.name, reference.name)} = ${serializeMarkdown(reference.markdown)}`
        )
      }
      for (const card of guide.cards ?? []) {
        constants.push(
          `// oxfmt-ignore\nconst ${cardConstantName(guide.name, card.name)} = ${serializeMarkdown(card.markdown)}`
        )
      }
      return constants
    })
    .join('\n\n')
  const guideEntries = guides
    .map((guide) => {
      const markdownConstant = constantName(guide.name)
      const referenceEntries = guide.references
        .map(
          (reference) =>
            `{ name: ${JSON.stringify(reference.name)}, markdown: ${referenceConstantName(guide.name, reference.name)} }`
        )
        .join(', ')
      const cardEntries = (guide.cards ?? [])
        .map(
          (card) =>
            `{ name: ${JSON.stringify(card.name)}, topic: ${JSON.stringify(card.topic)}, summary: ${JSON.stringify(card.summary)}, bytes: ${card.bytes}, markdown: ${cardConstantName(guide.name, card.name)} }`
        )
        .join(', ')
      return [
        '  {',
        `    name: ${JSON.stringify(guide.name)},`,
        `    description: ${JSON.stringify(guide.description)},`,
        `    markdown: ${markdownConstant},`,
        `    aliases: ${JSON.stringify(guide.aliases)},`,
        `    references: [${referenceEntries}],`,
        `    cards: [${cardEntries}]`,
        '  }'
      ].join('\n')
    })
    .join(',\n')

  return `// Generated by config/scripts/skills/bundle-generation/generate-bundled-skill-guides.mjs. Do not edit.\n\nexport type BundledSkillGuideReference = {\n  readonly name: string\n  readonly markdown: string\n}\n\nexport type BundledSkillGuideCard = {\n  readonly name: string\n  readonly topic: string\n  readonly summary: string\n  readonly bytes: number\n  readonly markdown: string\n}\n\nexport type BundledSkillGuide = {\n  readonly name: string\n  readonly description: string\n  readonly markdown: string\n  readonly aliases: readonly string[]\n  readonly references: readonly BundledSkillGuideReference[]\n  readonly cards: readonly BundledSkillGuideCard[]\n}\n\n${markdownConstants}\n\n// oxfmt-ignore\nexport const BUNDLED_SKILL_GUIDES = [\n${guideEntries}\n] as const satisfies readonly BundledSkillGuide[]\n`
}

async function readGuideReferences(repoRoot, guideName) {
  const referenceRoot = path.join(repoRoot, 'skill-guides', guideName, 'references')
  let entries
  try {
    entries = await readdir(referenceRoot, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
  const unsupported = entries.find((entry) => !entry.isFile() || !entry.name.endsWith('.md'))
  if (unsupported) {
    throw new Error(
      `Guide references must be Markdown files: skill-guides/${guideName}/references/${unsupported.name}`
    )
  }
  return Promise.all(
    entries
      .sort((left, right) => left.name.localeCompare(right.name, 'en'))
      .map(async (entry) => {
        const sourcePath = path.join(referenceRoot, entry.name)
        const relativePath = toPosixRelativePath(repoRoot, sourcePath)
        const markdown = normalizeMarkdown(await readFile(sourcePath, 'utf8'))
        if (!markdown.trim()) {
          throw new Error(`Guide reference is empty: ${relativePath}`)
        }
        validateGuideProfileMarkers(markdown, relativePath)
        return { name: entry.name.slice(0, -3), markdown }
      })
  )
}

async function readGuideCards(repoRoot, guideName) {
  const cardRoot = path.join(repoRoot, 'skill-guides', guideName, 'cards')
  let entries
  try {
    entries = await readdir(cardRoot, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
  const unsupported = entries.find((entry) => !entry.isFile() || !entry.name.endsWith('.md'))
  if (unsupported) {
    throw new Error(
      `Guide cards must be Markdown files: skill-guides/${guideName}/cards/${unsupported.name}`
    )
  }
  return Promise.all(
    entries
      .sort((left, right) => left.name.localeCompare(right.name, 'en'))
      .map(async (entry) => {
        const sourcePath = path.join(cardRoot, entry.name)
        const relativePath = toPosixRelativePath(repoRoot, sourcePath)
        const markdown = normalizeMarkdown(await readFile(sourcePath, 'utf8'))
        validateGuideProfileMarkers(markdown, relativePath)
        return validateSkillCard(markdown, {
          sourcePath: relativePath,
          expectedName: entry.name.slice(0, -3),
          expectedTopic: guideName
        })
      })
  )
}

function assertAliasContract(guides) {
  const canonicalNames = new Set(guides.map((guide) => guide.name))
  const seenAliases = new Set()
  for (const guide of guides) {
    for (const alias of guide.aliases) {
      if (canonicalNames.has(alias)) {
        throw new Error(`Guide alias collides with canonical name: ${alias}`)
      }
      if (seenAliases.has(alias)) {
        throw new Error(`Guide alias is assigned more than once: ${alias}`)
      }
      seenAliases.add(alias)
    }
  }
}

async function assertStubSourcesMatchTopics(repoRoot) {
  const stubRoot = path.join(repoRoot, 'skill-stubs')
  let names = []
  try {
    names = (await readdir(stubRoot, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name.slice(0, -3))
  } catch (error) {
    // Before first stub migration, skill-stubs need not exist.
    if (error.code !== 'ENOENT') {
      throw error
    }
  }
  const found = names.sort((left, right) => left.localeCompare(right, 'en'))
  const expected = [...STUB_TOPICS].sort((left, right) => left.localeCompare(right, 'en'))
  if (JSON.stringify(found) !== JSON.stringify(expected)) {
    throw new Error(
      `skill-stubs sources must match STUB_TOPICS.\nExpected: ${expected.join(', ') || '(none)'}\nFound: ${found.join(', ') || '(none)'}`
    )
  }
  for (const name of STUB_TOPICS) {
    if (!CANONICAL_GUIDE_NAMES.includes(name)) {
      throw new Error(`Stub topic is not a canonical guide: ${name}`)
    }
  }
}

// Normalize Windows separators for commands/tests with split(sep), preserving literal POSIX backslashes.
function toPosixRelativePath(repoRoot, filePath, pathModule = path) {
  return pathModule.relative(repoRoot, filePath).split(pathModule.sep).join('/')
}

async function buildArtifacts(repoRoot = REPO_ROOT) {
  const guideRoot = path.join(repoRoot, 'skill-guides')
  const sourceFiles = (await readdir(guideRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -3))
    .sort((left, right) => left.localeCompare(right, 'en'))
  const expectedNames = [...CANONICAL_GUIDE_NAMES].sort((left, right) =>
    left.localeCompare(right, 'en')
  )
  if (JSON.stringify(sourceFiles) !== JSON.stringify(expectedNames)) {
    throw new Error(
      `Guide sources must match the canonical topic list.\nExpected: ${expectedNames.join(', ')}\nFound: ${sourceFiles.join(', ')}`
    )
  }
  await assertStubSourcesMatchTopics(repoRoot)

  const stubTopics = new Set(STUB_TOPICS)
  const sharedBlocks = stubTopics.size > 0 ? await readSharedStubBlocks(repoRoot) : new Map()
  const guides = []
  const projections = []
  for (const name of expectedNames) {
    const sourcePath = path.join(guideRoot, `${name}.md`)
    const relativeSourcePath = toPosixRelativePath(repoRoot, sourcePath)
    // Normalize Git’s native EOLs so embedded guides/projections retain platform-neutral identity.
    const markdown = normalizeMarkdown(await readFile(sourcePath, 'utf8'))
    validateGuideProfileMarkers(markdown, relativeSourcePath)
    const frontmatter = parseFrontmatter(markdown, relativeSourcePath)
    if (frontmatter.name !== name) {
      throw new Error(`Guide source ${name}.md declares mismatched name ${frontmatter.name}`)
    }
    const aliases = GUIDE_ALIASES[name]
    const references = await readGuideReferences(repoRoot, name)
    const cards = await readGuideCards(repoRoot, name)
    // Embedded skills get table retains full guides; only installable STUB_TOPICS projections thin.
    guides.push({
      name,
      description: frontmatter.description,
      markdown,
      aliases,
      references,
      cards
    })
    const stubPath = path.join(repoRoot, 'skill-stubs', `${name}.md`)
    const content = stubTopics.has(name)
      ? composeStubProjection(
          markdown,
          await readFile(stubPath, 'utf8'),
          `skill-stubs/${name}.md`,
          { sharedBlocks }
        )
      : markdown
    projections.push({
      path: path.join(repoRoot, 'skills', name, 'SKILL.md'),
      content
    })
  }
  assertAliasContract(guides)

  return [
    {
      path: path.join(repoRoot, 'src', 'cli', 'skills', 'bundled-skill-guides.ts'),
      content: serializeEmbeddedModule(guides)
    },
    ...projections
  ]
}

async function writeArtifacts(artifacts) {
  for (const artifact of artifacts) {
    await mkdir(path.dirname(artifact.path), { recursive: true })
    await writeFile(artifact.path, artifact.content, 'utf8')
  }
}

async function verifyArtifacts(artifacts, repoRoot = REPO_ROOT) {
  const stale = []
  for (const artifact of artifacts) {
    try {
      await access(artifact.path, constants.R_OK)
      if ((await readFile(artifact.path, 'utf8')) !== artifact.content) {
        stale.push(artifact.path)
      }
    } catch {
      stale.push(artifact.path)
    }
  }
  if (stale.length > 0) {
    throw new Error(
      `Generated bundled skill guides are stale:\n${stale
        .map((filePath) => toPosixRelativePath(repoRoot, filePath))
        .join(
          '\n'
        )}\nRun node config/scripts/skills/bundle-generation/generate-bundled-skill-guides.mjs --write.`
    )
  }
}

async function main() {
  const artifacts = await buildArtifacts()
  await (process.argv.includes('--write') ? writeArtifacts : verifyArtifacts)(artifacts)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}

export {
  ALL_CAPS_BOOSTER_PATTERN,
  CANONICAL_GUIDE_NAMES,
  GUIDED_PROFILE_END_MARKER,
  GUIDED_PROFILE_START_MARKER,
  GUIDE_ALIASES,
  SKILL_CARD_MAX_BYTES,
  STUB_TOPICS,
  assertAliasContract,
  buildArtifacts,
  composeStubProjection,
  findAllCapsBoosters,
  frontmatterBlock,
  normalizeMarkdown,
  parseCardFrontmatter,
  parseFrontmatter,
  readGuideCards,
  readSharedStubBlocks,
  serializeEmbeddedModule,
  toPosixRelativePath,
  validateGuideProfileMarkers,
  validateSkillCard,
  verifyArtifacts,
  writeArtifacts
}
