import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// A harness profile tunes how much guidance an agent gets; it must never decide what an agent may
// do. Security and shared-group code therefore never imports the harness modules, and nothing those
// files load resolves a profile or reads its knobs.

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BOUNDARY_ROOTS = ['src/main/security', 'src/main/bots/shared-groups']
const HARNESS_DIR = 'src/shared/harness/'
const HARNESS_IMPORT = /(?:from\s+|import\s*\(\s*)['"][^'"]*\/harness\/harness-[\w-]+['"]/
const PROFILE_DECISION = /\b(?:resolveHarnessProfile|HARNESS_PROFILE_KNOBS)\b/
// Static imports only: what a module loads when it loads, not what it may load later on demand.
const STATIC_RELATIVE_IMPORT = /from\s+['"](\.{1,2}\/[^'"]+)['"]/g
const TEST_FILE = /\.(?:test|spec)\.[mc]?tsx?$|\.test-fixture\.ts$/
const EXTENSIONS = ['.ts', '.tsx', '.mts', '/index.ts', '/index.tsx']

function relative(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/')
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return sourceFiles(full)
    }
    return /\.(?:ts|tsx|mts)$/.test(entry.name) ? [full] : []
  })
}

function resolveImport(from: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ''))
  if (/\.(?:ts|tsx|mts)$/.test(base) && existsSync(base)) {
    return base
  }
  return (
    EXTENSIONS.map((extension) => `${base}${extension}`).find((file) => existsSync(file)) ?? null
  )
}

/** Every source file the boundary files load through relative imports, with how it was reached. */
function reachableFrom(roots: string[]): Map<string, string> {
  const reachedBy = new Map<string, string>(roots.map((file) => [file, relative(file)]))
  const pending = [...roots]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    const contents = readFileSync(file, 'utf8')
    for (const match of contents.matchAll(STATIC_RELATIVE_IMPORT)) {
      const target = resolveImport(file, match[1])
      if (target && !reachedBy.has(target)) {
        reachedBy.set(target, `${reachedBy.get(file)} -> ${relative(target)}`)
        pending.push(target)
      }
    }
  }
  return reachedBy
}

describe('harness profile security boundary', () => {
  const roots = BOUNDARY_ROOTS.map((dir) => path.join(REPO_ROOT, dir))

  it('scans boundary folders that exist', () => {
    for (const root of roots) {
      expect(existsSync(root), relative(root)).toBe(true)
      expect(sourceFiles(root).length, relative(root)).toBeGreaterThan(0)
    }
  })

  it('keeps security and shared-group files from importing harness profile modules', () => {
    const offenders = roots
      .flatMap(sourceFiles)
      .filter((file) => {
        const contents = readFileSync(file, 'utf8')
        return HARNESS_IMPORT.test(contents) || PROFILE_DECISION.test(contents)
      })
      .map(relative)
    expect(offenders).toEqual([])
  })

  it('keeps profile resolution out of everything security and shared-group files load', () => {
    // Shipped code only; the test above already holds every boundary test file to the stricter rule.
    const shipped = roots.flatMap(sourceFiles).filter((file) => !TEST_FILE.test(file))
    const reached = reachableFrom(shipped)
    const offenders = [...reached.entries()]
      .filter(([file]) => !relative(file).startsWith(HARNESS_DIR))
      .filter(([file]) => PROFILE_DECISION.test(readFileSync(file, 'utf8')))
      .map(([, chain]) => chain)
    expect(offenders).toEqual([])
  })
})
