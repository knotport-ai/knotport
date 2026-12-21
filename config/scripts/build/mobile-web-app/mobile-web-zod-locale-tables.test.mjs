import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as esbuild from 'esbuild'
import { afterEach, describe, expect, it } from 'vitest'
import { assertNoZodLocaleTables } from './mobile-web-zod-locale-tables.mjs'

// The root package: these pages need no mobile dependencies, so sharded root runs cover them too.
const zodPackage = dirname(createRequire(import.meta.url).resolve('zod/package.json'))

const scratchDirs = []
afterEach(async () => {
  await Promise.all(scratchDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

// Bundles a page as mobileWebAppBuildOptions does, then runs the check and returns its message.
async function checkPage(files) {
  const page = await realpath(await mkdtemp(join(tmpdir(), 'knotport-zod-locale-tables-')))
  scratchDirs.push(page)
  for (const [name, source] of Object.entries(files)) {
    await mkdir(dirname(join(page, name)), { recursive: true })
    await writeFile(join(page, name), source)
  }
  const options = {
    absWorkingDir: page,
    entryPoints: [join(page, 'entry.ts')],
    alias: { zod: zodPackage },
    bundle: true,
    minify: true,
    format: 'esm',
    splitting: true,
    outdir: 'dist',
    write: false,
    metafile: true,
    logLevel: 'silent'
  }
  const { metafile } = await esbuild.build(options)
  return assertNoZodLocaleTables(metafile, options).then(
    () => null,
    (error) => error.message
  )
}

// Each reported file, with the scratch directory cut from its import chain.
function reported(message) {
  return [...message.matchAll(/^ {2}(\S+)\n {4}import chain: (.+)$/gm)].map(([, file, chain]) => ({
    file: file.replace(/^.*knotport-zod-locale-tables-[^/]+\//, ''),
    chain: chain
      .split(' -> ')
      .map((step) => step.replace(/^.*knotport-zod-locale-tables-[^/]+\//, ''))
  }))
}

const schema = (imported, name) =>
  `${imported}\nexport const ${name} = z.object({ ${name}: z.string() })\n`

describe('assertNoZodLocaleTables', () => {
  it('names only the files whose zod import keeps the tables, each with its import chain', async () => {
    const message = await checkPage({
      'entry.ts': `import { good } from './shared/good'
import('./screen').then(({ screen }) => console.log(screen, good.parse({})))`,
      'screen.ts': `import { bad } from './shared/bad'
import { worse } from './shared/worse'
export const screen = [bad.parse({}), worse.parse({})]`,
      'shared/good.ts': schema("import * as z from 'zod'", 'good'),
      'shared/bad.ts': schema("import { z } from 'zod'", 'bad'),
      'shared/worse.ts': schema("import z from 'zod'", 'worse')
    })

    expect(message).toMatch(/\d{2} zod locale tables reached the page through:/)
    expect(message).toContain("Use `import * as z from 'zod'` there")
    expect(reported(message)).toEqual([
      { file: 'shared/bad.ts', chain: ['entry.ts', 'screen.ts', 'shared/bad.ts'] },
      { file: 'shared/worse.ts', chain: ['entry.ts', 'screen.ts', 'shared/worse.ts'] }
    ])
  })

  it.each([
    ['a nested namespace', "import * as z from 'zod'\nexport const held = () => z.core"],
    ['a namespace passed as a value', "import * as z from 'zod'\nexport const held = () => [z]"],
    [
      'a named table',
      "import { de } from 'zod/v4/locales/index.js'\nexport const held = () => de()"
    ]
  ])('names the file that keeps %s', async (_, source) => {
    const message = await checkPage({
      'entry.ts': `import { good } from './good'
import { held } from './held'
console.log(good.parse({}), held())`,
      'good.ts': schema("import * as z from 'zod'", 'good'),
      'held.ts': source
    })
    expect(reported(message)).toEqual([{ file: 'held.ts', chain: ['entry.ts', 'held.ts'] }])
  })

  it('passes a page whose named zod imports are only types', async () => {
    await expect(
      checkPage({
        'entry.ts': `import { good } from './good'
import { type Unused } from './unused'
console.log(good.parse({}) as Unused)`,
        'good.ts': schema("import * as z from 'zod'", 'good'),
        'unused.ts': `import type { z } from 'zod'\nexport type Unused = z.ZodType`
      })
    ).resolves.toBeNull()
  })
})
