#!/usr/bin/env node
// Seeds an empty dev profile with a slim copy of another Knotport profile's durable configuration.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { copyPrivateTree } from '../../artifact-storage/reflink-copy/space-sharing-copy.mjs'
import {
  getAppDataDir,
  getSharedDevUserDataPath,
  getWorktreeDevProfilesRoot,
  readDevInstanceRecord,
  resolveDevProfile,
  sameFilesystemPath
} from '../instance-isolation/dev-instance-isolation.mjs'
import { isProcessAlive } from '../remote-session-cleanup/remote-agent-session-process-cleanup.mjs'

// Allowlist of profile-state domains: projects, workspaces, bots, settings, and SSH targets.
// Terminal sessions and PTY leases stay behind; automations are seeded disabled so they never run twice.
export const SEEDED_PROFILE_STATE_DOMAINS = [
  'schemaVersion',
  'repos',
  'projects',
  'projectHostSetups',
  'projectGroups',
  'folderWorkspaces',
  'sparsePresetsByRepo',
  'worktreeMeta',
  'worktreeMetaByIdentity',
  'worktreeIdentityAliases',
  'worktreeLineageById',
  'workspaceLineageByChildKey',
  'bots',
  'defaultBotsSeeded',
  'botsPermissionDefaultMigrated',
  'automations',
  'settings',
  'ui',
  'onboarding',
  'sshTargets',
  'sshTargetGenerationCounter',
  'deletedSshConfigAliases',
  'removedSshTargetTombstones'
]
export const SEED_PROFILE_FLAG = '--seed-profile'
export const NO_SEED_PROFILE_FLAG = '--no-seed-profile'
const LOOK_AROUND_EVERY_CHOICES = new Set(['every-4h', 'every-2h', 'twice-daily', 'mornings'])
const LOOK_AROUND_FOCUS_MAX_LENGTH = 500
const TIDY_UP_EVERY_CHOICES = new Set(['night', 'week'])
// Knotport account session (encrypted with the app's safeStorage key).
const SEEDED_PROFILE_FILES = ['account-session.json.enc']
// Why Local State: on Windows it holds the DPAPI-wrapped key that decrypts safeStorage secrets.
const SEEDED_ROOT_FILES = ['Local State']
const PROFILE_INDEX_FILE = 'knotport-profile-index.json'
const LEGACY_DATA_FILE = 'knotport-data.json'
const PROFILE_STATE_DATABASE_FILE = 'profile-state.db'
const PROFILE_STATE_AUTHORITY_FILE = 'profile-state.db.authority'
const SEEDED_UI_SIDEBAR_WIDTH = 232
const SEEDED_UI_RIGHT_SIDEBAR_WIDTH = 288
// Why kept: the automation runs tables back this domain and live outside the document tables.
const PRUNE_EXEMPT_DOMAINS = ['automationRuns']
const SEEDED_ROOT_SQLITE_SNAPSHOTS = [
  {
    file: 'agent-session-domain.db',
    settle: settleSeededAgentSessions,
    statements: [
      ['journal_queue_cards', 'DELETE FROM journal_queue_cards'],
      ['pr_pending_actions', 'DELETE FROM pr_pending_actions'],
      ['pr_pending_heads', 'DELETE FROM pr_pending_heads']
    ]
  },
  {
    file: 'bot-items.sqlite',
    statements: [['bot_pr_watches', 'DELETE FROM bot_pr_watches']]
  },
  { file: 'bot-work.sqlite', statements: [] },
  { file: 'agent-model-catalog.db', statements: [] },
  {
    file: 'orchestration.db',
    statements: [
      [
        'messages',
        'UPDATE messages SET read=1, delivered_at=COALESCE(delivered_at, created_at) WHERE read=0 OR delivered_at IS NULL'
      ],
      ['deliveries', 'DELETE FROM deliveries'],
      ['structured_mail_sends', 'DELETE FROM structured_mail_sends'],
      ['mail_wake_attempts', 'DELETE FROM mail_wake_attempts'],
      ['unread_worker_report_dispatches', 'DELETE FROM unread_worker_report_dispatches'],
      [
        'worker_terminal_resources',
        'UPDATE worker_terminal_resources SET auto_release_at=NULL, auto_release_dispatch_id=NULL WHERE auto_release_at IS NOT NULL'
      ],
      ['federation_relay_items', 'DELETE FROM federation_relay_items'],
      ['remote_placements', 'DELETE FROM remote_placements'],
      ['remote_run_links', 'DELETE FROM remote_run_links']
    ]
  }
]
// Why settled: a live lease or running turn makes launch recovery resume the chat, re-running a live agent turn in the copy.
function settleSeededAgentSessions(db) {
  const now = Date.now()
  if (sqliteTableExists(db, 'journal_items')) {
    db.prepare(
      `UPDATE journal_items SET lifecycle_state='interrupted', live_work=0,
        turn_completed_at=COALESCE(turn_completed_at, ?1),
        payload_json=json_set(payload_json, '$.body.state', 'interrupted',
          '$.body.completedAt', COALESCE(json_extract(payload_json, '$.body.completedAt'), ?1))
      WHERE turn_marker=1 AND lifecycle_state IN ('running','pending') AND json_valid(payload_json)`
    ).run(now)
    db.prepare(
      `UPDATE journal_items SET lifecycle_state='failed', live_work=0,
        payload_json=json_set(payload_json, '$.body.state', 'failed', '$.body.endedAs', 'interrupted')
      WHERE kind='tool-call' AND lifecycle_state IN ('running','pending') AND json_valid(payload_json)`
    ).run()
    db.exec('UPDATE journal_items SET live_work=0 WHERE live_work=1')
  }
  if (sqliteTableExists(db, 'agent_session_records')) {
    db.prepare(
      `UPDATE agent_session_records SET record_json=json_set(record_json,
        '$.lease.ownerProcess', NULL, '$.lease.reservedSpawnToken', NULL,
        '$.lease.handoffStage', NULL, '$.lease.handoffOperationId', NULL,
        '$.lease.claimStatus', 'released', '$.lease.unreconciled', json('false'),
        '$.lease.deathEvidence', json_object('kind', 'exit-observed',
          'detail', 'profile seeded from a copy', 'observedAt', ?1,
          'ownerFence', json_extract(record_json, '$.lease.runtimeFence')))
      WHERE json_valid(record_json) AND json_extract(record_json, '$.lease') IS NOT NULL`
    ).run(now)
  }
  for (const table of ['journal_queue_cards', 'journal_edit_leases', 'journal_retire_pending']) {
    if (sqliteTableExists(db, table)) {
      db.exec(`DELETE FROM ${table}`)
    }
  }
}

const SEEDED_ROOT_TREES = [
  'agent-session-attachments',
  'chat-scratch',
  'bot-linked-skills',
  'bot-memory-history'
]
const PROFILE_ID_PATTERN = /^[A-Za-z0-9._-]+$/
export const SEED_RECEIPT_FILE = 'knotport-dev-seed.json'

export function profileHasState(userDataPath) {
  return (
    existsSync(path.join(userDataPath, PROFILE_INDEX_FILE)) ||
    existsSync(path.join(userDataPath, 'profiles')) ||
    existsSync(path.join(userDataPath, LEGACY_DATA_FILE))
  )
}

/** Prefer knotport-dev: dev builds share its safeStorage key, so its account session stays decryptable. */
export function getDefaultSeedSource(env = process.env, platform = process.platform) {
  const devProfile = getSharedDevUserDataPath(env, platform)
  if (profileHasState(devProfile)) {
    return devProfile
  }
  return path.join(getAppDataDir(env, platform), 'knotport')
}

export function isSeedProfileArg(arg) {
  return (
    arg === SEED_PROFILE_FLAG ||
    arg === NO_SEED_PROFILE_FLAG ||
    arg.startsWith(`${SEED_PROFILE_FLAG}=`)
  )
}

export function resolveDevProfileSeedRequest({ devProfileKind, rawArgs = [], env = process.env }) {
  const seedArg = rawArgs.findLast(isSeedProfileArg)
  if (seedArg !== undefined) {
    if (seedArg === NO_SEED_PROFILE_FLAG) {
      return null
    }
    return seedArg === SEED_PROFILE_FLAG ? '' : seedArg.slice(SEED_PROFILE_FLAG.length + 1)
  }

  const rawEnv = env?.KNOTPORT_DEV_SEED_PROFILE
  if (typeof rawEnv === 'string' && rawEnv.trim() !== '') {
    const normalized = rawEnv.trim().toLowerCase()
    if (
      normalized === '0' ||
      normalized === 'false' ||
      normalized === 'off' ||
      normalized === 'no'
    ) {
      return null
    }
    if (normalized === '1' || normalized === 'true') {
      return ''
    }
    return rawEnv
  }

  return devProfileKind === 'worktree' ? '' : null
}

async function readProfileStateDatabaseDomains(databasePath) {
  const { DatabaseSync } = await import('node:sqlite')
  // Why readOnly: the source may belong to a running Knotport; a reader never writes its pages.
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const domains = {}
    for (const row of db.prepare('SELECT domain, payload FROM profile_state_documents').all()) {
      domains[row.domain] = JSON.parse(row.payload)
    }
    return domains
  } finally {
    db.close()
  }
}

async function readProfileDomains(profileDir) {
  const databasePath = path.join(profileDir, PROFILE_STATE_DATABASE_FILE)
  if (existsSync(databasePath)) {
    return readProfileStateDatabaseDomains(databasePath)
  }
  const legacyPath = path.join(profileDir, LEGACY_DATA_FILE)
  return existsSync(legacyPath) ? JSON.parse(readFileSync(legacyPath, 'utf8')) : null
}

function sanitizeSeededBot(bot) {
  if (!bot || typeof bot !== 'object' || Array.isArray(bot)) {
    return bot
  }
  const existingLookAround =
    bot.lookAround && typeof bot.lookAround === 'object' && !Array.isArray(bot.lookAround)
      ? bot.lookAround
      : null
  const existingTidyUp =
    bot.tidyUp && typeof bot.tidyUp === 'object' && !Array.isArray(bot.tidyUp) ? bot.tidyUp : null
  // Keep chat/items/members for history; strip connectors and timers so secondary worktrees never fight primary knotport-dev.
  const sanitized = {
    ...bot,
    slack: null,
    linear: null,
    github: null,
    lookAround: {
      on: false,
      every:
        typeof existingLookAround?.every === 'string' &&
        LOOK_AROUND_EVERY_CHOICES.has(existingLookAround.every)
          ? existingLookAround.every
          : 'every-4h',
      weekdaysOnly:
        typeof existingLookAround?.weekdaysOnly === 'boolean'
          ? existingLookAround.weekdaysOnly
          : true,
      focus:
        typeof existingLookAround?.focus === 'string' &&
        existingLookAround.focus.length <= LOOK_AROUND_FOCUS_MAX_LENGTH
          ? existingLookAround.focus
          : ''
    },
    tidyUp: {
      on: false,
      every:
        typeof existingTidyUp?.every === 'string' && TIDY_UP_EVERY_CHOICES.has(existingTidyUp.every)
          ? existingTidyUp.every
          : 'night'
    }
  }
  delete sanitized.homeSwitchOwed
  delete sanitized.slackApps
  delete sanitized.linearWorkspaces
  return sanitized
}

function sanitizeSeededAutomation(automation) {
  if (!automation || typeof automation !== 'object' || Array.isArray(automation)) {
    return automation
  }
  return { ...automation, enabled: false, nextRunAt: null }
}

function sanitizeSeededUi(ui) {
  if (!ui || typeof ui !== 'object' || Array.isArray(ui)) {
    return ui
  }
  return {
    ...ui,
    sidebarWidth: SEEDED_UI_SIDEBAR_WIDTH,
    rightSidebarWidth: SEEDED_UI_RIGHT_SIDEBAR_WIDTH
  }
}

function sanitizeSeededSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return settings
  }
  const next = { ...settings }
  delete next.aiVaultSearch
  return next
}

function sanitizeSeededDomain(domain, value) {
  switch (domain) {
    case 'bots':
      return Array.isArray(value) ? value.map(sanitizeSeededBot) : value
    case 'automations':
      return Array.isArray(value) ? value.map(sanitizeSeededAutomation) : value
    case 'settings':
      return sanitizeSeededSettings(value)
    case 'ui':
      return sanitizeSeededUi(value)
    default:
      return value
  }
}

function pickSeededDomains(domains) {
  const picked = {}
  for (const domain of SEEDED_PROFILE_STATE_DOMAINS) {
    if (domains[domain] !== undefined) {
      picked[domain] = sanitizeSeededDomain(domain, domains[domain])
    }
  }
  return picked
}

function sqliteQuote(value) {
  return `'${value.replaceAll("'", "''")}'`
}

function sqliteTableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
}

function sqliteColumnExists(db, table, column) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column)
}

// Why readOnly + VACUUM INTO: the source may belong to a running Knotport; this yields a consistent copy without touching it.
async function snapshotSqlite(sourcePath, targetPath) {
  const { DatabaseSync } = await import('node:sqlite')
  mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 })
  rmSync(targetPath, { force: true })
  const source = new DatabaseSync(sourcePath, { readOnly: true })
  try {
    source.exec(`VACUUM INTO ${sqliteQuote(targetPath)}`)
  } finally {
    source.close()
  }
}

async function editSqlite(databasePath, edit) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(databasePath)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      edit(db)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('PRAGMA journal_mode=DELETE')
  } finally {
    db.close()
  }
}

function hashPayload(payload) {
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

function sanitizeProfileStateCopy(db) {
  const keep = new Set([...SEEDED_PROFILE_STATE_DOMAINS, ...PRUNE_EXEMPT_DOMAINS])
  for (const table of [
    'profile_state_documents',
    'profile_state_document_parts',
    'profile_state_document_parts_meta'
  ]) {
    if (!sqliteTableExists(db, table)) {
      continue
    }
    const stale = db
      .prepare(`SELECT DISTINCT domain FROM ${table}`)
      .all()
      .map((row) => row.domain)
      .filter((domain) => !keep.has(domain))
    const remove = db.prepare(`DELETE FROM ${table} WHERE domain = ?`)
    for (const domain of stale) {
      remove.run(domain)
    }
  }
  const hasHash = sqliteColumnExists(db, 'profile_state_documents', 'content_hash')
  for (const domain of ['bots', 'automations', 'settings', 'ui']) {
    const row = db
      .prepare('SELECT payload FROM profile_state_documents WHERE domain = ?')
      .get(domain)
    if (!row) {
      continue
    }
    const payload = JSON.stringify(sanitizeSeededDomain(domain, JSON.parse(row.payload)))
    if (hasHash) {
      db.prepare(
        'UPDATE profile_state_documents SET payload = ?, content_hash = ? WHERE domain = ?'
      ).run(payload, hashPayload(payload), domain)
    } else {
      db.prepare('UPDATE profile_state_documents SET payload = ? WHERE domain = ?').run(
        payload,
        domain
      )
    }
  }
}

async function profileStateDatabaseHasMeta(databasePath) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return sqliteTableExists(db, 'profile_state_meta')
  } finally {
    db.close()
  }
}

async function seedProfileStateDatabase(sourceDatabasePath, targetProfileDir) {
  const targetDatabasePath = path.join(targetProfileDir, PROFILE_STATE_DATABASE_FILE)
  await snapshotSqlite(sourceDatabasePath, targetDatabasePath)
  writeFileSync(path.join(targetProfileDir, PROFILE_STATE_AUTHORITY_FILE), 'sqlite\n', {
    mode: 0o600
  })
  await editSqlite(targetDatabasePath, sanitizeProfileStateCopy)
}

async function seedRootSqliteSnapshots(sourceDir, targetDir) {
  for (const { file, statements, settle } of SEEDED_ROOT_SQLITE_SNAPSHOTS) {
    const sourcePath = path.join(sourceDir, file)
    if (!existsSync(sourcePath)) {
      continue
    }
    const targetPath = path.join(targetDir, file)
    await snapshotSqlite(sourcePath, targetPath)
    if (statements.length === 0 && !settle) {
      continue
    }
    await editSqlite(targetPath, (db) => {
      settle?.(db)
      for (const [table, statement] of statements) {
        if (sqliteTableExists(db, table)) {
          db.exec(statement)
        }
      }
    })
  }
}

function seedRootTrees(sourceDir, targetDir) {
  for (const tree of SEEDED_ROOT_TREES) {
    const sourcePath = path.join(sourceDir, tree)
    if (existsSync(sourcePath)) {
      copyPrivateTree(sourcePath, path.join(targetDir, tree))
    }
  }
}

function writePrivateJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  writeFileSync(filePath, JSON.stringify(value), { mode: 0o600 })
}

function copyIfPresent(source, target) {
  if (!existsSync(source)) {
    return false
  }
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  copyFileSync(source, target)
  return true
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

// Seeds a sanitized copy (SQLite via read-only VACUUM INTO, legacy JSON otherwise); never writes to sourceDir.
export async function seedDevProfile({ sourceDir, targetDir, report = console.error }) {
  if (!profileHasState(sourceDir)) {
    throw new Error(`Seed source has no Knotport profile state: ${sourceDir}`)
  }
  if (isInside(sourceDir, targetDir) || isInside(targetDir, sourceDir)) {
    throw new Error('Seed source and target must be separate directories')
  }
  if (profileHasState(targetDir)) {
    throw new Error(`Target profile already has state: ${targetDir}`)
  }
  mkdirSync(targetDir, { recursive: true, mode: 0o700 })

  const seededProfiles = []
  const indexPath = path.join(sourceDir, PROFILE_INDEX_FILE)
  if (existsSync(indexPath)) {
    const index = JSON.parse(readFileSync(indexPath, 'utf8'))
    const profileIds = (Array.isArray(index?.profiles) ? index.profiles : [])
      .map((profile) => profile?.id)
      .filter((id) => typeof id === 'string' && PROFILE_ID_PATTERN.test(id))
    for (const profileId of profileIds) {
      const sourceProfileDir = path.join(sourceDir, 'profiles', profileId)
      const targetProfileDir = path.join(targetDir, 'profiles', profileId)
      const sourceDatabasePath = path.join(sourceProfileDir, PROFILE_STATE_DATABASE_FILE)
      if (
        existsSync(sourceDatabasePath) &&
        (await profileStateDatabaseHasMeta(sourceDatabasePath))
      ) {
        mkdirSync(targetProfileDir, { recursive: true, mode: 0o700 })
        await seedProfileStateDatabase(sourceDatabasePath, targetProfileDir)
      } else {
        const domains = await readProfileDomains(sourceProfileDir)
        if (domains) {
          writePrivateJson(
            path.join(targetProfileDir, LEGACY_DATA_FILE),
            pickSeededDomains(domains)
          )
        }
      }
      for (const file of SEEDED_PROFILE_FILES) {
        copyIfPresent(path.join(sourceProfileDir, file), path.join(targetProfileDir, file))
      }
      seededProfiles.push(profileId)
    }
    writePrivateJson(path.join(targetDir, PROFILE_INDEX_FILE), index)
  } else {
    // Pre-profile layout: Knotport migrates a root knotport-data.json itself.
    const domains = JSON.parse(readFileSync(path.join(sourceDir, LEGACY_DATA_FILE), 'utf8'))
    writePrivateJson(path.join(targetDir, LEGACY_DATA_FILE), pickSeededDomains(domains))
  }
  for (const file of SEEDED_ROOT_FILES) {
    copyIfPresent(path.join(sourceDir, file), path.join(targetDir, file))
  }
  await seedRootSqliteSnapshots(sourceDir, targetDir)
  seedRootTrees(sourceDir, targetDir)
  writePrivateJson(path.join(targetDir, SEED_RECEIPT_FILE), {
    version: 1,
    sourceDir: path.resolve(sourceDir),
    seededAt: new Date().toISOString(),
    profiles: seededProfiles
  })
  report(
    `[knotport-dev] Seeded ${targetDir} from ${sourceDir} (${seededProfiles.length || 'legacy'} profile(s))`
  )
}

function parseArgs(argv) {
  const options = { reset: false }
  for (const arg of argv) {
    if (arg === '--reset') {
      options.reset = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg.startsWith('--from=')) {
      options.from = arg.slice('--from='.length)
    } else if (arg.startsWith('--to=')) {
      options.to = arg.slice('--to='.length)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return options
}

export function assertResettable(targetDir, sourceDir, repoRoot) {
  const protectedDirs = [
    sourceDir,
    getSharedDevUserDataPath(),
    path.join(getAppDataDir(), 'knotport')
  ]
  if (protectedDirs.some((dir) => sameFilesystemPath(dir, targetDir))) {
    throw new Error(`--reset refuses to delete ${targetDir}`)
  }
  const worktreeProfilesRoot = getWorktreeDevProfilesRoot()
  const underWorktreeProfiles =
    isInside(worktreeProfilesRoot, targetDir) &&
    !sameFilesystemPath(worktreeProfilesRoot, targetDir)
  if (!underWorktreeProfiles && !existsSync(path.join(targetDir, SEED_RECEIPT_FILE))) {
    throw new Error(
      `--reset only removes per-worktree or previously seeded dev profiles; delete ${targetDir} yourself`
    )
  }
  const record = readDevInstanceRecord(repoRoot)
  if (
    record &&
    sameFilesystemPath(record.userData, targetDir) &&
    Number.isInteger(record.runnerPid) &&
    isProcessAlive(record.runnerPid)
  ) {
    throw new Error('Stop this worktree’s `pnpm dev` before resetting its profile')
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(
      [
        'Usage: pnpm dev:seed-profile [--from=<profile dir>] [--to=<profile dir>] [--reset]',
        '',
        'Copies projects, workspaces, bots, settings, SSH targets, and the Knotport account session into an empty',
        "dev profile. Default --from: knotport-dev, else the installed app's profile. Default --to: this",
        "worktree's `pnpm dev` profile. --reset first deletes an existing per-worktree or previously seeded profile."
      ].join('\n')
    )
    return
  }
  const repoRoot = path.resolve(import.meta.dirname, '../../../..')
  const targetDir = path.resolve(
    options.to ??
      resolveDevProfile({ repoRoot, instanceKey: process.env.KNOTPORT_DEV_INSTANCE_KEY })
        .userDataPath
  )
  const sourceDir = path.resolve(options.from ?? getDefaultSeedSource())
  if (options.reset && existsSync(targetDir)) {
    assertResettable(targetDir, sourceDir, repoRoot)
    rmSync(targetDir, { recursive: true, force: true })
  }
  await seedDevProfile({ sourceDir, targetDir })
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch((error) => {
    console.error(`[knotport-dev] ${error.message}`)
    process.exitCode = 1
  })
}
