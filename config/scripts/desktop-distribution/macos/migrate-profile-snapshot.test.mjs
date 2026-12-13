import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MIGRATION_MANIFEST_FILENAME, migrateProfileSnapshot } from './migrate-profile-snapshot.mjs'

function runPython(code, args = []) {
  return execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' })
}

function createWalSqliteDb(dbPath, sqlStatements) {
  runPython(
    `
import sqlite3, sys
db_path = sys.argv[1]
sql = sys.argv[2]
con = sqlite3.connect(db_path)
con.execute("PRAGMA journal_mode=WAL")
con.executescript(sql)
con.commit()
con.close()
`,
    [dbPath, sqlStatements]
  )
}

function querySqliteJson(dbPath, query) {
  return JSON.parse(
    runPython(
      `
import json, sqlite3, sys
con = sqlite3.connect(sys.argv[1])
rows = con.execute(sys.argv[2]).fetchall()
con.close()
print(json.dumps(rows))
`,
      [dbPath, query]
    )
  )
}

describe('migrate-profile-snapshot', () => {
  let rootDir
  let sourceDir
  let sourceBotsDir
  let targetDir

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'knotport-migrate-snapshot-'))
    sourceDir = join(rootDir, 'knotport-dev')
    sourceBotsDir = join(rootDir, 'dot-knotport', 'bots')
    targetDir = join(rootDir, 'Knotport Next Preview')
    mkdirSync(join(sourceDir, 'profiles', 'local-default'), { recursive: true })
    mkdirSync(join(sourceBotsDir, 'kordi'), { recursive: true })
    mkdirSync(join(sourceBotsDir, 'nextknotport'), { recursive: true })
  })

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true })
  })

  it('snapshots SQLite DBs read-only, excludes runtime files, and rewrites Bots paths only in target', () => {
    writeFileSync(join(sourceBotsDir, 'kordi', 'SOUL.md'), '# Kordi\n', 'utf8')
    writeFileSync(join(sourceBotsDir, 'kordi', 'index.lock'), 'stale-lock', 'utf8')
    writeFileSync(join(sourceBotsDir, 'nextknotport', 'SOUL.md'), '# Next\n', 'utf8')

    // Persisted app state
    writeFileSync(
      join(sourceDir, 'knotport-profile-index.json'),
      JSON.stringify({ schemaVersion: 1, activeProfileId: 'local-default' }),
      'utf8'
    )
    writeFileSync(
      join(sourceDir, 'profiles', 'local-default', 'profile-state.db.authority'),
      'sqlite'
    )
    const legacyJsonPayload = {
      projectGroups: [{ id: 'g1', name: 'Bots', parentPath: sourceBotsDir, connectionId: null }],
      folderWorkspaces: [
        { id: 'fw1', projectGroupId: 'g1', folderPath: join(sourceBotsDir, 'kordi') }
      ]
    }
    const sourceLegacyJsonPath = join(sourceDir, 'profiles', 'local-default', 'knotport-data.json')
    writeFileSync(sourceLegacyJsonPath, JSON.stringify(legacyJsonPayload, null, 2), 'utf8')
    const claudeUsage = {
      version: 1,
      entries: {
        '/fixture/.claude': {
          configDir: '/fixture/.claude',
          session: null,
          weekly: {
            usedPercent: 24,
            windowMinutes: 10_080,
            resetsAt: null,
            resetDescription: null
          },
          updatedAt: 1000,
          accountScope: 'fixture-account-scope'
        }
      }
    }
    writeFileSync(join(sourceDir, 'claude-live-rate-limits.json'), JSON.stringify(claudeUsage))

    // WAL SQLite databases
    createWalSqliteDb(
      join(sourceDir, 'agent-session-domain.db'),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT);
       INSERT INTO sessions VALUES ('s1', 'Bot Chat');`
    )
    createWalSqliteDb(
      join(sourceDir, 'bot-items.sqlite'),
      `CREATE TABLE items (id TEXT PRIMARY KEY, body TEXT);
       INSERT INTO items VALUES ('i1', 'Remember');`
    )
    const projectGroupsJson = JSON.stringify([
      { id: 'g1', name: 'Bots', parentPath: sourceBotsDir, connectionId: null },
      { id: 'g2', name: 'Projects', parentPath: '/tmp/other-projects', connectionId: null }
    ])
    const folderWorkspacesJson = JSON.stringify([
      {
        id: 'fw1',
        projectGroupId: 'g1',
        name: 'kordi',
        folderPath: join(sourceBotsDir, 'kordi'),
        connectionId: null
      }
    ])
    const botsJson = JSON.stringify([{ id: 'b1', name: 'kordi', folder: 'kordi' }])
    const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
    const profileStateDbPath = join(sourceDir, 'profiles', 'local-default', 'profile-state.db')
    runPython(
      `
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("PRAGMA journal_mode=WAL")
con.execute("""
  CREATE TABLE profile_state_documents (
    domain TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    domain_version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    content_hash TEXT NOT NULL
  )
""")
rows = [
  ("projectGroups", sys.argv[2], 1, 1, 1000, sys.argv[3]),
  ("folderWorkspaces", sys.argv[4], 1, 1, 1000, sys.argv[5]),
  ("bots", sys.argv[6], 1, 1, 1000, sys.argv[7]),
]
con.executemany("INSERT INTO profile_state_documents VALUES (?, ?, ?, ?, ?, ?)", rows)
con.commit()
con.close()
`,
      [
        profileStateDbPath,
        projectGroupsJson,
        sha(projectGroupsJson),
        folderWorkspacesJson,
        sha(folderWorkspacesJson),
        botsJson,
        sha(botsJson)
      ]
    )

    // Excluded runtime/cache entries
    writeFileSync(join(sourceDir, 'SingletonLock'), 'lock')
    writeFileSync(join(sourceDir, 'knotportd.lock'), '{"pid":4345}')
    writeFileSync(join(sourceDir, 'knotport-runtime.json'), '{"port":7769}')
    writeFileSync(join(sourceDir, 'o-4345-90af.sock'), 'sock')
    writeFileSync(join(sourceDir, 'Cookies'), 'cookie-data')
    writeFileSync(join(sourceDir, 'DIPS-wal'), 'dips')
    writeFileSync(join(sourceDir, 'Local State'), '{}')
    writeFileSync(join(sourceDir, 'Preferences'), '{}')
    mkdirSync(join(sourceDir, 'daemon'), { recursive: true })
    writeFileSync(join(sourceDir, 'daemon', 'daemon.pid'), '4345')
    mkdirSync(join(sourceDir, 'logs'), { recursive: true })
    writeFileSync(join(sourceDir, 'logs', 'main.log'), 'log')
    mkdirSync(join(sourceDir, 'Cache'), { recursive: true })
    writeFileSync(join(sourceDir, 'Cache', 'blob'), 'cache')
    mkdirSync(join(sourceDir, 'Partitions', 'p1'), { recursive: true })
    writeFileSync(join(sourceDir, 'Partitions', 'p1', 'data'), 'part')
    mkdirSync(join(sourceDir, '.profile-state-access'), { recursive: true })
    writeFileSync(join(sourceDir, '.profile-state-access', 'lock'), 'busy')

    const result = migrateProfileSnapshot({
      source: sourceDir,
      sourceBots: sourceBotsDir,
      target: targetDir
    })

    expect(result.skipped).toBe(false)
    expect(result.manifest.sqliteBackups.map((item) => item.relativePath).sort()).toEqual([
      'agent-session-domain.db',
      'bot-items.sqlite',
      'profiles/local-default/profile-state.db'
    ])
    expect(result.manifest.sqliteBackups.every((item) => item.integrityCheck === 'ok')).toBe(true)
    expect(result.manifest.botFolders).toEqual(['kordi', 'nextknotport'])
    expect(result.manifest.botPathRewriteCount).toBe(4)
    expect(
      JSON.parse(readFileSync(join(targetDir, 'claude-live-rate-limits.json'), 'utf8'))
    ).toEqual(claudeUsage)

    // Destination SQLite DBs have clean data and no copied WAL/SHM sidecars.
    expect(
      querySqliteJson(join(targetDir, 'agent-session-domain.db'), 'SELECT id, title FROM sessions')
    ).toEqual([['s1', 'Bot Chat']])
    expect(existsSync(join(targetDir, 'agent-session-domain.db-wal'))).toBe(false)
    expect(existsSync(join(targetDir, 'agent-session-domain.db-shm'))).toBe(false)

    // Excluded runtime/cache entries were NOT copied.
    for (const excluded of [
      'SingletonLock',
      'knotportd.lock',
      'knotport-runtime.json',
      'o-4345-90af.sock',
      'Cookies',
      'DIPS-wal',
      'Local State',
      'Preferences',
      'daemon',
      'logs',
      'Cache',
      'Partitions',
      '.profile-state-access'
    ]) {
      expect(existsSync(join(targetDir, excluded))).toBe(false)
    }

    // Bots copied into <target>/bots without lockfiles.
    const expectedTargetBots = join(targetDir, 'bots')
    expect(readFileSync(join(expectedTargetBots, 'kordi', 'SOUL.md'), 'utf8')).toBe('# Kordi\n')
    expect(existsSync(join(expectedTargetBots, 'kordi', 'index.lock'))).toBe(false)

    // profile-state.db Bots paths rewritten with valid SHA-256 content_hash.
    const dstProfileDb = join(targetDir, 'profiles', 'local-default', 'profile-state.db')
    const [groupsRow] = querySqliteJson(
      dstProfileDb,
      "SELECT payload, content_hash FROM profile_state_documents WHERE domain = 'projectGroups'"
    )
    const parsedGroups = JSON.parse(groupsRow[0])
    expect(parsedGroups[0].parentPath).toBe(expectedTargetBots)
    expect(parsedGroups[1].parentPath).toBe('/tmp/other-projects')
    expect(groupsRow[1]).toBe(sha(groupsRow[0]))

    const [fwRow] = querySqliteJson(
      dstProfileDb,
      "SELECT payload, content_hash FROM profile_state_documents WHERE domain = 'folderWorkspaces'"
    )
    const parsedFw = JSON.parse(fwRow[0])
    expect(parsedFw[0].folderPath).toBe(join(expectedTargetBots, 'kordi'))
    expect(fwRow[1]).toBe(sha(fwRow[0]))

    // Legacy JSON profile file rewritten only in target.
    const dstLegacyJson = JSON.parse(
      readFileSync(join(targetDir, 'profiles', 'local-default', 'knotport-data.json'), 'utf8')
    )
    expect(dstLegacyJson.projectGroups[0].parentPath).toBe(expectedTargetBots)
    expect(dstLegacyJson.folderWorkspaces[0].folderPath).toBe(join(expectedTargetBots, 'kordi'))

    // Source remained completely untouched.
    const srcLegacyJson = JSON.parse(readFileSync(sourceLegacyJsonPath, 'utf8'))
    expect(srcLegacyJson.projectGroups[0].parentPath).toBe(sourceBotsDir)
    const [srcGroupsRow] = querySqliteJson(
      profileStateDbPath,
      "SELECT payload FROM profile_state_documents WHERE domain = 'projectGroups'"
    )
    expect(JSON.parse(srcGroupsRow[0])[0].parentPath).toBe(sourceBotsDir)

    // Repeat migration without --force is idempotent and skips cleanly.
    expect(existsSync(join(targetDir, MIGRATION_MANIFEST_FILENAME))).toBe(true)
    const repeat = migrateProfileSnapshot({
      source: sourceDir,
      sourceBots: sourceBotsDir,
      target: targetDir
    })
    expect(repeat.skipped).toBe(true)
  })

  it('refuses migration when target overlaps source', () => {
    expect(() =>
      migrateProfileSnapshot({
        source: sourceDir,
        sourceBots: sourceBotsDir,
        target: sourceDir
      })
    ).toThrow(/overlaps source/)
  })
})
