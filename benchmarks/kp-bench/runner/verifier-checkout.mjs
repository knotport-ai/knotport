// Reads grading inputs (task spec, verifier tree, support modules) from a pinned base commit and
// materializes them into an isolated, read-only directory. Nothing here reads the working tree,
// so edits a candidate makes to its own checkout can never reach the grader.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'

export const TASK_SPEC_NAMES = ['task.yaml', 'task.yml', 'task.json']
export const VERIFIER_ENTRY_NAMES = ['verify.mjs', 'index.mjs']
const SCRIPT_EXTENSIONS = new Set(['.mjs', '.js', '.cjs'])
const RELATIVE_IMPORT_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g
]
const MAX_SUPPORT_FILES = 500
// Inherited git variables could point plumbing at another repository or object store.
const GIT_ENV_OVERRIDES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_CEILING_DIRECTORIES'
]

/**
 * A structured refusal: the runner declines to produce a score at all.
 */
export class VerifierRefusalError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'VerifierRefusalError'
    this.code = code
    this.details = details
  }
}

function gitEnv() {
  const env = { ...process.env }
  for (const name of GIT_ENV_OVERRIDES) {
    delete env[name]
  }
  return env
}

export function runGit(repoRoot, args, { encoding = 'utf8', input } = {}) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: encoding === 'buffer' ? undefined : encoding,
    env: gitEnv(),
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe']
  })
}

function tryGit(repoRoot, args) {
  try {
    return runGit(repoRoot, args).trim()
  } catch {
    return null
  }
}

export function resolveRepoRoot(startDir) {
  const toplevel = tryGit(startDir, ['rev-parse', '--show-toplevel'])
  if (!toplevel) {
    throw new VerifierRefusalError('repo_not_found', `Not inside a git repository: ${startDir}`, {
      startDir
    })
  }
  return realpathSync(toplevel)
}

export function resolveBaseCommit(repoRoot, baseRef) {
  if (typeof baseRef !== 'string' || baseRef.length === 0 || baseRef.startsWith('-')) {
    throw new VerifierRefusalError('base_ref_invalid', `Invalid base ref: ${String(baseRef)}`, {
      baseRef
    })
  }
  const commit = tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`])
  if (!commit) {
    throw new VerifierRefusalError(
      'base_ref_unresolved',
      `Base ref does not resolve to a commit: ${baseRef}`,
      { baseRef }
    )
  }
  return commit
}

export function baseObjectType(repoRoot, commit, relPath) {
  return tryGit(repoRoot, ['cat-file', '-t', `${commit}:${relPath}`])
}

function readBaseText(repoRoot, commit, relPath) {
  return runGit(repoRoot, ['cat-file', 'blob', `${commit}:${relPath}`])
}

function parseTaskText(fileName, raw) {
  return fileName.endsWith('.json') ? JSON.parse(raw) : parseYaml(raw)
}

function realpathWithExistingAncestor(targetPath) {
  const absolute = path.resolve(targetPath)
  const suffix = []
  let cursor = absolute
  while (!existsSync(cursor)) {
    const parent = path.dirname(cursor)
    if (parent === cursor) {
      return absolute
    }
    suffix.unshift(path.basename(cursor))
    cursor = parent
  }
  return suffix.length === 0 ? realpathSync(cursor) : path.join(realpathSync(cursor), ...suffix)
}

/**
 * Convert a caller-supplied path into a repo-relative POSIX path, refusing anything outside the
 * repository. Relative inputs are normalized lexically without touching the working tree so a
 * candidate cannot redirect base-ref lookups with a working-tree symlink.
 */
export function toRepoRelativePath(
  repoRoot,
  targetPath,
  { code = 'task_outside_repo', label = 'Task directory' } = {}
) {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
    throw new VerifierRefusalError(code, `${label} must be inside the repository: ${targetPath}`, {
      repoRoot,
      targetPath
    })
  }
  if (!path.isAbsolute(targetPath)) {
    const normalized = path.posix
      .normalize(targetPath.replaceAll('\\', '/'))
      .replace(/^\.\//, '')
      .replace(/\/+$/, '')
    if (
      normalized === '' ||
      normalized === '.' ||
      normalized === '..' ||
      normalized.startsWith('../') ||
      normalized.startsWith('/')
    ) {
      throw new VerifierRefusalError(
        code,
        `${label} must be inside the repository: ${targetPath}`,
        { repoRoot, taskDir: targetPath }
      )
    }
    return normalized
  }
  const resolved = realpathWithExistingAncestor(targetPath)
  const relative = path.relative(repoRoot, resolved)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new VerifierRefusalError(code, `${label} must be inside the repository: ${targetPath}`, {
      repoRoot,
      taskDir: targetPath
    })
  }
  return relative.split(path.sep).join('/')
}

/**
 * Locate the executable entry script inside a repo-relative verifier directory at the base commit.
 */
export function resolveVerifierEntryAtBase(repoRoot, commit, verifierRel) {
  if (baseObjectType(repoRoot, commit, verifierRel) !== 'tree') {
    throw new VerifierRefusalError(
      'verifier_missing',
      `No verifier directory at base: ${verifierRel}`,
      { verifierDir: verifierRel, baseCommit: commit }
    )
  }
  for (const name of VERIFIER_ENTRY_NAMES) {
    const entryRel = path.posix.join(verifierRel, name)
    if (baseObjectType(repoRoot, commit, entryRel) === 'blob') {
      return entryRel
    }
  }
  throw new VerifierRefusalError(
    'verifier_missing',
    `No verifier entry script (${VERIFIER_ENTRY_NAMES.join(', ')}) at ${commit}:${verifierRel}`,
    { verifierDir: verifierRel, baseCommit: commit }
  )
}

/**
 * Load the task spec exactly as committed at the base commit.
 */
export function readTaskSpecAtBase(repoRoot, commit, taskRel) {
  for (const name of TASK_SPEC_NAMES) {
    const specRel = path.posix.join(taskRel, name)
    if (baseObjectType(repoRoot, commit, specRel) !== 'blob') {
      continue
    }
    try {
      return { task: parseTaskText(name, readBaseText(repoRoot, commit, specRel)), specRel }
    } catch (error) {
      throw new VerifierRefusalError(
        'task_invalid',
        `Failed to parse ${specRel}: ${error.message}`,
        {
          specRel
        }
      )
    }
  }
  throw new VerifierRefusalError(
    'task_not_found',
    `No task spec (${TASK_SPEC_NAMES.join(', ')}) at ${commit}:${taskRel}`,
    { taskDir: taskRel, baseCommit: commit }
  )
}

/**
 * Find a task directory by id among the task specs committed at the base commit.
 */
export function findTaskDirById(repoRoot, commit, tasksRel, taskId) {
  const listing = tryGit(repoRoot, ['ls-tree', '-r', '--name-only', commit, '--', tasksRel]) ?? ''
  const specFiles = listing
    .split('\n')
    .filter((file) => TASK_SPEC_NAMES.includes(path.posix.basename(file)))
  for (const specRel of specFiles) {
    try {
      const task = parseTaskText(specRel, readBaseText(repoRoot, commit, specRel))
      if (task?.id === taskId) {
        return path.posix.dirname(specRel)
      }
    } catch {
      // A malformed sibling spec must not hide the requested task.
    }
  }
  throw new VerifierRefusalError(
    'task_not_found',
    `No task with id "${taskId}" under ${commit}:${tasksRel}`,
    { taskId, tasksDir: tasksRel, baseCommit: commit }
  )
}

/**
 * List every file under relPath at the base commit. Symlinks and submodules are refused because
 * they could point the grader outside the pinned tree.
 */
export function listBaseFiles(repoRoot, commit, relPath) {
  const raw = runGit(repoRoot, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', relPath])
  const entries = []
  for (const record of raw.split('\0')) {
    if (!record) {
      continue
    }
    const tab = record.indexOf('\t')
    const [mode, type, sha] = record.slice(0, tab).split(' ')
    const filePath = record.slice(tab + 1)
    if (type !== 'blob' || mode === '120000') {
      throw new VerifierRefusalError(
        'verifier_unsafe_entry',
        `Refusing to materialize ${filePath}: ${type === 'blob' ? 'symlink' : type} entries are not allowed`,
        { path: filePath, mode, type }
      )
    }
    entries.push({ path: filePath, sha, executable: mode === '100755' })
  }
  return entries
}

function readBlobs(repoRoot, shas) {
  if (shas.length === 0) {
    return new Map()
  }
  const output = runGit(repoRoot, ['cat-file', '--batch'], {
    encoding: 'buffer',
    input: `${shas.join('\n')}\n`
  })
  const blobs = new Map()
  let offset = 0
  for (const sha of shas) {
    const headerEnd = output.indexOf(0x0a, offset)
    const [objectSha, type, size] = output.subarray(offset, headerEnd).toString('utf8').split(' ')
    if (objectSha !== sha || type !== 'blob') {
      throw new VerifierRefusalError('verifier_read_failed', `Could not read blob ${sha}`, { sha })
    }
    const start = headerEnd + 1
    const end = start + Number(size)
    blobs.set(sha, output.subarray(start, end))
    offset = end + 1
  }
  return blobs
}

/**
 * Write base-commit blobs under destRoot, mirroring their repo-relative paths.
 */
export function writeBaseFiles(repoRoot, entries, destRoot) {
  const blobs = readBlobs(repoRoot, [...new Set(entries.map((entry) => entry.sha))])
  for (const entry of entries) {
    const target = path.join(destRoot, ...entry.path.split('/'))
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, blobs.get(entry.sha))
    chmodSync(target, entry.executable ? 0o755 : 0o644)
  }
}

function relativeImportsOf(source) {
  const specifiers = new Set()
  for (const pattern of RELATIVE_IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      specifiers.add(match[1])
    }
  }
  return specifiers
}

/**
 * Collect base-commit modules that the extracted scripts import by relative path, transitively.
 * Shared helpers (for example runner/track-d-verdict.mjs) therefore also come from the base
 * commit; nothing is loaded from the working tree.
 */
const EXEC_SCRIPTS_PATTERN =
  /^\s*export\s+const\s+EXEC_SCRIPTS\s*=\s*Object\.freeze\(\s*\[([^\]]*)\]\s*\)/m

/**
 * Repo-relative scripts a verifier runs as child processes, declared as
 * `export const EXEC_SCRIPTS = Object.freeze(['path/from/repo/root.mjs'])`. They are graded from
 * the base ref like imports, so a candidate can never swap the script a verifier executes.
 */
export function declaredExecScripts(source) {
  const match = EXEC_SCRIPTS_PATTERN.exec(source)
  if (!match) {
    return []
  }
  return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(([, raw]) => {
    const normalized = path.posix.normalize(raw)
    if (path.posix.isAbsolute(normalized) || normalized.startsWith('../')) {
      throw new VerifierRefusalError(
        'verifier_invalid',
        `EXEC_SCRIPTS entries must be repo-relative paths: ${raw}`,
        { script: raw }
      )
    }
    return normalized
  })
}

/**
 * Copy every module a verifier needs from the base commit: relative imports, followed
 * transitively, plus declared EXEC_SCRIPTS and their own imports.
 */
export function collectSupportModules(repoRoot, commit, entries, destRoot) {
  const known = new Set(entries.map((entry) => entry.path))
  const queue = entries.map((entry) => entry.path)
  const support = []
  const add = (resolved, { required }) => {
    if (known.has(resolved)) {
      return
    }
    known.add(resolved)
    const [entry] =
      baseObjectType(repoRoot, commit, resolved) === 'blob'
        ? listBaseFiles(repoRoot, commit, resolved)
        : []
    if (!entry) {
      if (required) {
        throw new VerifierRefusalError(
          'verifier_missing',
          `Declared verifier script is missing at base: ${resolved}`,
          { script: resolved, commit }
        )
      }
      return
    }
    writeBaseFiles(repoRoot, [entry], destRoot)
    support.push(entry.path)
    queue.push(entry.path)
    if (support.length > MAX_SUPPORT_FILES) {
      throw new VerifierRefusalError(
        'verifier_support_too_large',
        `Verifier imports more than ${MAX_SUPPORT_FILES} support modules`,
        {}
      )
    }
  }
  while (queue.length > 0) {
    const current = queue.shift()
    if (!SCRIPT_EXTENSIONS.has(path.posix.extname(current))) {
      continue
    }
    const source = readFileSync(path.join(destRoot, ...current.split('/')), 'utf8')
    for (const script of declaredExecScripts(source)) {
      add(script, { required: true })
    }
    for (const specifier of relativeImportsOf(source)) {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(current), specifier.split(/[?#]/)[0])
      )
      if (!resolved.startsWith('../')) {
        add(resolved, { required: false })
      }
    }
  }
  return support.toSorted()
}

/** SHA-256 over the base-ref bytes of every support module and executed script. */
export function computeSupportClosureSha(destRoot, supportPaths) {
  const hash = createHash('sha256')
  for (const relative of [...supportPaths].toSorted()) {
    const content = readFileSync(path.join(destRoot, ...relative.split('/')))
    hash.update(`${relative}\0${createHash('sha256').update(content).digest('hex')}\n`)
  }
  return hash.digest('hex')
}

/**
 * Let bare package imports resolve through the grader checkout's node_modules (never the
 * candidate's).
 */
export function linkGradingNodeModules(graderRoot, destRoot) {
  const source = path.join(graderRoot, 'node_modules')
  if (!existsSync(source)) {
    return false
  }
  symlinkSync(
    source,
    path.join(destRoot, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  return true
}

function walkTree(root, visit) {
  const stat = lstatSync(root)
  if (stat.isSymbolicLink()) {
    return
  }
  if (stat.isDirectory()) {
    for (const name of readdirSync(root)) {
      walkTree(path.join(root, name), visit)
    }
  }
  visit(root, stat)
}

/**
 * Equivalent of `chmod -R a-w`: strip every write bit, files and directories alike.
 */
export function makeTreeReadOnly(root) {
  walkTree(root, (entry, stat) => chmodSync(entry, stat.mode & 0o555))
}

function makeTreeWritable(root) {
  walkTree(root, (entry, stat) => chmodSync(entry, (stat.mode | 0o200) & 0o7777))
}

/**
 * Materialize any repo-relative directory (such as a verifier or exporter tree) strictly from
 * the pinned base commit into destRoot, including transitive support modules and EXEC_SCRIPTS.
 */
export function checkoutBaseTree(
  repoRoot,
  commit,
  relPath,
  destRoot,
  { graderRoot = null, readOnly = true } = {}
) {
  if (baseObjectType(repoRoot, commit, relPath) !== 'tree') {
    throw new VerifierRefusalError('verifier_missing', `No tree at base: ${relPath}`, {
      relPath,
      baseCommit: commit
    })
  }
  const gitTreeSha = runGit(repoRoot, ['rev-parse', `${commit}:${relPath}`]).trim()
  const entries = listBaseFiles(repoRoot, commit, relPath)
  if (entries.length === 0) {
    throw new VerifierRefusalError('verifier_missing', `Base directory is empty: ${relPath}`, {
      relPath,
      baseCommit: commit
    })
  }
  writeBaseFiles(repoRoot, entries, destRoot)
  const supportModules = collectSupportModules(repoRoot, commit, entries, destRoot)
  const supportClosureSha = computeSupportClosureSha(destRoot, supportModules)
  if (graderRoot) {
    linkGradingNodeModules(graderRoot, destRoot)
  }
  if (readOnly) {
    makeTreeReadOnly(destRoot)
  }
  return { entries, gitTreeSha, supportModules, supportClosureSha }
}

/**
 * Remove a sandbox directory even after makeTreeReadOnly stripped its write bits.
 */
export function removeSandbox(root) {
  if (!root || !existsSync(root)) {
    return
  }
  try {
    makeTreeWritable(root)
  } catch {
    // Best effort: rmSync below reports anything that is still in the way.
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
}
