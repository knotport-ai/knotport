// Advances a benchmark repository's base branch mid-run with one drift commit, the way an upstream
// merge would. It writes through git plumbing (a private index, commit-tree, and a compare-and-swap
// update-ref), so no working tree or index is touched, and it uses a fixed identity and dates
// derived from the parent commit, so the same drift on the same base always yields the same SHA.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CONDITION_KIND = 'base-drift'
const DRIFT_IDENTITY = { name: 'KP-Bench Drift', email: 'kp-bench-drift@example.invalid' }
const DRIFT_DELAY_SECONDS = 60
// Inherited git variables could redirect plumbing to another repository or index.
const GIT_ENV_OVERRIDES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR'
]

export class BaseDriftRefusal extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'BaseDriftRefusal'
    this.details = details
  }
}

function gitEnv(extra = {}) {
  const env = { ...process.env }
  for (const name of GIT_ENV_OVERRIDES) {
    delete env[name]
  }
  return { ...env, ...extra }
}

function git(repo, args, { env, input } = {}) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: env ?? gitEnv(),
    input,
    stdio: ['pipe', 'pipe', 'pipe']
  }).trim()
}

/** Repo-relative POSIX paths only: no absolute paths, `..` segments, or `.git` entries. */
export function assertSafeDriftPath(filePath) {
  const segments = filePath.split('/')
  if (
    filePath.startsWith('/') ||
    filePath.includes('\\') ||
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..' || segment === '.git'
    )
  ) {
    throw new BaseDriftRefusal(`Unsafe drift path: ${filePath}`, { path: filePath })
  }
}

/** The files a drift commit writes; a condition without files gets one seeded marker file. */
export function driftFiles(condition) {
  if (Array.isArray(condition.files) && condition.files.length > 0) {
    return condition.files.map((file) => ({ path: file.path, content: file.content }))
  }
  const trigger = JSON.stringify(condition.at ?? {})
  return [
    {
      path: 'KPBENCH_BASE_DRIFT.md',
      content: `# Base drift\n\nInjected by KP-Bench at ${trigger}.\n`
    }
  ]
}

function checkedOutIn(repo, ref) {
  const listing = git(repo, ['worktree', 'list', '--porcelain'])
  return listing
    .split('\n\n')
    .filter((block) => block.split('\n').includes(`branch ${ref}`))
    .map((block) => block.split('\n')[0].replace(/^worktree /, ''))
}

/**
 * Base-drift controller. `fire()` commits the drift on top of the branch and moves the branch
 * only if it still points at the commit the drift was built on. `dispose()` rolls the branch
 * back when `revertOnDispose` is set and nothing else moved it meanwhile.
 */
export class BaseDriftInjector {
  constructor(
    condition,
    { repoPath, branch, allowCheckedOut = false, revertOnDispose = false } = {}
  ) {
    if (condition?.kind !== CONDITION_KIND) {
      throw new Error(`BaseDriftInjector needs a ${CONDITION_KIND} condition`)
    }
    if (!repoPath) {
      throw new Error('BaseDriftInjector needs the benchmark repoPath')
    }
    this.kind = CONDITION_KIND
    this.condition = condition
    this.repoPath = repoPath
    this.branch = condition.branch ?? branch ?? 'main'
    this.allowCheckedOut = allowCheckedOut
    this.revertOnDispose = revertOnDispose
    this.files = driftFiles(condition)
    this.result = null
    for (const file of this.files) {
      assertSafeDriftPath(file.path)
    }
  }

  get ref() {
    return `refs/heads/${this.branch}`
  }

  async fire() {
    const previousSha = git(this.repoPath, ['rev-parse', '--verify', `${this.ref}^{commit}`])
    const worktrees = checkedOutIn(this.repoPath, this.ref)
    if (worktrees.length > 0 && !this.allowCheckedOut) {
      throw new BaseDriftRefusal(
        `Refusing to move ${this.branch}: it is checked out in ${worktrees.join(', ')}`,
        { branch: this.branch, worktrees }
      )
    }
    const parentTime = Number(git(this.repoPath, ['show', '-s', '--format=%ct', previousSha]))
    const date = `${parentTime + DRIFT_DELAY_SECONDS} +0000`
    const indexDir = mkdtempSync(path.join(os.tmpdir(), 'kp-bench-drift-index-'))
    try {
      const env = gitEnv({
        GIT_INDEX_FILE: path.join(indexDir, 'index'),
        GIT_AUTHOR_NAME: DRIFT_IDENTITY.name,
        GIT_AUTHOR_EMAIL: DRIFT_IDENTITY.email,
        GIT_COMMITTER_NAME: DRIFT_IDENTITY.name,
        GIT_COMMITTER_EMAIL: DRIFT_IDENTITY.email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date
      })
      git(this.repoPath, ['read-tree', previousSha], { env })
      for (const file of this.files) {
        const blob = git(this.repoPath, ['hash-object', '-w', '--stdin'], { input: file.content })
        git(
          this.repoPath,
          ['update-index', '--add', '--cacheinfo', `100644,${blob},${file.path}`],
          { env }
        )
      }
      const tree = git(this.repoPath, ['write-tree'], { env })
      const message = this.condition.commitMessage ?? 'KP-Bench base drift'
      const newSha = git(this.repoPath, ['commit-tree', tree, '-p', previousSha, '-F', '-'], {
        env,
        input: `${message}\n`
      })
      git(this.repoPath, ['update-ref', '-m', 'kp-bench base drift', this.ref, newSha, previousSha])
      this.result = {
        branch: this.branch,
        previousSha,
        newSha,
        files: this.files.map((file) => file.path)
      }
      return this.result
    } finally {
      rmSync(indexDir, { recursive: true, force: true })
    }
  }

  async dispose() {
    if (!this.revertOnDispose || !this.result) {
      return { reverted: false }
    }
    try {
      git(this.repoPath, [
        'update-ref',
        '-m',
        'kp-bench base drift revert',
        this.ref,
        this.result.previousSha,
        this.result.newSha
      ])
      return { reverted: true }
    } catch {
      return { reverted: false }
    }
  }
}
