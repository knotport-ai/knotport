import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { main as checkImportBoundaries } from './check-import-boundaries.mjs'
import { assessReadStateImports, MAKER, MAKER_IMPORTERS } from './check-read-state-imports.mjs'

const ROOT = resolve(import.meta.dirname, '../../../..')
const SCREEN =
  'src/renderer/src/components/settings/browser/extensions/BrowserExtensionsSection.tsx'
const HOOK = 'src/renderer/src/hooks/use-cached-async.ts'
const ENTRY = 'src/renderer/src/lib/read-state/read-state.ts'

describe('who may make a read answer', () => {
  it.each([
    [SCREEN, `import { readFailureCause } from '@/lib/read-state/make-read-state'`],
    [SCREEN, `import { readStateFrom } from '../../../../lib/read-state/make-read-state'`],
    [SCREEN, `import type { ReadState } from '@renderer/lib/read-state/make-read-state.ts'`],
    [SCREEN, `const { createReadFailure } = await import('@/lib/read-state/make-read-state')`],
    [SCREEN, `export * from '@/lib/read-state/make-read-state'`],
    [SCREEN, `import { readStateFrom } from '@/lib/read-state/make\\u002dread-state'`],
    [
      'src/renderer/src/lib/read-state/other.ts',
      `import { readStateFrom } from './make-read-state'`
    ],
    // However its path is written.
    [SCREEN, `import { readFailureCause } from '@/lib/read-state/./make-read-state'`],
    [
      SCREEN,
      `import { readStateFrom } from '@renderer/lib/read-state/../read-state/make-read-state'`
    ],
    [SCREEN, `import { readStateFrom } from '@/lib//read-state/make-read-state.js'`],
    [SCREEN, `import { readStateFrom } from '@/../src/lib/read-state/make-read-state'`],
    [SCREEN, `import { readStateFrom } from '@/lib/read-state/make-read-state?import'`],
    // A file that may use it must not hand it on.
    [HOOK, `export { readFailureCause } from '../lib/read-state/make-read-state'`],
    [HOOK, `export * from '../lib/read-state/make-read-state'`],
    [
      HOOK,
      `import { readFailureCause as cause } from '../lib/read-state/make-read-state'; export { cause as why }`
    ],
    ...[
      `export default readFailureCause`,
      `export default { cause: readFailureCause }`,
      `export const expose = readFailureCause`,
      `export const expose = readFailureCause as unknown`,
      `export const tools = { readFailureCause }`,
      `export let [expose] = [readFailureCause]`,
      `const expose = readFailureCause; export { expose }`,
      `const expose = readFailureCause; const again = expose; export default again`
    ].map((form) => [
      HOOK,
      `import { readFailureCause } from '../lib/read-state/make-read-state'; ${form}`
    ]),
    [HOOK, `import * as make from '../lib/read-state/make-read-state'; export const x = make`],
    [
      HOOK,
      `import * as make from '../lib/read-state/make-read-state'; export const { readFailureCause } = make`
    ],
    [
      HOOK,
      `import * as make from '../lib/read-state/make-read-state'; export default make.readFailureCause`
    ],
    [HOOK, `export const later = import('../lib/read-state/make-read-state')`],
    [ENTRY, `export { type ReadState, readStateFrom } from './make-read-state'`]
  ])('refuses %s: %s', (file, contents) => {
    expect(assessReadStateImports([[file, contents]])).toEqual([expect.stringContaining(file)])
  })

  it.each([
    [SCREEN, `import type { ReadState } from '@/lib/read-state/read-state'`],
    [SCREEN, `// make-read-state is not for screens`],
    [
      HOOK,
      `import { readStateFrom } from '../lib/read-state/make-read-state'; export { x } from './x'`
    ],
    [
      HOOK,
      `import { readStateFrom } from '../lib/read-state/make-read-state'; export const useRead = (x) => readStateFrom(x); export const shape = { readStateFrom: 1 }`
    ],
    [
      HOOK,
      `import { readStateFrom } from '../lib/read-state/make-read-state'; export type Made = typeof readStateFrom`
    ],
    [ENTRY, `export type { ReadFailure, ReadState } from './make-read-state'`],
    [ENTRY, `export { type ReadState } from './make-read-state'`],
    [
      'src/renderer/src/hooks/use-cached-async.test.tsx',
      `import '../lib/read-state/make-read-state'`
    ]
  ])('allows %s: %s', (file, contents) => {
    expect(assessReadStateImports([[file, contents]])).toEqual([])
  })

  it('names files that exist', () => {
    for (const file of [`${MAKER}.ts`, ...MAKER_IMPORTERS]) {
      expect(existsSync(resolve(ROOT, file)), file).toBe(true)
    }
  })

  it('is part of the import boundary check', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const said = (contents) => {
      error.mockClear()
      checkImportBoundaries(ROOT, {
        collectSources: () =>
          new Map([
            ['src/packages/process-host/src/index.ts', ''],
            [SCREEN, contents]
          ])
      })
      return error.mock.calls.flat().join('\n')
    }
    try {
      expect(said(`import { readFailureCause } from '@/lib/read-state/make-read-state'`)).toContain(
        `[read-state-imports]\n${SCREEN}`
      )
      expect(said(`import type { ReadState } from '@/lib/read-state/read-state'`)).not.toContain(
        '[read-state-imports]'
      )
    } finally {
      vi.restoreAllMocks()
    }
  })
})
