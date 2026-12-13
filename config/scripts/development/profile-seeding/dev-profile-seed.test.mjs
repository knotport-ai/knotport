import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { JOURNAL_DOMAIN_SCHEMA_001 } from '../../../../src/main/native-chat/agent-session-journal/database/journal-domain-schema-001'
import { agentSessionReplacedRuntimes } from '../../../../src/main/runtime/agent-session/ownership/agent-session-replaced-runtime'
import { isRunningAgentJournalTurn } from '../../../../src/shared/agent-session/lifecycle/records/agent-session-turn-record'
import { BotLookAroundSchema } from '../../../../src/shared/bots/bot-look-around'
import { BotSchema } from '../../../../src/shared/bots/bot-record-schemas'
import { BotTidyUpSchema } from '../../../../src/shared/bots/bot-tidy-up'
import {
  SEED_RECEIPT_FILE,
  assertResettable,
  isSeedProfileArg,
  resolveDevProfileSeedRequest,
  seedDevProfile
} from './dev-profile-seed.mjs'

const tempDirs = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function createSampleDomains() {
  return {
    schemaVersion: 14,
    repos: [{ id: 'repo-1', path: '/Users/dev/knotport', displayName: 'knotport' }],
    projects: [{ id: 'proj-1', name: 'Knotport' }],
    projectGroups: [{ id: 'grp-bots', name: 'Bots' }],
    folderWorkspaces: [{ id: 'fw-bot-1', path: '/Users/dev/.knotport/bots/helper' }],
    settings: {
      theme: 'dark',
      aiVaultSearch: { apiKey: 'strip-me' }
    },
    defaultBotsSeeded: ['knotport-guide'],
    botsPermissionDefaultMigrated: true,
    bots: [
      {
        id: 'bot-1',
        name: 'Release Helper',
        hostId: 'local',
        folder: 'release-helper',
        folderWorkspaceId: 'fw-bot-1',
        agent: 'codex',
        avatar: 'upload:avatar-1.png',
        avatarRevision: 3,
        paused: false,
        permissionMode: 'ask',
        launch: { model: 'gpt-5.4' },
        notifications: {
          needsPermission: true,
          taskComplete: true,
          couldNotFinish: true
        },
        members: [{ id: 'U123', name: 'Alice', source: 'slack', workspaceId: 'T123' }],
        slack: { appId: 'A123', teamId: 'T123', ownerUserId: 'usr-1' },
        slackApps: [{ appId: 'A123', teamId: 'T123', ownerUserId: 'usr-1' }],
        linear: { workspaceId: 'lin-1', workspaceName: 'Acme', urlKey: 'acme' },
        linearWorkspaces: [{ workspaceId: 'lin-1', workspaceName: 'Acme', urlKey: 'acme' }],
        github: { ownerUserId: 'usr-1', removedInstallationIds: ['inst-9'] },
        skillProjects: ['repo-1'],
        projectId: 'proj-1',
        sidebarOrder: 2,
        chatSessionId: 'session-live-in-primary',
        homeSwitchOwed: true,
        lookAround: {
          on: true,
          every: 'twice-daily',
          weekdaysOnly: false,
          focus: 'Open PRs'
        },
        tidyUp: {
          on: true,
          every: 'week'
        },
        createdAt: 1700000000000,
        updatedAt: 1700000050000
      },
      {
        id: 'bot-2',
        name: 'Default Timers Bot',
        hostId: 'local',
        folder: 'default-timers-bot',
        folderWorkspaceId: 'fw-bot-1',
        agent: 'claude',
        avatar: null,
        paused: false,
        notifications: {
          needsPermission: false,
          taskComplete: false,
          couldNotFinish: true
        },
        members: [],
        slack: null,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      }
    ],
    automations: [{ id: 'auto-1', name: 'Hourly check', enabled: true }],
    workspaceSession: { activeTabId: 'tab-primary' }
  }
}

describe('resolveDevProfileSeedRequest', () => {
  it('auto-seeds worktree profiles by default while keeping custom and shared profiles unseeded', () => {
    expect(resolveDevProfileSeedRequest({ devProfileKind: 'worktree', rawArgs: [], env: {} })).toBe(
      ''
    )
    expect(resolveDevProfileSeedRequest({ devProfileKind: 'custom', rawArgs: [], env: {} })).toBe(
      null
    )
    expect(resolveDevProfileSeedRequest({ devProfileKind: 'shared', rawArgs: [], env: {} })).toBe(
      null
    )
  })

  it('honors CLI and environment opt-outs, custom paths, and CLI-over-env precedence', () => {
    expect(isSeedProfileArg('--seed-profile')).toBe(true)
    expect(isSeedProfileArg('--seed-profile=/tmp/src')).toBe(true)
    expect(isSeedProfileArg('--no-seed-profile')).toBe(true)
    expect(isSeedProfileArg('--shared-profile')).toBe(false)

    for (const value of ['0', 'false', 'FALSE', 'off', 'NO']) {
      expect(
        resolveDevProfileSeedRequest({
          devProfileKind: 'worktree',
          rawArgs: [],
          env: { KNOTPORT_DEV_SEED_PROFILE: value }
        })
      ).toBe(null)
    }

    for (const value of ['1', 'true', 'TRUE']) {
      expect(
        resolveDevProfileSeedRequest({
          devProfileKind: 'custom',
          rawArgs: [],
          env: { KNOTPORT_DEV_SEED_PROFILE: value }
        })
      ).toBe('')
    }

    expect(
      resolveDevProfileSeedRequest({
        devProfileKind: 'worktree',
        rawArgs: [],
        env: { KNOTPORT_DEV_SEED_PROFILE: '/custom/source' }
      })
    ).toBe('/custom/source')

    expect(
      resolveDevProfileSeedRequest({
        devProfileKind: 'worktree',
        rawArgs: ['--no-seed-profile'],
        env: { KNOTPORT_DEV_SEED_PROFILE: '1' }
      })
    ).toBe(null)

    expect(
      resolveDevProfileSeedRequest({
        devProfileKind: 'custom',
        rawArgs: ['--no-seed-profile', '--seed-profile=/override/dir'],
        env: { KNOTPORT_DEV_SEED_PROFILE: '0' }
      })
    ).toBe('/override/dir')

    expect(
      resolveDevProfileSeedRequest({
        devProfileKind: 'worktree',
        rawArgs: ['--seed-profile=/override/dir', '--no-seed-profile'],
        env: { KNOTPORT_DEV_SEED_PROFILE: '/env/dir' }
      })
    ).toBe(null)
  })
})

describe('seedDevProfile', () => {
  function assertSanitizedSeededData(seeded) {
    expect(seeded.repos).toEqual([
      { id: 'repo-1', path: '/Users/dev/knotport', displayName: 'knotport' }
    ])
    expect(seeded.projects).toEqual([{ id: 'proj-1', name: 'Knotport' }])
    expect(seeded.settings).toEqual({ theme: 'dark' })
    expect(seeded.defaultBotsSeeded).toEqual(['knotport-guide'])
    expect(seeded.botsPermissionDefaultMigrated).toBe(true)
    expect(seeded.automations).toEqual([
      { id: 'auto-1', name: 'Hourly check', enabled: false, nextRunAt: null }
    ])
    expect(seeded.workspaceSession).toBeUndefined()

    expect(seeded.bots).toHaveLength(2)
    const [rawBot, defaultTimersBot] = seeded.bots
    expect(rawBot.members).toHaveLength(1)
    expect(rawBot.slackApps).toBeUndefined()
    expect(rawBot.linearWorkspaces).toBeUndefined()
    expect(rawBot.homeSwitchOwed).toBeUndefined()
    expect(BotLookAroundSchema.safeParse(rawBot.lookAround)).toEqual({
      success: true,
      data: {
        on: false,
        every: 'twice-daily',
        weekdaysOnly: false,
        focus: 'Open PRs'
      }
    })
    expect(BotTidyUpSchema.safeParse(rawBot.tidyUp)).toEqual({
      success: true,
      data: {
        on: false,
        every: 'week'
      }
    })

    const parsedBot = BotSchema.safeParse(rawBot)
    expect(parsedBot.error?.issues).toBeUndefined()
    expect(parsedBot.data).toMatchObject({
      id: 'bot-1',
      name: 'Release Helper',
      folder: 'release-helper',
      folderWorkspaceId: 'fw-bot-1',
      agent: 'codex',
      avatar: 'upload:avatar-1.png',
      avatarRevision: 3,
      paused: false,
      permissionMode: 'ask',
      launch: { model: 'gpt-5.4' },
      skillProjects: ['repo-1'],
      projectId: 'proj-1',
      sidebarOrder: 2,
      chatSessionId: 'session-live-in-primary',
      slack: null,
      linear: null,
      github: null,
      lookAround: {
        on: false,
        every: 'twice-daily',
        weekdaysOnly: false,
        focus: 'Open PRs'
      },
      tidyUp: {
        on: false,
        every: 'week'
      }
    })

    const parsedDefaultTimersBot = BotSchema.safeParse(defaultTimersBot)
    expect(parsedDefaultTimersBot.error?.issues).toBeUndefined()
    expect(parsedDefaultTimersBot.data).toMatchObject({
      id: 'bot-2',
      lookAround: {
        on: false,
        every: 'every-4h',
        weekdaysOnly: true,
        focus: ''
      },
      tidyUp: {
        on: false,
        every: 'night'
      }
    })
  }

  it('seeds durable state, account session, Local State, and sanitized bots from SQLite profile-state.db', async () => {
    const sourceDir = makeTempDir('knotport-seed-sqlite-src-')
    const targetDir = makeTempDir('knotport-seed-sqlite-dst-')
    const profileDir = path.join(sourceDir, 'profiles', 'default')
    mkdirSync(profileDir, { recursive: true })

    writeFileSync(
      path.join(sourceDir, 'knotport-profile-index.json'),
      JSON.stringify({ activeProfileId: 'default', profiles: [{ id: 'default', name: 'Default' }] })
    )
    writeFileSync(path.join(sourceDir, 'Local State'), '{"os_crypt":{"encrypted_key":"dpapi"}}')
    writeFileSync(path.join(profileDir, 'account-session.json.enc'), 'encrypted-session-bytes')

    const db = new DatabaseSync(path.join(profileDir, 'profile-state.db'))
    db.exec(
      'CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)'
    )
    const insert = db.prepare('INSERT INTO profile_state_documents (domain, payload) VALUES (?, ?)')
    for (const [domain, payload] of Object.entries(createSampleDomains())) {
      insert.run(domain, JSON.stringify(payload))
    }
    db.close()

    const messages = []
    await seedDevProfile({ sourceDir, targetDir, report: (msg) => messages.push(msg) })

    expect(messages).toHaveLength(1)
    expect(readFileSync(path.join(targetDir, 'Local State'), 'utf8')).toBe(
      '{"os_crypt":{"encrypted_key":"dpapi"}}'
    )
    expect(
      readFileSync(path.join(targetDir, 'profiles', 'default', 'account-session.json.enc'), 'utf8')
    ).toBe('encrypted-session-bytes')

    const receipt = JSON.parse(readFileSync(path.join(targetDir, SEED_RECEIPT_FILE), 'utf8'))
    expect(receipt).toMatchObject({
      version: 1,
      sourceDir: path.resolve(sourceDir),
      profiles: ['default']
    })

    const seeded = JSON.parse(
      readFileSync(path.join(targetDir, 'profiles', 'default', 'knotport-data.json'), 'utf8')
    )
    assertSanitizedSeededData(seeded)
  })

  it('seeds and sanitizes legacy root knotport-data.json profiles', async () => {
    const sourceDir = makeTempDir('knotport-seed-legacy-src-')
    const targetDir = makeTempDir('knotport-seed-legacy-dst-')
    writeFileSync(path.join(sourceDir, 'knotport-data.json'), JSON.stringify(createSampleDomains()))
    writeFileSync(path.join(sourceDir, 'Local State'), '{"os_crypt":{}}')

    await seedDevProfile({ sourceDir, targetDir, report: () => {} })

    expect(readFileSync(path.join(targetDir, 'Local State'), 'utf8')).toBe('{"os_crypt":{}}')
    const seeded = JSON.parse(readFileSync(path.join(targetDir, 'knotport-data.json'), 'utf8'))
    assertSanitizedSeededData(seeded)
  })
})

function sha(payload) {
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

describe('seedDevProfile with a schema-v3 profile-state.db and root databases', () => {
  function createV3Source() {
    const sourceDir = makeTempDir('knotport-seed-v3-src-')
    const profileDir = path.join(sourceDir, 'profiles', 'default')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(
      path.join(sourceDir, 'knotport-profile-index.json'),
      JSON.stringify({ activeProfileId: 'default', profiles: [{ id: 'default', name: 'Default' }] })
    )
    const db = new DatabaseSync(path.join(profileDir, 'profile-state.db'))
    db.exec(`
      CREATE TABLE profile_state_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, domain_version INTEGER NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, content_hash TEXT NOT NULL);
      CREATE TABLE profile_state_document_parts_meta (domain TEXT PRIMARY KEY NOT NULL, domain_version INTEGER NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, content_hash TEXT NOT NULL, legacy_revision INTEGER);
      CREATE TABLE profile_state_document_parts (domain TEXT NOT NULL, part_key TEXT NOT NULL, ordinal INTEGER NOT NULL, payload TEXT NOT NULL, content_hash TEXT NOT NULL, PRIMARY KEY (domain, part_key));
      INSERT INTO profile_state_meta VALUES ('profile_id', 'default');
    `)
    const insert = db.prepare('INSERT INTO profile_state_documents VALUES (?, ?, 1, 5, 1, ?)')
    const domains = {
      ...createSampleDomains(),
      ui: { sidebarWidth: 400, rightSidebarWidth: 500, activeView: 'terminal' },
      workspaceSessionsByHostId: {},
      sshRemotePtyLeases: [],
      featureInteractionTelemetryBuckets: { a: 'b' }
    }
    for (const [domain, payload] of Object.entries(domains)) {
      insert.run(domain, JSON.stringify(payload), 'stale-hash')
    }
    for (const domain of ['worktreeMeta', 'workspaceSession']) {
      db.prepare('INSERT INTO profile_state_document_parts_meta VALUES (?, 1, 1, 1, ?, NULL)').run(
        domain,
        'h'
      )
      db.prepare('INSERT INTO profile_state_document_parts VALUES (?, ?, 0, ?, ?)').run(
        domain,
        '["k"]',
        '{}',
        'h'
      )
    }
    db.close()

    const orchestration = new DatabaseSync(path.join(sourceDir, 'orchestration.db'))
    orchestration.exec(`
      CREATE TABLE messages (id TEXT PRIMARY KEY, read INTEGER NOT NULL, delivered_at TEXT, created_at TEXT NOT NULL);
      CREATE TABLE deliveries (id TEXT PRIMARY KEY);
      CREATE TABLE worker_terminal_resources (id TEXT PRIMARY KEY, auto_release_at TEXT, auto_release_dispatch_id TEXT);
      INSERT INTO messages VALUES ('m1', 0, NULL, 'c1'), ('m2', 1, 'd2', 'c2');
      INSERT INTO deliveries VALUES ('d1');
      INSERT INTO worker_terminal_resources VALUES ('r1', 'soon', 'disp');
    `)
    orchestration.close()

    const sessions = new DatabaseSync(path.join(sourceDir, 'agent-session-domain.db'))
    sessions.exec(`
      CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT NOT NULL);
      CREATE TABLE journal_queue_cards (id TEXT PRIMARY KEY);
      INSERT INTO agent_session_records VALUES ('s1', '{}');
      INSERT INTO journal_queue_cards VALUES ('q1');
    `)
    sessions.close()
    writeFileSync(path.join(sourceDir, 'agent-session-recovery.json'), '{}')
    mkdirSync(path.join(sourceDir, 'chat-scratch'))
    writeFileSync(path.join(sourceDir, 'chat-scratch', 'a.html'), 'x')
    return sourceDir
  }

  it('keeps the full records and parts while disarming automations and queued mail', async () => {
    const sourceDir = createV3Source()
    const targetDir = makeTempDir('knotport-seed-v3-dst-')
    await seedDevProfile({ sourceDir, targetDir, report: () => {} })

    const targetProfile = path.join(targetDir, 'profiles', 'default')
    expect(readFileSync(path.join(targetProfile, 'profile-state.db.authority'), 'utf8')).toBe(
      'sqlite\n'
    )
    expect(existsSync(path.join(targetProfile, 'knotport-data.json'))).toBe(false)
    expect(existsSync(path.join(targetDir, 'agent-session-recovery.json'))).toBe(false)
    expect(readFileSync(path.join(targetDir, 'chat-scratch', 'a.html'), 'utf8')).toBe('x')

    const db = new DatabaseSync(path.join(targetProfile, 'profile-state.db'))
    const docs = Object.fromEntries(
      db
        .prepare('SELECT domain, payload, content_hash FROM profile_state_documents')
        .all()
        .map((row) => [row.domain, row])
    )
    for (const gone of [
      'workspaceSession',
      'workspaceSessionsByHostId',
      'sshRemotePtyLeases',
      'featureInteractionTelemetryBuckets'
    ]) {
      expect(Object.keys(docs)).not.toContain(gone)
    }
    const [bot] = JSON.parse(docs.bots.payload)
    expect(bot.chatSessionId).toBe('session-live-in-primary')
    expect(bot.slack).toBeNull()
    expect(JSON.parse(docs.automations.payload)[0].enabled).toBe(false)
    expect(JSON.parse(docs.settings.payload).aiVaultSearch).toBeUndefined()
    expect(JSON.parse(docs.ui.payload)).toMatchObject({ sidebarWidth: 232, rightSidebarWidth: 288 })
    for (const domain of ['bots', 'automations', 'settings', 'ui']) {
      expect(docs[domain].content_hash).toBe(sha(docs[domain].payload))
    }
    expect(db.prepare('SELECT domain FROM profile_state_document_parts').all()).toEqual([
      { domain: 'worktreeMeta' }
    ])
    expect(db.prepare('SELECT domain FROM profile_state_document_parts_meta').all()).toEqual([
      { domain: 'worktreeMeta' }
    ])
    db.close()

    const mail = new DatabaseSync(path.join(targetDir, 'orchestration.db'))
    expect(mail.prepare('SELECT id, read, delivered_at FROM messages ORDER BY id').all()).toEqual([
      { id: 'm1', read: 1, delivered_at: 'c1' },
      { id: 'm2', read: 1, delivered_at: 'd2' }
    ])
    expect(mail.prepare('SELECT * FROM deliveries').all()).toEqual([])
    expect(mail.prepare('SELECT auto_release_at FROM worker_terminal_resources').all()).toEqual([
      { auto_release_at: null }
    ])
    mail.close()

    const sessions = new DatabaseSync(path.join(targetDir, 'agent-session-domain.db'))
    expect(sessions.prepare('SELECT session_id FROM agent_session_records').all()).toHaveLength(1)
    expect(sessions.prepare('SELECT * FROM journal_queue_cards').all()).toEqual([])
    sessions.close()

    const source = new DatabaseSync(path.join(sourceDir, 'orchestration.db'), { readOnly: true })
    expect(source.prepare('SELECT * FROM deliveries').all()).toHaveLength(1)
    source.close()
  })
})

describe('seeded agent sessions never resume', () => {
  const sessionId = 'bbda745b-1a95-4d34-914d-39154622eedd'
  const turnItemId = `legacy:antigravity:${sessionId}:turn-1`

  function createRunningSource() {
    const sourceDir = makeTempDir('knotport-seed-live-src-')
    const profileDir = path.join(sourceDir, 'profiles', 'default')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(
      path.join(sourceDir, 'knotport-profile-index.json'),
      JSON.stringify({ activeProfileId: 'default', profiles: [{ id: 'default', name: 'Default' }] })
    )
    const state = new DatabaseSync(path.join(profileDir, 'profile-state.db'))
    state.exec(`
      CREATE TABLE profile_state_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, domain_version INTEGER NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, content_hash TEXT NOT NULL);
      INSERT INTO profile_state_meta VALUES ('profile_id', 'default');
    `)
    state.close()
    const lease = {
      sessionId,
      runtimeKind: 'native',
      runtimeFence: 8,
      handoffStage: null,
      provenHandleLinkId: null,
      ownerProcess: {
        hostId: 'local',
        pid: 10652,
        processStartTimeMs: 0,
        spawnToken: 'tok',
        runtime: 'runtime-1'
      },
      reservedSpawnToken: 'tok',
      leaseDeadlineAt: 2,
      lastRenewedAt: 1,
      handoffOperationId: null,
      claimKeyId: 'k',
      claimStatus: 'live',
      unreconciled: false,
      deathEvidence: null
    }
    const turn = {
      itemId: turnItemId,
      revision: 3,
      body: { kind: 'turn', turnId: 'turn-1', state: 'running', startedAt: 5 },
      sequence: 1
    }
    const sessions = new DatabaseSync(path.join(sourceDir, 'agent-session-domain.db'))
    sessions.exec(JOURNAL_DOMAIN_SCHEMA_001)
    sessions
      .prepare('INSERT INTO agent_session_records(session_id, record_json) VALUES (?, ?)')
      .run(sessionId, JSON.stringify({ sessionId, provider: 'antigravity', lease }))
    sessions
      .prepare(
        `INSERT INTO journal_items(session_id, epoch, item_id, ordinal, revision, sequence,
          sequence_index, owner_fence, turn_marker, turn_id, lifecycle_state, live_work, payload_json)
        VALUES (?, 'e1', ?, 1, 3, 1, 0, 8, 1, 'turn-1', 'running', 1, ?)`
      )
      .run(sessionId, turnItemId, JSON.stringify(turn))
    sessions.close()
    mkdirSync(path.join(sourceDir, 'agent-session-runtimes'))
    writeFileSync(path.join(sourceDir, 'agent-session-runtimes', 'runtime-1.json'), '{}')
    mkdirSync(path.join(sourceDir, 'provider-processes'))
    writeFileSync(path.join(sourceDir, 'provider-processes', 'p.json'), '{}')
    return sourceDir
  }

  function heldByReplacedRuntime(databasePath) {
    const db = new DatabaseSync(databasePath, { readOnly: true })
    const records = new Map(
      db
        .prepare('SELECT session_id, record_json FROM agent_session_records')
        .all()
        .map((row) => [row.session_id, JSON.parse(row.record_json)])
    )
    db.close()
    const replaced = agentSessionReplacedRuntimes(
      { records, unreadableRecords: new Map(), operations: new Map(), retiredClaimKeys: [] },
      { hostId: 'local', incarnation: 'new-runtime' }
    )
    return [...records.keys()].filter((id) => replaced.get(id)?.runtime !== undefined)
  }

  it('leaves no live lease, running turn, or runtime record for launch recovery to resume', async () => {
    const sourceDir = createRunningSource()
    const targetDir = makeTempDir('knotport-seed-live-dst-')
    await seedDevProfile({ sourceDir, targetDir, report: () => {} })

    expect(heldByReplacedRuntime(path.join(sourceDir, 'agent-session-domain.db'))).toEqual([
      sessionId
    ])
    const targetDb = path.join(targetDir, 'agent-session-domain.db')
    expect(heldByReplacedRuntime(targetDb)).toEqual([])
    expect(existsSync(path.join(targetDir, 'agent-session-runtimes'))).toBe(false)
    expect(existsSync(path.join(targetDir, 'provider-processes'))).toBe(false)

    const db = new DatabaseSync(targetDb, { readOnly: true })
    const lease = JSON.parse(
      db.prepare('SELECT record_json FROM agent_session_records').get().record_json
    ).lease
    expect(lease).toMatchObject({
      claimStatus: 'released',
      ownerProcess: null,
      reservedSpawnToken: null,
      unreconciled: false
    })
    const item = db
      .prepare('SELECT lifecycle_state, live_work, payload_json FROM journal_items')
      .get()
    expect(item).toMatchObject({ lifecycle_state: 'interrupted', live_work: 0 })
    const body = JSON.parse(item.payload_json).body
    expect(isRunningAgentJournalTurn(body)).toBe(false)
    expect(body.state).toBe('interrupted')
    db.close()
  })
})

describe('assertResettable', () => {
  it('refuses the source dir and unrelated dirs, and allows previously seeded targets', () => {
    const sourceDir = makeTempDir('knotport-reset-src-')
    const other = makeTempDir('knotport-reset-other-')
    const seeded = makeTempDir('knotport-reset-seeded-')
    writeFileSync(path.join(seeded, SEED_RECEIPT_FILE), '{}')
    const repoRoot = makeTempDir('knotport-reset-repo-')
    expect(() => assertResettable(sourceDir, sourceDir, repoRoot)).toThrow(/refuses/)
    expect(() => assertResettable(other, sourceDir, repoRoot)).toThrow(/only removes/)
    expect(() => assertResettable(seeded, sourceDir, repoRoot)).not.toThrow()
  })
})
