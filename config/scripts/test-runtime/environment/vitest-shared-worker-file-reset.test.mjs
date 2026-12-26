import { execFile } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, expect, it } from 'vitest'

const run = promisify(execFile)
const NODE_MODULES = resolve('node_modules')
const FILE_RESET = resolve(import.meta.dirname, 'vitest-shared-worker-file-reset.mjs')

let project
afterEach(() => rmSync(project, { recursive: true, force: true }))

function write(files) {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'shared-worker-reset-')))
  symlinkSync(NODE_MODULES, join(project, 'node_modules'), 'junction')
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(project, name), source)
  }
}

// A mocking fixture that also loads the real module, reached by the test directly and through a world.
const JOURNEY = `
  import { expect, it } from 'vitest'
  import { readThroughHost } from './world.mjs'
  import { edges } from './host-mocks.mjs'
  it('shares one copy of the fixture with the mocks', () => {
    edges.value = 'set by this test'
    expect(readThroughHost()).toBe('set by this test')
  })
`

it('gives each file one copy of a fixture that mocks a module it also loads', async () => {
  write({
    'source.mjs': `export const read = () => 'real'\nexport const other = 1\n`,
    'host.mjs': `import { read } from './source.mjs'\nexport const readHost = () => read()\n`,
    'host-mocks.mjs': `
      import { vi } from 'vitest'
      export const edges = { value: 'unset' }
      vi.mock('./source.mjs', async (original) => ({
        ...(await original()),
        read: () => edges.value
      }))
    `,
    'world.mjs': `
      import './host-mocks.mjs'
      import { readHost } from './host.mjs'
      export const readThroughHost = () => readHost()
    `,
    'first.test.mjs': JOURNEY,
    'second.test.mjs': JOURNEY,
    'third.test.mjs': `
      import { expect, it } from 'vitest'
      import { readHost } from './host.mjs'
      it('reads the real module again', () => expect(readHost()).toBe('real'))
    `,
    'vitest.config.mjs': `
      import { BaseSequencer } from 'vitest/node'
      class ByName extends BaseSequencer {
        sort = async (specs) => specs.toSorted((a, b) => (a.moduleId < b.moduleId ? -1 : 1))
      }
      export default {
        test: {
          pool: 'forks',
          isolate: false,
          maxWorkers: 1,
          sequence: { sequencer: ByName },
          setupFiles: [${JSON.stringify(FILE_RESET)}]
        }
      }
    `
  })

  const report = join(project, 'report.json')
  const { stderr } = await run(
    process.execPath,
    [
      join(NODE_MODULES, 'vitest/vitest.mjs'),
      'run',
      '--root',
      project,
      '--reporter=json',
      `--outputFile=${report}`
    ],
    { cwd: project, env: { ...process.env, VITEST: '' } }
  ).catch((error) => error)

  const { testResults } = JSON.parse(readFileSync(report, 'utf8'))
  expect(
    testResults.flatMap(({ assertionResults }) =>
      assertionResults.map(({ status, failureMessages }) => ({ status, failureMessages }))
    ),
    stderr
  ).toEqual(Array.from({ length: 3 }, () => ({ status: 'passed', failureMessages: [] })))
})
