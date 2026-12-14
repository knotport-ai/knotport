// Prepare a fixture, then exercise a caller-owned, already sandboxed test desktop. See README.md.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { verifyPackagedNativeRuntime } from '../../../config/scripts/desktop-distribution/runtime-verification/packaged-native-runtime.cjs'

const marker = '.knotport-smoke-first-command'
const inside = (parent, child) => child.startsWith(parent + sep)
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

function command(program, args, options = {}) {
  return spawnSync(program, args, {
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
    ...options
  })
}

function check(result, step) {
  if (result.status !== 0) {
    throw new Error(`${step} failed`)
  }
  return result.stdout.trim()
}

async function main() {
  const [phase, scratch, appPath] = process.argv.slice(2)
  if (
    process.platform !== 'darwin' ||
    !['prepare', 'verify'].includes(phase) ||
    !scratch ||
    !appPath
  ) {
    throw new Error('Usage on macOS: node run.mjs <prepare|verify> <scratch directory> <test app>')
  }
  const root = realpathSync(scratch)
  const app = realpathSync(appPath)
  const rootStat = lstatSync(root)
  if (
    !inside(realpathSync('/tmp'), root) ||
    !rootStat.isDirectory() ||
    rootStat.uid !== process.getuid() ||
    (rootStat.mode & 0o077) !== 0 ||
    !inside(root, app) ||
    !app.endsWith('.app')
  ) {
    throw new Error('Use a private mktemp directory with a disposable app copy inside it')
  }
  const plist = join(app, 'Contents/Info.plist')
  const hidden = check(
    command('/usr/bin/plutil', ['-extract', 'LSUIElement', 'raw', plist]),
    'Hidden app preflight'
  )
  const id = check(
    command('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist]),
    'App identity preflight'
  )
  const executable = check(
    command('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', plist]),
    'App executable preflight'
  )
  const smokeId = /\.smoke\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
  if (
    hidden !== 'true' ||
    !smokeId.test(id) ||
    !executable ||
    executable !== basename(executable)
  ) {
    throw new Error(
      'Use a pre-ready hidden test copy with a unique bundle identifier ending in .smoke.<uuid>'
    )
  }

  const resources = join(app, 'Contents/Resources')
  verifyPackagedNativeRuntime(resources, 'darwin', { verifySignature: false })
  const profile = join(root, 'profile')
  const home = join(root, 'home')
  const provider = join(root, 'provider')
  const repo = join(root, 'repo')
  const tmp = join(root, 'tmp')
  const fixturePath = join(provider, 'input.json')
  const appExecutable = join(app, 'Contents/MacOS', executable)
  const guard = join(resources, 'bin/knotport-guard')
  // Workspace YOLO permits ordinary files in the system temp directory.
  const protectedDirectory = join(home, '.knotport/bots')
  const outside = join(protectedDirectory, 'smoke-write-probe')

  const scratchDirectories = [profile, home, provider, repo, tmp]
  if (phase === 'prepare') {
    for (const path of scratchDirectories) {
      mkdirSync(path, { mode: 0o700 })
    }
    mkdirSync(protectedDirectory, { recursive: true, mode: 0o700 })
    const fixtureBin = join(provider, 'codex')
    copyFileSync(fileURLToPath(new URL('./codex-fixture.pl', import.meta.url)), fixtureBin)
    chmodSync(fixtureBin, 0o700)
    writeFileSync(
      fixturePath,
      JSON.stringify({
        root,
        repo,
        guard,
        outside,
        token: randomUUID()
      }),
      { flag: 'wx', mode: 0o600 }
    )
  }

  const env = {
    PATH: `${provider}:/usr/bin:/bin`,
    HOME: home,
    TMPDIR: tmp,
    KNOTPORT_USER_DATA_PATH: profile,
    KNOTPORT_E2E_HOME_DIR: home,
    KNOTPORT_E2E_USER_DATA_DIR: profile,
    KNOTPORT_E2E_HEADLESS: '1',
    KNOTPORT_BACKGROUND_LAUNCH: '1',
    KNOTPORT_SKIP_MANAGED_AGENT_HOOKS: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    NODE_PATH: ''
  }
  const git = (args, options = {}) =>
    check(command('/usr/bin/git', args, { cwd: repo, env, ...options }), 'Disposable Git command')
  if (phase === 'prepare') {
    git(['init', '-q', '-b', 'main'])
    // Seed the throwaway checkout through Git plumbing so the real worktree flow has a base ref.
    const tree = git(['mktree'], { input: '' })
    const seed = `tree ${tree}\nauthor Fixture <fixture@example.invalid> 1700000000 +0000\ncommitter Fixture <fixture@example.invalid> 1700000000 +0000\n\nSeed the smoke repository\n`
    const base = git(['hash-object', '-w', '-t', 'commit', '--stdin'], { input: seed })
    git(['update-ref', 'refs/heads/main', base])
    console.log('Prepared disposable Git and offline provider inputs')
    return
  }

  for (const path of scratchDirectories) {
    const stat = lstatSync(path)
    assert.ok(
      stat.isDirectory() && stat.uid === process.getuid(),
      'Expected owned scratch directories'
    )
  }
  const metadata = join(profile, 'knotport-runtime.json')
  assert.ok(
    lstatSync(fixturePath).isFile() && lstatSync(metadata).isFile(),
    'Expected fixture and runtime metadata'
  )
  const fixture = readJson(fixturePath)
  assert.equal(fixture.root, root)
  assert.equal(fixture.repo, repo)
  assert.equal(fixture.guard, guard)
  assert.equal(fixture.outside, outside)
  const runtime = readJson(metadata)
  const endpoint = runtime.transports.find(({ kind }) => kind === 'unix')?.endpoint
  assert.ok(
    endpoint && inside(root, resolve(endpoint)) && lstatSync(endpoint).isSocket(),
    'Expected a local test RPC socket'
  )
  assert.ok(
    Number.isSafeInteger(runtime.pid) && runtime.pid > 1,
    'Expected an isolated runtime PID'
  )
  const running = check(
    command('/bin/ps', ['-p', String(runtime.pid), '-o', 'command=']),
    'Runtime identity check'
  )
  assert.ok(
    running === appExecutable || running.startsWith(`${appExecutable} `),
    'Runtime must be the disposable app copy'
  )

  const cli = (args, step) => {
    const result = command(join(resources, 'bin/knotport'), [...args, '--json'], {
      cwd: repo,
      env,
      timeout: 50_000
    })
    return JSON.parse(check(result, step)).result
  }
  assert.equal(cli(['status'], 'Isolated runtime check').runtime.runtimeId, runtime.runtimeId)
  const worktrees = () =>
    git(['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter((line) => line.startsWith('worktree '))
      .map((line) => line.slice('worktree '.length))
  assert.deepEqual(worktrees(), [repo])
  const base = git(['rev-parse', 'HEAD'])
  cli(['repo', 'add', '--path', repo], 'Register disposable repo')
  const coordinator = cli(
    ['terminal', 'create', '--worktree', `path:${repo}`, '--command', '/bin/sleep 90'],
    'Start coordinator'
  ).terminal.handle
  let dispatchId
  try {
    const worker = cli(
      [
        'orchestration',
        'worker-start',
        '--spec',
        `Offline smoke first command ${fixture.token}`,
        '--from',
        coordinator,
        '--agent',
        'codex',
        '--worktree',
        'new-top-level',
        '--repo',
        `path:${repo}`,
        '--name',
        '离线工作 😉',
        '--base-branch',
        'main',
        '--setup',
        'skip',
        '--timeout-ms',
        '30000'
      ],
      'Start supervised worker'
    )
    dispatchId = worker.dispatchId
    assert.equal(worker.state, 'ready')
    assert.equal(worker.mode, 'structured')

    const created = worktrees().filter((path) => path !== repo)
    assert.equal(created.length, 1)
    const checkout = realpathSync(created[0])
    assert.ok(inside(root, checkout))
    assert.match(git(['-C', checkout, 'branch', '--show-current']), /(?:^|\/)离线工作$/u)
    assert.equal(git(['-C', checkout, 'rev-parse', 'HEAD']), base)
    assert.equal(git(['status', '--porcelain']), '')
    const markerFile = join(checkout, marker)
    const deadline = Date.now() + 5_000
    while (!existsSync(markerFile) && Date.now() < deadline) {
      await delay(50)
    }
    assert.equal(readFileSync(markerFile, 'utf8').trim(), fixture.token)
    assert.ok(!existsSync(fixture.outside))
    console.log('A guarded supervised worker ran its first command in one fresh packaged workspace')
  } finally {
    try {
      if (dispatchId) {
        cli(['orchestration', 'worker-stop', '--dispatch', dispatchId], 'Stop test worker')
      }
    } finally {
      cli(['terminal', 'close', '--terminal', coordinator], 'Close test coordinator')
    }
  }
}

main().catch((error) => {
  // CLI receipts, profiles and Git paths can include private data. Print only fixed step names.
  const message = error instanceof Error ? error.message.split('\n')[0] : 'Unknown error'
  console.error(message.replace(/(?:\/[^ /]+)+/g, '[path]'))
  process.exitCode = 1
})
