#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  readlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MIGRATION_MANIFEST_FILENAME = '.knotport-migration-manifest.json'

const PERSISTED_TOP_LEVEL_ENTRIES = [
  'profiles',
  'knotport-profile-index.json',
  'knotport-profile-index.json.bak',
  'agent-session-attachments',
  'bot-linked-skills',
  'bot-memory-history',
  'chat-scratch',
  'claude-live-rate-limits.json',
  'bot-look-around.json',
  'codex-hook-trust.json',
  'codex-pane-accounts.json',
  'knotport-usage-worktree-history.json',
  'skill-installs',
  'plugins-data',
  'speech-models',
  'agent-browser-config.json',
  'agent-session-authority.key',
  'knotport-e2ee-keypair.json',
  'host-installation.json',
  'agent-hooks',
  'claude-agent-view',
  'claude-hook-plugin',
  'codex-real-home-hooks',
  'codex-runtime-home',
  'terminal-history'
]

const EXCLUDED_TOP_LEVEL_NAMES = new Set([
  '.profile-state-access',
  'Cache',
  'Code Cache',
  'Crashpad',
  'DevToolsActivePort',
  'Extension State',
  'GPUCache',
  'GPUPersistentCache',
  'IndexedDB',
  'Local State',
  'Local Storage',
  'Network Persistent State',
  'Partitions',
  'Preferences',
  'Session Storage',
  'Shared Dictionary',
  'TransportSecurity',
  'VideoDecodeStats',
  'WebStorage',
  'cli',
  'daemon',
  'declarative_performance_observer.db',
  'knotport-runtime.json',
  'knotportd.lock',
  'logs',
  'provider-processes'
])

const EXCLUDED_TOP_LEVEL_PREFIXES = [
  'Singleton',
  'Dawn',
  'Graphite',
  'DIPS',
  'Cookies',
  'Trust Tokens'
]

const SQLITE_EXTENSIONS = ['.db', '.sqlite', '.sqlite3']
const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']

export function isExcludedTopLevelName(name) {
  if (EXCLUDED_TOP_LEVEL_NAMES.has(name)) {
    return true
  }
  if (/^o-.*\.sock$/.test(name) || name.endsWith('.sock') || name.endsWith('.lock')) {
    return true
  }
  if (EXCLUDED_TOP_LEVEL_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    return true
  }
  if (SQLITE_SIDECAR_SUFFIXES.some((suffix) => name.endsWith(suffix))) {
    return true
  }
  return false
}

function isSqliteDatabaseFilename(name) {
  return SQLITE_EXTENSIONS.some((ext) => name.endsWith(ext))
}

function isSqliteSidecarFilename(name) {
  return SQLITE_SIDECAR_SUFFIXES.some((suffix) => name.endsWith(suffix))
}

function isProfileStateBackupFilename(name) {
  return /\.db\.backup\.[^/]+\.db$/i.test(name)
}

function normalizePosixPath(value) {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$/u, '')
  return normalized || '/'
}

export function rewriteBotPathString(value, sourceBotsRoot, targetBotsRoot) {
  if (typeof value !== 'string') {
    return { value, changed: false }
  }
  const srcNorm = normalizePosixPath(sourceBotsRoot)
  const dstNorm = normalizePosixPath(targetBotsRoot)
  if (srcNorm === dstNorm) {
    return { value, changed: false }
  }
  const valueNorm = normalizePosixPath(value)
  if (valueNorm === srcNorm) {
    return { value: dstNorm, changed: true }
  }
  const prefix = `${srcNorm}/`
  if (valueNorm.startsWith(prefix)) {
    return { value: `${dstNorm}${valueNorm.slice(srcNorm.length)}`, changed: true }
  }
  return { value, changed: false }
}

function isPathInsideOrEqual(candidatePath, basePath) {
  const rel = relative(resolve(basePath), resolve(candidatePath))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith('/'))
}

export function parseMigrateArgs(argv = process.argv.slice(2)) {
  const options = {
    source: join(homedir(), 'Library', 'Application Support', 'knotport-dev'),
    sourceBots: join(homedir(), '.knotport', 'bots'),
    target: join(homedir(), 'Library', 'Application Support', 'Knotport Next Preview'),
    force: false
  }
  const flagMap = { '--source': 'source', '--source-bots': 'sourceBots', '--target': 'target' }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--force') {
      options.force = true
      continue
    }
    const eqIdx = arg.indexOf('=')
    const flag = eqIdx !== -1 ? arg.slice(0, eqIdx) : arg
    const field = flagMap[flag]
    if (!field) {
      throw new Error(`Unknown argument: ${arg}`)
    }
    const value = eqIdx !== -1 ? arg.slice(eqIdx + 1) : argv[++i]
    if (!value || (eqIdx === -1 && value.startsWith('--'))) {
      throw new Error(`Missing value for ${flag}`)
    }
    options[field] = value
  }
  return options
}

function discoverSqliteDatabases(sourceDir) {
  const results = []

  const topEntries = readdirSync(sourceDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )
  for (const entry of topEntries) {
    if (isExcludedTopLevelName(entry.name)) {
      continue
    }
    if (
      entry.isFile() &&
      isSqliteDatabaseFilename(entry.name) &&
      !isProfileStateBackupFilename(entry.name)
    ) {
      results.push(entry.name)
    }
  }

  const walkSubtree = (relDir) => {
    const absDir = join(sourceDir, relDir)
    if (!existsSync(absDir)) {
      return
    }
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )
    for (const entry of entries) {
      const relPath = join(relDir, entry.name)
      if (entry.isDirectory()) {
        walkSubtree(relPath)
      } else if (
        entry.isFile() &&
        isSqliteDatabaseFilename(entry.name) &&
        !isProfileStateBackupFilename(entry.name)
      ) {
        results.push(relPath)
      }
    }
  }

  walkSubtree('profiles')
  walkSubtree('agent-hooks')
  return results
}

const PYTHON_ONLINE_BACKUP_SCRIPT = `
import json, os, sqlite3, sys, urllib.parse

src_path = sys.argv[1]
dst_path = sys.argv[2]

os.makedirs(os.path.dirname(dst_path), exist_ok=True)
for sidecar in ("", "-wal", "-shm", "-journal"):
    candidate = dst_path + sidecar
    if os.path.exists(candidate):
        os.remove(candidate)

encoded = urllib.parse.quote(src_path, safe="/")
uri = f"file:{encoded}?mode=ro"
try:
    src = sqlite3.connect(uri, uri=True, timeout=30)
except sqlite3.OperationalError:
    if not os.path.exists(src_path + "-wal") and not os.path.exists(src_path + "-shm"):
        src = sqlite3.connect(f"file:{encoded}?mode=ro&immutable=1", uri=True, timeout=30)
    else:
        raise

dst = sqlite3.connect(dst_path)
try:
    src.backup(dst)
finally:
    src.close()

rows = dst.execute("PRAGMA integrity_check").fetchall()
dst.close()

checks = [row[0] for row in rows]
if checks != ["ok"]:
    raise RuntimeError(f"SQLite integrity_check failed for {dst_path}: {checks}")

print(json.dumps({"integrityCheck": "ok", "bytes": os.path.getsize(dst_path)}))
`

function snapshotSqliteDatabaseReadOnly(sourceDbPath, targetDbPath) {
  const result = spawnSync(
    'python3',
    ['-c', PYTHON_ONLINE_BACKUP_SCRIPT, sourceDbPath, targetDbPath],
    {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    }
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(
      `SQLite online backup failed for ${sourceDbPath}: ${result.stderr || result.stdout || `exit ${result.status}`}`
    )
  }
  const parsed = JSON.parse(result.stdout.trim())
  try {
    chmodSync(targetDbPath, statSync(sourceDbPath).mode & 0o777)
  } catch {
    // Best-effort permission copy on destination only.
  }
  return parsed
}

function copyTreeFiltered(sourcePath, targetPath, options = {}) {
  const { skipSqliteFiles = true, skipLockFiles = true } = options
  const stats = lstatSync(sourcePath)
  if (stats.isSocket() || stats.isFIFO() || stats.isCharacterDevice() || stats.isBlockDevice()) {
    return 0
  }
  if (stats.isSymbolicLink()) {
    mkdirSync(dirname(targetPath), { recursive: true })
    rmSync(targetPath, { recursive: true, force: true })
    symlinkSync(readlinkSync(sourcePath), targetPath)
    return 1
  }
  if (stats.isFile()) {
    const name = basename(sourcePath)
    if (skipLockFiles && (name.endsWith('.lock') || name === 'index.lock')) {
      return 0
    }
    if (
      skipSqliteFiles &&
      (isSqliteDatabaseFilename(name) ||
        isSqliteSidecarFilename(name) ||
        isProfileStateBackupFilename(name))
    ) {
      return 0
    }
    mkdirSync(dirname(targetPath), { recursive: true })
    copyFileSync(sourcePath, targetPath)
    try {
      chmodSync(targetPath, stats.mode & 0o777)
    } catch {
      // Best-effort permission copy on destination only.
    }
    return 1
  }
  if (stats.isDirectory()) {
    mkdirSync(targetPath, { recursive: true })
    let count = 0
    for (const entry of readdirSync(sourcePath, { withFileTypes: true })) {
      if (skipLockFiles && (entry.name.endsWith('.lock') || entry.name === 'index.lock')) {
        continue
      }
      if (entry.name.endsWith('.sock')) {
        continue
      }
      count += copyTreeFiltered(join(sourcePath, entry.name), join(targetPath, entry.name), options)
    }
    return count
  }
  return 0
}

const PYTHON_REWRITE_PROFILE_STATE_SCRIPT = `
import hashlib, json, sqlite3, sys

db_path = sys.argv[1]
source_bots = sys.argv[2].replace("\\\\", "/").rstrip("/")
target_bots = sys.argv[3].replace("\\\\", "/").rstrip("/")

def rewrite_path(val):
    if not isinstance(val, str):
        return val, False
    norm = val.replace("\\\\", "/").rstrip("/")
    if norm == source_bots:
        return target_bots, True
    prefix = source_bots + "/"
    if norm.startswith(prefix):
        return target_bots + norm[len(source_bots):], True
    return val, False

def rewrite_tree(obj):
    rewrites = 0
    if isinstance(obj, list):
        out = []
        for item in obj:
            new_item, count = rewrite_tree(item)
            out.append(new_item)
            rewrites += count
        return out, rewrites
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k in ("parentPath", "folderPath", "botsRoot") and isinstance(v, str):
                new_val, changed = rewrite_path(v)
                out[k] = new_val
                if changed:
                    rewrites += 1
            else:
                new_val, count = rewrite_tree(v)
                out[k] = new_val
                rewrites += count
        return out, rewrites
    return obj, 0

con = sqlite3.connect(db_path)
cur = con.cursor()
tables = {row[0] for row in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
total_rewrites = 0
bot_count = 0
rewritten_domains = []

if "profile_state_documents" in tables:
    rows = cur.execute(
        "SELECT domain, payload FROM profile_state_documents WHERE domain IN ('projectGroups', 'folderWorkspaces', 'bots')"
    ).fetchall()
    for domain, payload in rows:
        data = json.loads(payload)
        if domain == "bots" and isinstance(data, list):
            bot_count = len(data)
            continue
        updated, count = rewrite_tree(data)
        if count > 0:
            new_payload = json.dumps(updated, separators=(",", ":"), ensure_ascii=False)
            new_hash = hashlib.sha256(new_payload.encode("utf-8")).hexdigest()
            cur.execute(
                "UPDATE profile_state_documents SET payload = ?, content_hash = ? WHERE domain = ?",
                (new_payload, new_hash, domain),
            )
            total_rewrites += count
            rewritten_domains.append(domain)
    con.commit()

checks = [row[0] for row in cur.execute("PRAGMA integrity_check").fetchall()]
con.close()
if checks != ["ok"]:
    raise RuntimeError(f"Post-rewrite integrity_check failed for {db_path}: {checks}")

print(json.dumps({
    "rewrites": total_rewrites,
    "botCount": bot_count,
    "rewrittenDomains": rewritten_domains,
    "integrityCheck": "ok"
}))
`

function rewriteProfileStateSqliteBotsPaths(dbPath, sourceBotsRoot, targetBotsRoot) {
  const result = spawnSync(
    'python3',
    ['-c', PYTHON_REWRITE_PROFILE_STATE_SCRIPT, dbPath, sourceBotsRoot, targetBotsRoot],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(
      `Failed rewriting Bots paths in ${dbPath}: ${result.stderr || result.stdout || `exit ${result.status}`}`
    )
  }
  return JSON.parse(result.stdout.trim())
}

function rewriteJsonBotPathsInValue(value, sourceBotsRoot, targetBotsRoot) {
  let rewrites = 0
  if (Array.isArray(value)) {
    const out = value.map((item) => {
      const next = rewriteJsonBotPathsInValue(item, sourceBotsRoot, targetBotsRoot)
      rewrites += next.rewrites
      return next.value
    })
    return { value: out, rewrites }
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      if (
        (key === 'parentPath' || key === 'folderPath' || key === 'botsRoot') &&
        typeof entry === 'string'
      ) {
        const replaced = rewriteBotPathString(entry, sourceBotsRoot, targetBotsRoot)
        out[key] = replaced.value
        if (replaced.changed) {
          rewrites += 1
        }
      } else {
        const next = rewriteJsonBotPathsInValue(entry, sourceBotsRoot, targetBotsRoot)
        out[key] = next.value
        rewrites += next.rewrites
      }
    }
    return { value: out, rewrites }
  }
  return { value, rewrites }
}

function rewriteJsonFilesInProfiles(targetDir, sourceBotsRoot, targetBotsRoot) {
  const rewrittenFiles = []
  let totalRewrites = 0

  const candidates = []
  const rootDataJson = join(targetDir, 'knotport-data.json')
  if (existsSync(rootDataJson)) {
    candidates.push(rootDataJson)
  }

  const walk = (dir) => {
    if (!existsSync(dir)) {
      return
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        candidates.push(fullPath)
      }
    }
  }
  walk(join(targetDir, 'profiles'))

  for (const filePath of candidates) {
    const raw = readFileSync(filePath, 'utf8')
    if (!raw.includes(normalizePosixPath(sourceBotsRoot))) {
      continue
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      continue
    }
    const { value, rewrites } = rewriteJsonBotPathsInValue(parsed, sourceBotsRoot, targetBotsRoot)
    if (rewrites > 0) {
      writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
      totalRewrites += rewrites
      rewrittenFiles.push(relative(targetDir, filePath))
    }
  }

  return { totalRewrites, rewrittenFiles }
}

export function migrateProfileSnapshot(options) {
  const sourceDir = resolve(options.source)
  const sourceBotsDir = resolve(options.sourceBots)
  const targetDir = resolve(options.target)
  const targetBotsDir = join(targetDir, 'bots')
  const force = Boolean(options.force)

  if (!existsSync(sourceDir)) {
    throw new Error(`Source userData directory does not exist: ${sourceDir}`)
  }
  if (isPathInsideOrEqual(targetDir, sourceDir) || isPathInsideOrEqual(sourceDir, targetDir)) {
    throw new Error(`Refusing migration: target (${targetDir}) overlaps source (${sourceDir})`)
  }
  if (
    existsSync(sourceBotsDir) &&
    (isPathInsideOrEqual(targetDir, sourceBotsDir) || isPathInsideOrEqual(sourceBotsDir, targetDir))
  ) {
    throw new Error(
      `Refusing migration: target (${targetDir}) overlaps source bots (${sourceBotsDir})`
    )
  }

  const manifestPath = join(targetDir, MIGRATION_MANIFEST_FILENAME)
  if (existsSync(manifestPath) && !force) {
    const existing = JSON.parse(readFileSync(manifestPath, 'utf8'))
    console.log(
      `[migrate-profile-snapshot] Target already migrated (${manifestPath}); pass --force to refresh.`
    )
    return { skipped: true, manifestPath, manifest: existing }
  }

  mkdirSync(targetDir, { recursive: true, mode: 0o700 })

  // 1. Online read-only SQLite backups + integrity verification.
  const sqliteRelativePaths = discoverSqliteDatabases(sourceDir)
  const sqliteBackups = []
  for (const relPath of sqliteRelativePaths) {
    const srcDb = join(sourceDir, relPath)
    const dstDb = join(targetDir, relPath)
    const result = snapshotSqliteDatabaseReadOnly(srcDb, dstDb)
    sqliteBackups.push({
      relativePath: relPath.split(sep).join('/'),
      integrityCheck: result.integrityCheck,
      bytes: result.bytes
    })
  }

  // 2. Copy persisted workspace/app state (excluding all live/ephemeral runtime & cache entries).
  const copiedEntries = []
  for (const entryName of PERSISTED_TOP_LEVEL_ENTRIES) {
    if (isExcludedTopLevelName(entryName)) {
      continue
    }
    const srcPath = join(sourceDir, entryName)
    if (!existsSync(srcPath)) {
      continue
    }
    const dstPath = join(targetDir, entryName)
    const copiedFileCount = copyTreeFiltered(srcPath, dstPath, {
      skipSqliteFiles: true,
      skipLockFiles: true
    })
    copiedEntries.push({ entry: entryName, copiedFileCount })
  }

  // 3. Isolate Bots folder into <target>/bots and rewrite Bots paths ONLY inside <target>.
  const botFolders = []
  if (existsSync(sourceBotsDir)) {
    if (force && existsSync(targetBotsDir)) {
      rmSync(targetBotsDir, { recursive: true, force: true })
    }
    copyTreeFiltered(sourceBotsDir, targetBotsDir, {
      skipSqliteFiles: false,
      skipLockFiles: true
    })
    for (const entry of readdirSync(targetBotsDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        botFolders.push(entry.name)
      }
    }
  }

  let botPathRewriteCount = 0
  let profileBotRecordsCount = 0
  const rewrittenFiles = []

  for (const backup of sqliteBackups) {
    if (basename(backup.relativePath) !== 'profile-state.db') {
      continue
    }
    const dstProfileDb = join(targetDir, backup.relativePath)
    const rewriteResult = rewriteProfileStateSqliteBotsPaths(
      dstProfileDb,
      sourceBotsDir,
      targetBotsDir
    )
    botPathRewriteCount += rewriteResult.rewrites
    profileBotRecordsCount += rewriteResult.botCount
    if (rewriteResult.rewrites > 0) {
      rewrittenFiles.push(backup.relativePath)
    }
  }

  const jsonRewrite = rewriteJsonFilesInProfiles(targetDir, sourceBotsDir, targetBotsDir)
  botPathRewriteCount += jsonRewrite.totalRewrites
  rewrittenFiles.push(...jsonRewrite.rewrittenFiles)

  const manifest = {
    schemaVersion: 1,
    migratedAt: new Date().toISOString(),
    source: sourceDir,
    sourceBots: sourceBotsDir,
    target: targetDir,
    targetBots: targetBotsDir,
    sqliteBackups,
    copiedEntries,
    botFolders,
    profileBotRecordsCount,
    botPathRewriteCount,
    rewrittenFiles: [...new Set(rewrittenFiles)].sort()
  }

  const tempManifestPath = `${manifestPath}.tmp.${process.pid}`
  writeFileSync(tempManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  renameSync(tempManifestPath, manifestPath)

  console.log(
    `[migrate-profile-snapshot] Migrated ${sqliteBackups.length} SQLite DBs (all integrity_check=ok), ` +
      `${copiedEntries.length} persisted entries, ${botFolders.length} bot folders, ` +
      `and ${botPathRewriteCount} bot path rewrites into ${targetDir}`
  )

  return { skipped: false, manifestPath, manifest }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrateProfileSnapshot(parseMigrateArgs())
}
