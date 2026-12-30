import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, matchesGlob, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { balanceFiles, readTimingBaseline } from '../sharding/ci-shard-assignment.mjs'
import {
  narrowToSelection,
  partitionUnitFiles,
  unitPlatformSelection
} from './ci-unit-platforms.mjs'
import { UNIT_INCLUDE } from './dependency-graph/ci-unit-files.mjs'

const folders = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

function writeFiles(folder, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true })
    writeFileSync(join(folder, file), text)
  }
}

function makeFolder(files) {
  const folder = mkdtempSync(join(tmpdir(), 'unit-platforms-'))
  folders.push(folder)
  writeFiles(folder, files)
  return folder
}

// Tests another runner owns. Written out, like the search below, so that narrowing the unit globs
// cannot shrink both sides of the comparison at once.
const RUN_ELSEWHERE = [
  'mobile/',
  'packages/knotport-network-cli/tests/',
  'tests/e2e/cross-version-wire/',
  'config/scripts/ci/main-push-lint/ci-main-push-workflow-contract.test.mjs',
  'config/scripts/ci/pr-test-loc/pr-test-loc-hosted-publication.test.mjs',
  'config/scripts/ci/pr-test-loc/pr-test-loc-workflow-bootstrap.test.mjs',
  'config/scripts/desktop-distribution/runtime-verification/verify-packaged-macos-node-pty.test.cjs'
]

/** Every unit test file in the checkout, found through Git and not through the unit globs. */
function unitFilesInCheckout() {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
  const files = execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return [...new Set(files.split('\0'))].filter(
    (file) =>
      /\.test\.[cm]?[jt]sx?$/.test(file) &&
      !RUN_ELSEWHERE.some((path) => file.startsWith(path)) &&
      existsSync(file)
  )
}

const failingOnMain = readFileSync('config/unit-failing-baseline.txt', 'utf8')
  .split(/\r?\n/)
  .map((line) => line.replace(/#.*/, '').trim())
  .filter(Boolean)

const CONTRACT_TEST = 'config/scripts/ci/unit-selection/ci-unit-platforms.test.mjs'
const BASELINE_CHECK = 'config/scripts/ci/unit-selection/check-failing-unit-baseline.mjs'

const workflow = (name) => parse(readFileSync(`.github/workflows/${name}`, 'utf8'))
const checks = workflow('pr-checks.yml')
const testStep = (job) => job.steps.find((step) => step.run?.startsWith('pnpm test'))

function loadVitestConfig(env) {
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value)
  }
  vi.resetModules()
  return import('../../../vitest.config.ts')
}

/** The files one Vitest project runs. Listed paths skip the glob search, which is slow with thousands. */
function filesOfProject({ test: { include, exclude } }) {
  const isGlob = (path) => /[*?{[]/.test(path)
  const excluded = new Set(exclude)
  const excludedGlobs = exclude.filter(isGlob)
  const matched = globSync(include.filter(isGlob), { exclude: excludedGlobs })
  const files = [...include.filter((path) => !isGlob(path)), ...matched]
  return [...new Set(files.map((file) => file.replaceAll('\\', '/')))].filter(
    (file) => !excluded.has(file) && !excludedGlobs.some((glob) => matchesGlob(file, glob))
  )
}

describe('the two hosts CI runs unit tests on', () => {
  const { macos, crossPlatform } = partitionUnitFiles()

  it('gives every unit test file in the checkout to exactly one host', () => {
    const failing = new Set(failingOnMain)
    const expected = unitFilesInCheckout().filter((file) => !failing.has(file))
    expect([...macos, ...crossPlatform].sort()).toEqual(expected.sort())
    expect(macos.length).toBeLessThan(crossPlatform.length / 20)
  })

  it('leaves out no more files than already failed on main', () => {
    expect(failingOnMain.length, 'Never raise this number.').toBeLessThanOrEqual(73)
    expect(unitFilesInCheckout()).toEqual(expect.arrayContaining(failingOnMain))
  })

  it.each([
    ['macos', macos],
    ['cross-platform', crossPlatform]
  ])('has Vitest collect each %s file in exactly one project', async (platform, files) => {
    const { default: config } = await loadVitestConfig({
      KNOTPORT_UNIT_PLATFORM: platform,
      KNOTPORT_BALANCE_UNIT_SHARDS: '1'
    })
    expect(config().test.projects.flatMap(filesOfProject).sort()).toEqual(files)
  })

  it('sends a test that asks for a macOS host to macOS, however it asks', () => {
    // Spelled apart so this file does not itself count as a macOS test.
    const host = 'process.platform'
    const root = makeFolder({
      'config/unit-failing-baseline.txt': '',
      'src/skip.test.ts': `it.skipIf(${host} !== 'darwin')('a', () => {})`,
      'src/run.test.ts': `it.runIf(\n  ${host} === 'darwin' && ready)('a', () => {})`,
      'src/list.test.ts': `it.runIf(['darwin', 'linux'].includes(${host}))('a', () => {})`,
      'src/pretend.test.ts': `vi.stubGlobal('process', { platform: 'darwin' })`,
      'src/windows.test.ts': `it.skipIf(process.platform === 'win32')('a', () => {})`
    })
    // The listed files belong to this repository, not to the folder.
    expect(partitionUnitFiles(root, [])).toEqual({
      macos: ['src/list.test.ts', 'src/run.test.ts', 'src/skip.test.ts'],
      crossPlatform: ['src/pretend.test.ts', 'src/windows.test.ts']
    })
  })

  it('keeps the tests that check more on one host on that host', () => {
    expect(macos).toEqual(
      expect.arrayContaining([
        'src/main/apple-events/local-read.test.ts',
        'src/main/browser/cookies/sources/firefox-profiles-ini.test.ts',
        'src/main/browser/element-grab/grab-capture-clean.electron.test.ts',
        'src/main/browser/element-grab/grab-offscreen-page.electron.test.ts',
        'src/main/browser/element-grab/grab-page-keys.electron.test.ts',
        'src/main/claude-accounts/profiles/claude-profile-paths.test.ts',
        'src/main/filesystem/open-file-check.test.ts',
        'src/main/managed-server/install/knotportd-remote-empty-markers.macos.integration.test.ts',
        'src/main/managed-server/install/knotportd-remote-node-runtime.test.ts',
        'src/main/managed-server/install/knotportd-remote-shell-commands.integration.test.ts',
        'src/main/plugins/artifacts/plugin-content-safety.test.ts',
        'src/main/ssh/remote-exec/ssh-posix-command-wrapper.test.ts',
        'src/main/workspace-hooks/issue-command-file.test.ts'
      ])
    )
    expect(crossPlatform).toEqual(
      expect.arrayContaining([
        'src/main/browser/cookies/sources/firefox-profiles-ini.linux.test.ts',
        'src/main/filesystem/open-file-check.linux.test.ts',
        'src/main/managed-server/install/knotportd-remote-empty-markers.integration.test.ts',
        'src/main/managed-server/install/knotportd-remote-node-runtime.linux.test.ts',
        'src/main/managed-server/install/knotportd-remote-shell-commands.linux.integration.test.ts'
      ])
    )
  })

  it('has no Linux-only case in a file that runs on macOS, where it would always be skipped', () => {
    const linuxOnly =
      /\.(?:runIf\(\s*process\.platform === 'linux'|skipIf\(\s*process\.platform !== 'linux')\s*\)/
    expect(macos.filter((file) => linuxOnly.test(readFileSync(file, 'utf8')))).toEqual([])
  })

  it('selects each side for Vitest and everything when no host is named', () => {
    expect(unitPlatformSelection('macos')).toEqual({ include: macos, exclude: [] })
    expect(unitPlatformSelection('cross-platform')).toEqual({
      include: UNIT_INCLUDE,
      exclude: macos
    })
    expect(unitPlatformSelection('')).toEqual({ include: UNIT_INCLUDE, exclude: [] })
    expect(() => unitPlatformSelection('linux')).toThrow('KNOTPORT_UNIT_PLATFORM')
    expect(narrowToSelection(['src/**/*.test.ts'], ['src/a.test.ts', 'config/b.test.mjs'])).toEqual(
      ['src/a.test.ts']
    )
    expect(narrowToSelection(['src/**/*.test.ts'], UNIT_INCLUDE)).toEqual(['src/**/*.test.ts'])
  })

  it.each([
    ['true', 60_000],
    ['', 30_000]
  ])('with CI=%j gives a test %i ms, also for a shard run by hand', async (ci, limit) => {
    const { vitestBaseConfig } = await loadVitestConfig({
      CI: ci,
      KNOTPORT_BALANCE_UNIT_SHARDS: '1'
    })
    expect(vitestBaseConfig.test.testTimeout).toBe(limit)
  })
})

describe('PR Checks', () => {
  it('runs every shard of the cross-platform side and the whole macOS side', () => {
    const shards = checks.jobs['test-shards']
    const { shard } = shards.strategy.matrix
    expect(shards['runs-on']).toBe('ubuntu-latest')
    expect(testStep(shards).env).toEqual({
      KNOTPORT_BALANCE_UNIT_SHARDS: '1',
      KNOTPORT_UNIT_PLATFORM: 'cross-platform'
    })
    expect(testStep(shards).run).toContain(`--shard=\${{ matrix.shard }}/${shard.length}`)
    expect(shard).toEqual(shard.map((_, index) => index + 1))

    const macos = checks.jobs['macos-tests']
    expect(macos['runs-on']).toBe('macos-latest')
    expect(testStep(macos).env).toEqual({
      KNOTPORT_BALANCE_UNIT_SHARDS: '1',
      KNOTPORT_UNIT_PLATFORM: 'macos'
    })
    expect(testStep(macos).run).not.toContain('--shard')
    expect(checks.jobs.tests.needs).toEqual(['test-scope', 'test-shards', 'macos-tests'])

    const { crossPlatform } = partitionUnitFiles()
    const { timings, overheadMs, unlistedMs } = readTimingBaseline('unit')
    const plan = balanceFiles(crossPlatform, shard.length, timings, overheadMs, unlistedMs)
    expect(plan.shards.flatMap(({ files }) => files).sort()).toEqual(crossPlatform)
    const times = plan.shards.map(({ durationMs }) => durationMs)
    expect(Math.max(...times)).toBeLessThan(Math.min(...times) * 1.1)
  })

  it('checks the list of left-out tests in Static Checks, not in a test the list can leave out', () => {
    const job = checks.jobs['static-checks']
    expect(job.if).toBeUndefined()
    expect(job.steps[0]).toMatchObject({ uses: 'actions/checkout@v6', with: { 'fetch-depth': 2 } })
    expect(job.steps).toContainEqual({ run: `node ${BASELINE_CHECK}` })
  })

  it('runs every unit test on macOS each night', () => {
    const { jobs, on } = workflow('macos-full-tests.yml')
    const job = jobs['test-shards']
    expect(on.schedule).toHaveLength(1)
    expect(job['runs-on']).toBe('macos-latest')
    expect(testStep(job).env).toEqual({ KNOTPORT_BALANCE_UNIT_SHARDS: '1' })
    expect(testStep(job).run).toContain(
      `--shard=\${{ matrix.shard }}/${job.strategy.matrix.shard.length}`
    )
  })
})

describe.skipIf(process.platform === 'win32')('PR Checks scripts', () => {
  const run = (script, env, cwd) =>
    spawnSync('bash', ['-e', '-c', script], { cwd, env, encoding: 'utf8' })

  it.each([
    ['pull_request', 'success', 'true', 'success', 'success', 0],
    ['pull_request', 'success', 'false', 'skipped', 'skipped', 0],
    ['push', 'success', 'true', 'success', 'skipped', 0],
    ['pull_request', 'success', 'true', 'success', 'skipped', 1],
    ['pull_request', 'success', 'true', 'failure', 'success', 1],
    ['pull_request', 'success', 'true', 'success', 'cancelled', 1],
    ['push', 'success', 'true', 'cancelled', 'skipped', 1],
    ['push', 'success', 'true', 'skipped', 'skipped', 1],
    ['pull_request', 'failure', '', 'skipped', 'skipped', 1]
  ])(
    'Tests on %s: scope %s (%s), shards %s, macOS %s',
    (event, scope, tests, shards, macos, code) => {
      const result = run(checks.jobs.tests.steps[0].run, {
        PATH: process.env.PATH,
        GITHUB_EVENT_NAME: event,
        SCOPE: scope,
        RUN_TESTS: tests,
        SHARDS: shards,
        MACOS: macos
      })
      expect(result.status, result.stdout + result.stderr).toBe(code)
    }
  )

  const gitIn =
    (repo) =>
    (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: repo,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      })

  /** What GitHub checks out for a pull request: its commits merged into a main that has moved on. */
  function pullRequestCheckout(commits, filesOnMain = {}) {
    const repo = makeFolder({
      ...filesOnMain,
      'src/base.ts': 'base',
      'src/guide.md': 'guide',
      'docs/old.md': 'old',
      '.github/workflows/pr-checks.yml': 'jobs: {}'
    })
    const git = gitIn(repo)
    const commitAll = () => {
      git('add', '--all')
      git('commit', '--allow-empty', '-m', 'change')
    }
    git('init')
    commitAll()
    git('branch', 'pull-request')
    writeFiles(repo, { 'src/only-on-main.ts': 'main' })
    commitAll()
    git('checkout', 'pull-request')
    for (const { write = [], files = {}, remove = [], move = {} } of commits) {
      writeFiles(repo, Object.fromEntries(write.map((file) => [file, 'changed'])))
      writeFiles(repo, files)
      for (const file of remove) {
        rmSync(join(repo, file))
      }
      for (const [from, to] of Object.entries(move)) {
        mkdirSync(dirname(join(repo, to)), { recursive: true })
        renameSync(join(repo, from), join(repo, to))
      }
      commitAll()
    }
    git('checkout', '-')
    git('merge', '--no-ff', '-m', 'merge', 'pull-request')
    expect(git('show', '--no-patch', '--format=%P', 'HEAD').trim().split(' ')).toHaveLength(2)
    return repo
  }

  function testScope(repo, { event = 'pull_request', path = process.env.PATH } = {}) {
    const output = join(makeFolder({}), 'output')
    const step = checks.jobs['test-scope'].steps.find(({ id }) => id === 'scope')
    const result = run(
      step.run,
      { PATH: path, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output },
      repo
    )
    expect(result.status, result.stderr).toBe(0)
    return readFileSync(output, 'utf8').trim()
  }

  it.each([
    ['documentation', [{ write: ['README.md', 'docs/assets/a b.png'] }]],
    ['a deleted document', [{ remove: ['docs/old.md'] }]],
    ['a document moved within docs', [{ move: { 'docs/old.md': 'docs/guides/new.md' } }]]
  ])('Test Scope skips tests for a pull request with only %s', (_name, commits) => {
    expect(testScope(pullRequestCheckout(commits))).toBe('tests=false')
  })

  it.each([
    ['documentation and code', [{ write: ['README.md', 'src/a.ts'] }]],
    ['code in an earlier commit', [{ write: ['src/a.ts'] }, { write: ['README.md'] }]],
    ['a folder named docs in the code', [{ write: ['src/docs/a.md'] }]],
    ['a README outside the root', [{ write: ['skills/README.md'] }]],
    ['deleted code', [{ remove: ['src/base.ts'] }]],
    ['a file moved from the code into docs', [{ move: { 'src/guide.md': 'docs/guide.md' } }]],
    ['a changed workflow', [{ write: ['.github/workflows/pr-checks.yml'] }]],
    ['no changed file', [{}]]
  ])('Test Scope runs tests for a pull request with %s', (_name, commits) => {
    expect(testScope(pullRequestCheckout(commits))).toBe('tests=true')
  })

  it('Test Scope runs tests for a push that changes only documentation', () => {
    const repo = pullRequestCheckout([{ write: ['README.md'] }])
    expect(testScope(repo, { event: 'push' })).toBe('tests=true')
  })

  it('Test Scope runs tests when it cannot tell what changed', () => {
    const repo = pullRequestCheckout([{ write: ['README.md'] }])
    const brokenGrep = makeFolder({})
    writeFileSync(join(brokenGrep, 'grep'), '#!/bin/sh\nexit 2\n', { mode: 0o755 })
    const path = [brokenGrep, process.env.PATH].join(delimiter)
    expect(testScope(repo, { path })).toBe('tests=true')

    // A first commit has no parent to compare with.
    const single = makeFolder({ 'README.md': 'first' })
    const git = gitIn(single)
    git('init')
    git('add', '--all')
    git('commit', '-m', 'first')
    expect(testScope(single)).toBe('tests=true')
  })

  const BASELINE = 'config/unit-failing-baseline.txt'
  const LISTED = '# Fail on main.\nsrc/a.test.ts\nsrc/b.test.ts # slow\n'

  function checkBaseline(repo) {
    const result = spawnSync('node', [resolve(BASELINE_CHECK)], { cwd: repo, encoding: 'utf8' })
    return { status: result.status, output: result.stdout + result.stderr }
  }

  const checkBaselineChange = (list) =>
    checkBaseline(pullRequestCheckout([{ files: { [BASELINE]: list } }], { [BASELINE]: LISTED }))

  it.each([
    ['swaps one file for another', 'src/b.test.ts\nsrc/new.test.ts\n', 'src/new.test.ts'],
    ['leaves out this test', `${LISTED}${CONTRACT_TEST}\n`, CONTRACT_TEST]
  ])('Static Checks refuses a list of failing tests that %s', (_name, list, added) => {
    const { status, output } = checkBaselineChange(list)
    expect(status, output).toBe(1)
    expect(output).toContain(`this change adds ${added}\n`)
    expect(output.match(/this change adds/g)).toHaveLength(1)
  })

  it.each([
    ['only loses a file', 'src/b.test.ts\n'],
    ['only changes its order and comments', '# Broken.\nsrc/b.test.ts\n\n  src/a.test.ts # flaky\n']
  ])('Static Checks accepts a list of failing tests that %s', (_name, list) => {
    const { status, output } = checkBaselineChange(list)
    expect(status, output).toBe(0)
  })

  it('Static Checks accepts the first commit but not a checkout without the base commit', () => {
    const first = makeFolder({ [BASELINE]: LISTED })
    const git = gitIn(first)
    git('init')
    git('add', '--all')
    git('commit', '-m', 'first')
    expect(checkBaseline(first).status).toBe(0)

    git('commit', '--allow-empty', '-m', 'second')
    expect(checkBaseline(first).status).toBe(0)
    const shallow = join(makeFolder({}), 'shallow')
    git('clone', '--depth', '1', `file://${first}`, shallow)
    expect(checkBaseline(shallow).status).not.toBe(0)
  })
})
