// Run from the repository root with node tests/tools/benchmark-worktree-watchers.mjs.
// Compile both policies before measurement and isolate their native heaps in fresh processes.
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import watcher from '@parcel/watcher'
import { build } from 'esbuild'

const baseline = '03b6d9db'
const directories = ['node_modules', 'out', '.tmp', 'packages/ui/.vite', '.git/objects']
const modules = [
  'src/renderer/src/components/editor/external-changes/watching/editor-external-watch-scope.ts',
  'src/shared/file-watch/watcher-ignore-dirs.ts',
  'src/main/ipc/filesystem/watchers/filesystem-watcher-ignore.ts'
]

async function loadPolicy(revision) {
  const { outputFiles } = await build({
    stdin: {
      contents: modules.map((path) => `export * from './${path}'`).join('\n'),
      resolveDir: process.cwd()
    },
    platform: 'node',
    tsconfig: 'config/tsconfig.web.json',
    bundle: true,
    write: false,
    format: 'esm',
    plugins:
      revision === 'working-tree'
        ? []
        : [
            {
              name: 'baseline',
              setup(builder) {
                builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
                  const source = modules.find((file) => path === join(process.cwd(), file))
                  if (!source) {
                    return
                  }
                  const contents = execFileSync('git', ['show', `${revision}:${source}`], {
                    encoding: 'utf8'
                  })
                  return { contents, loader: 'ts' }
                })
              }
            }
          ]
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
  )
}

// The native sidecar consumes the same ignoreGlobs as the Parcel fallback.
function startSidecar(binary) {
  const child = spawn(binary, ['watch'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = once(child, 'close')
  const callbacks = new Map()
  let nextId = 0
  let pending
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    const { op, id } = message
    if (op === 'events') {
      callbacks.get(id)?.(null, message.events)
    } else if (op === 'overflow' || op === 'watch-error') {
      callbacks.get(id)?.(new Error(message.message ?? op))
    } else if (pending && pending.id === id) {
      if (op === pending.expected) {
        pending.resolve()
      } else if (op.endsWith('-failed')) {
        pending.reject(new Error(message.message))
      }
    }
  })
  // Benchmark setup and teardown issue only one command at a time.
  async function request(message, expected) {
    const result = Promise.withResolvers()
    pending = { ...result, id: message.id, expected }
    const timer = setTimeout(() => result.reject(new Error(expected)), 15000)
    child.stdin.write(`${JSON.stringify(message)}\n`)
    try {
      await result.promise
    } finally {
      clearTimeout(timer)
      pending = undefined
    }
  }
  return {
    pid: child.pid,
    async subscribe(dir, callback, opts) {
      const id = ++nextId
      callbacks.set(id, callback)
      await request({ op: 'subscribe', id, dir, opts }, 'subscribed')
      return {
        async unsubscribe() {
          await request({ op: 'unsubscribe', id }, 'unsubscribed')
          callbacks.delete(id)
        }
      }
    },
    async close() {
      child.stdin.end()
      await closed
    }
  }
}

function rss(pid) {
  return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) * 1024
}

function fileDescriptors(pid, base) {
  const output = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-Ffn'], {
    encoding: 'utf8'
  })
  const lines = output.split('\n')
  return {
    total: lines.filter((line) => /^f\d+/.test(line)).length,
    workspace: lines.filter((line) => line.startsWith(`n${base}/`)).length
  }
}

async function measure(revision) {
  const policy = await loadPolicy(revision)
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-watches-')))
  const roots = Array.from({ length: 10 }, (_, index) => join(base, `tree-${index}`))
  const subscriptions = new Map()
  const edits = new Map()
  let ignoredEvents = 0
  let failure
  const binary = process.env.WATCH_BENCH_SIDECAR
  const backend = binary ? 'sidecar' : (process.env.WATCH_BENCH_BACKEND ?? 'fs-events')
  const service = binary
    ? startSidecar(binary)
    : { pid: process.pid, subscribe: watcher.subscribe, close: async () => {} }
  const options = {
    ...policy.buildParcelWatcherIgnoreOptions(policy.WATCHER_IGNORE_DIRS),
    backend: binary ? undefined : backend
  }
  async function focus(activeWorktreeId) {
    const desired = policy.selectWatchEligibleWorkspaceIds({
      activeWorktreeId,
      liveAgentWorkspaceIds: new Set(),
      sourceControlWorkspaceIds: [],
      lastVisitedAtByWorktreeId: Object.fromEntries(roots.map((root, index) => [root, 10 - index])),
      openFiles: roots.map((worktreeId) => ({ worktreeId })),
      exists: (id) => roots.includes(id)
    })
    for (const root of desired) {
      if (subscriptions.has(root)) {
        continue
      }
      const subscription = await service.subscribe(
        root,
        (error, events) => {
          if (error) {
            failure = error
            return
          }
          for (const event of events) {
            if (event.path === join(root, 'src/app.ts')) {
              edits.set(root, performance.now())
            } else if (directories.some((name) => event.path.startsWith(`${join(root, name)}/`))) {
              ignoredEvents++
            }
          }
        },
        options
      )
      subscriptions.set(root, subscription)
    }
    // Compare steady state after the last listener's grace period has elapsed.
    for (const [root, subscription] of subscriptions) {
      if (!desired.has(root)) {
        await subscription.unsubscribe()
        subscriptions.delete(root)
      }
    }
  }
  async function sourceLatency(root) {
    edits.delete(root)
    const start = performance.now()
    let writes = 0
    while (!edits.has(root)) {
      if (failure) {
        throw failure
      }
      const elapsed = performance.now() - start
      assert.ok(elapsed < 30000, 'Missing source edit')
      if (elapsed >= 1000 * writes) {
        writeFileSync(join(root, 'src/app.ts'), String(++writes))
      }
      await delay(10)
    }
    return { ms: Number((edits.get(root) - start).toFixed(2)), writes }
  }
  try {
    for (const root of roots) {
      for (const name of [...directories, 'src']) {
        mkdirSync(join(root, name), { recursive: true })
      }
      writeFileSync(join(root, 'src/app.ts'), 'original')
    }
    // Initialize the backend and any process-wide descriptors outside the per-subscription delta.
    const warmup = await service.subscribe(roots[0], () => {}, options)
    await warmup.unsubscribe()
    await delay(200)
    const initialFds = fileDescriptors(service.pid, base).total
    const initialRss = rss(service.pid)
    await focus(roots[0])
    await delay(1000)
    const active = subscriptions.size
    const fdDelta = fileDescriptors(service.pid, base).total - initialFds
    ignoredEvents = 0
    for (const root of roots) {
      for (const name of directories) {
        for (let i = 0; i < 20; i++) {
          writeFileSync(join(root, name, String(i)), 'churn')
        }
        await delay(20)
      }
    }
    await delay(3000)
    const activeEdit = await sourceLatency(roots[0])
    const rssDeltaMiB = Number(((rss(service.pid) - initialRss) / 1024 ** 2).toFixed(2))
    const idle = roots[9]
    assert.ok(!subscriptions.has(idle))
    writeFileSync(join(idle, 'src/app.ts'), 'while suspended')
    await focus(idle)
    // Model the editor's single post-install reconciliation read. The hook test checks dispatch.
    assert.equal(readFileSync(join(idle, 'src/app.ts'), 'utf8'), 'while suspended')
    await delay(1500)
    const resumedEdit = await sourceLatency(idle)
    if (failure) {
      throw failure
    }
    for (const subscription of subscriptions.values()) {
      await subscription.unsubscribe()
    }
    subscriptions.clear()
    await delay(200)
    const closed = fileDescriptors(service.pid, base)
    const closedFdDelta = closed.total - initialFds
    assert.equal(closed.workspace, 0, 'Root descriptors retained after unsubscribe')
    console.log(
      JSON.stringify({
        revision,
        backend,
        active,
        ignoredEvents,
        fdDelta,
        rssDeltaMiB,
        activeEdit,
        resumedEdit,
        closedFdDelta,
        retainedRootFds: closed.workspace
      })
    )
    if (revision === 'working-tree') {
      assert.equal(active, 1)
      assert.equal(ignoredEvents, 0)
    }
  } finally {
    for (const subscription of subscriptions.values()) {
      await subscription.unsubscribe()
    }
    await service.close()
    rmSync(base, { recursive: true, force: true })
  }
}

if (process.argv[2]) {
  await measure(process.argv[2])
} else {
  for (const revision of [baseline, 'working-tree']) {
    execFileSync(process.execPath, [import.meta.filename, revision], { stdio: 'inherit' })
  }
}
