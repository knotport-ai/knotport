import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { isTestOnlySourcePath } from '../../process-boundaries/test-only-source-path.mjs'
import { readTrackedSources, runCountRatchet } from '../../ratchet-baseline/ratchet-baseline.mjs'
import { findHandWrittenReads } from './hand-written-read-patterns.mjs'

// Screens move from their own loading, failed and retry states to one shared answer, ReadState. This
// keeps new ones from being written meanwhile. A lower bound: each pattern leaves out what it can't tell
// from something else, such as a save.

const BASELINE_PATH = 'config/hand-written-read-baseline.txt'
const SCAN_ROOTS = [
  'src/renderer/src/components/settings/',
  'src/renderer/src/components/bots/',
  'src/renderer/src/components/right-sidebar/'
]

export function isScannedFile(rel) {
  return /\.tsx?$/.test(rel) && !rel.endsWith('.d.ts') && !isTestOnlySourcePath(rel)
}

/** Finds what a file imports: `@/…` or a relative path, with the endings source files have. */
function moduleReader(root) {
  return (importer, specifier) => {
    const base = specifier.startsWith('@/')
      ? `src/renderer/src/${specifier.slice(2)}`
      : specifier.startsWith('.') && path.posix.join(path.posix.dirname(importer), specifier)
    for (const ending of base ? ['.tsx', '.ts', '/index.tsx', '/index.ts'] : []) {
      const file = path.join(root, `${base}${ending}`)
      if (fs.existsSync(file)) {
        return { file: `${base}${ending}`, text: fs.readFileSync(file, 'utf8') }
      }
    }
    return null
  }
}

/** What was found in each file that has any, as `Map(file, [{ pattern, line }])`. */
function collectFindings(root) {
  const findings = new Map()
  const readModule = moduleReader(root)
  for (const [rel, text] of readTrackedSources(root, SCAN_ROOTS, isScannedFile)) {
    const found = findHandWrittenReads(rel, text, readModule)
    if (found.length > 0) {
      findings.set(rel, found)
    }
  }
  return findings
}

export function main(root = process.cwd(), arg = undefined) {
  let findings = new Map()
  return runCountRatchet(
    {
      name: 'hand-written-read',
      baselinePath: BASELINE_PATH,
      unit: 'hand-written read state(s)',
      header: [
        '# Loading, failed and empty states that Settings, Bots and the right sidebar work out by hand for',
        '# something they asked for, and failures they ignore, as `<count> <file>`.',
        '# This is a RATCHET: counts may only go DOWN. Use the shared read answer instead (see fix text).',
        '# Prune after a fix: pnpm check:hand-written-read-ratchet --prune'
      ],
      collect: (from) => {
        findings = collectFindings(from)
        return new Map([...findings].map(([file, found]) => [file, found.length]))
      },
      detail: (file) =>
        `Found ${findings
          .get(file)
          .map(({ pattern, line }) => `${pattern} (line ${line})`)
          .join(', ')}.`,
      fix: [
        'These files work out by themselves whether something they asked for is loading, failed or empty,',
        'or say nothing when it fails.',
        'Ask with useCachedAsync (src/renderer/src/hooks/use-cached-async.ts) and show the `read` it returns,',
        'which has the value only once it is known and brings its own retry.'
      ]
    },
    root,
    arg
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.cwd(), process.argv[2]))
}
