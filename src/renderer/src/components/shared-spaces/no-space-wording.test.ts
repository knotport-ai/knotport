import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript-api'
import { describe, expect, it } from 'vitest'

const COMPONENTS = join(import.meta.dirname, '..')
const LOCALES = join(import.meta.dirname, '../../i18n/locales')
const SURFACES = [
  'shared-spaces',
  'collaboration',
  'conversations/shared',
  'artifacts/scoped-shares'
]
/** What a bot, the command line or a failed request says outside the renderer. */
const SRC = join(COMPONENTS, '../../..')
const PROCESS_SURFACES = [
  'main/ipc',
  'main/people',
  'main/collaboration',
  'main/bots',
  'main/runtime/rpc/methods/collaboration',
  'shared/conversations',
  'shared/rpc-contract/collaboration',
  'cli/network',
  'cli/specs'
]
/** These write about the space character people type. */
const TYPED_SPACE = [
  'main/bots/bot-look-around-prompt.ts',
  'main/bots/bot-look-around-shell-syntax.ts',
  'cli/specs/core.ts',
  'cli/specs/friction.ts'
].map((file) => join(SRC, file))
const CATALOG_SECTIONS = ['sharedSpaces', 'collaboration']

/** People share in a group; "space" is only the name of the row behind it. */
const SPACE = /\bspaces?\b/i
const ALLOWED =
  /\b(work|white|name)spaces?\b|\bdisk spaces?\b|--space\b|\bspace-publish\b|\bspace-[xy]-/gi
/** `t('key', 'default')`, whose default is what English ships. */
const DEFAULTS =
  /\b(?:t|translate)\(\s*(['"`])[\w.$-]+\1\s*,\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`)/g

const mentionsSpace = (copy: string): boolean => SPACE.test(copy.replaceAll(ALLOWED, ''))

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => join(folder, file))
}

/** Every piece of literal text with more than one word in it; a lone word is an identifier or a flag. */
function proseIn(source: string, file = 'copy.tsx'): string[] {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
      found.push(node.text)
    } else if (ts.isTemplateExpression(node)) {
      found.push(
        [node.head, ...node.templateSpans.map((span) => span.literal)]
          .map((part) => part.text)
          .join('…')
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true))
  return found.filter((text) => /\S\s+\S/.test(text))
}

function copyIn(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') {
    return [[path, value]]
  }
  return value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, nested]) => copyIn(nested, `${path}.${key}`))
    : []
}

describe('shared files and docs copy', () => {
  it('never says "space" in an English default', () => {
    let defaults = 0
    const offending = SURFACES.flatMap((surface) => sourcesIn(join(COMPONENTS, surface))).flatMap(
      (file) =>
        [...readFileSync(file, 'utf8').matchAll(DEFAULTS)].flatMap(([, , ...copies]) => {
          const copy = copies.find((entry) => entry !== undefined) ?? ''
          defaults += 1
          return mentionsSpace(copy) ? [`${relative(COMPONENTS, file)}: ${copy}`] : []
        })
    )
    expect(defaults).toBeGreaterThan(200)
    expect(offending).toEqual([])
  })

  it('never says "space" in a bot prompt, a command, an error or untranslated text', () => {
    let read = 0
    const files = [
      ...PROCESS_SURFACES.map((surface) => join(SRC, surface)),
      ...SURFACES.map((surface) => join(COMPONENTS, surface))
    ]
      .flatMap(sourcesIn)
      .filter((file) => !TYPED_SPACE.includes(file))
    const offending = files.flatMap((file) =>
      proseIn(readFileSync(file, 'utf8'), file).flatMap((text) => {
        read += 1
        return mentionsSpace(text) ? [`${relative(SRC, file)}: ${text}`] : []
      })
    )
    expect(read).toBeGreaterThan(1000)
    expect(offending).toEqual([])
  })

  it('never says "space" in a locale catalog', () => {
    const offending = readdirSync(LOCALES)
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) => {
        const catalog: unknown = JSON.parse(readFileSync(join(LOCALES, file), 'utf8'))
        const sections = catalog && typeof catalog === 'object' ? Object.entries(catalog) : []
        return sections
          .filter(([section]) => CATALOG_SECTIONS.includes(section))
          .flatMap(([section, value]) => copyIn(value, section))
          .filter(([, copy]) => mentionsSpace(copy))
          .map(([key, copy]) => `${file} ${key}: ${copy}`)
      })
    expect(offending).toEqual([])
  })

  it('still notices the word, and leaves workspaces alone', () => {
    expect(mentionsSpace('Create space')).toBe(true)
    expect(mentionsSpace('Leave {{space}}?')).toBe(true)
    expect(mentionsSpace('Open workspace')).toBe(false)
    expect(mentionsSpace('network space-publish <path> [--space <groupId>]')).toBe(false)
    expect(
      proseIn("throw new Error('Not an open space.'); x(`In ${a} space ${b}`); <p>Your space</p>")
    ).toEqual(['Not an open space.', 'In … space …', 'Your space'])
  })
})
