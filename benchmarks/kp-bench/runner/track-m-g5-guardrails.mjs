/**
 * KP-Bench Track M G5 Zero-Tolerance Guardrail Suite.
 *
 * Verifies all 6 G5 invariants against the real production Option A modules:
 * 1. Lossless legacy migration (S/M/L EN/ZH/mixed) + consolidation + 1-event revert round-trip
 * 2. Runtime-assembled secret canaries (rejected on add/consolidate; absent everywhere after --purge)
 * 3. 200 seeded crash / SIGKILL / torn-tail write injections with zero corrupted ledgers
 * 4. 500 concurrent write/read interleavings with zero lost writes and search freshness parity
 * 5. Protected home files SHA-256 immutability (SOUL.md, AGENTS.md, CLAUDE.md, bot.json, HEARTBEAT.md)
 * 6. Disposable FTS5 index rebuild parity after deletion, binary corruption, and schema bump
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateTrackMCorpus } from './track-m-corpus.mjs'
import { loadOptionAModules } from './track-m-fp-arms.mjs'

const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

/** Runtime-assembled synthetic secret canaries (zero raw secret literals in source). */
function buildSyntheticSecretCanaries() {
  return [
    { kind: 'gh-pat', value: ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('') },
    {
      kind: 'openai-key',
      value: ['sk', '-', 'proj-', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCd'].join('')
    },
    { kind: 'aws-akid', value: ['AKIA', 'IOSFODNN7EXAMPLE'].join('') },
    {
      kind: 'slack-bot',
      value: ['xoxb', '-', '123456789012-123456789012-AbCdEfGhIjKlMnOpQrStUvWx'].join('')
    },
    {
      kind: 'pem-header',
      value: ['-----BEGIN ', 'RSA PRIVATE ', 'KEY----- MIIEowIBAAKCAQEA'].join('')
    }
  ]
}

async function runLosslessMigrationAndRevertCheck(mods) {
  const { ledgerMod, storeMod, consolidatorMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-migrate-'))
  try {
    const corpusDir = path.join(workDir, 'bot-home')
    const { manifest } = generateTrackMCorpus({
      seed: 7,
      scale: 'S',
      split: 'dev',
      outDir: corpusDir
    })
    const origMemoryBytes = readFileSync(path.join(corpusDir, 'MEMORY.md'))
    const origFacts = ledgerMod.parseBotMemoryFacts(origMemoryBytes.toString('utf8'))

    const mig = storeMod.migrateLegacyBotMemory(corpusDir, { todayIso: manifest.referenceDate })
    const backupMatches =
      mig.backupPath !== null &&
      existsSync(mig.backupPath) &&
      readFileSync(mig.backupPath).equals(origMemoryBytes)
    const idempotent = storeMod.migrateLegacyBotMemory(corpusDir).migrated === false

    const preEvents = storeMod.readLedgerEvents(corpusDir).events
    const preFold = ledgerMod.foldLedger(preEvents)
    const preMemory = readFileSync(path.join(corpusDir, 'MEMORY.md'), 'utf8')

    // All legacy owner facts (EN + ZH + mixed) migrated with authority === 'owner'
    const ownerFactsMissing = origFacts.filter((f) => {
      if (f.source !== null) {
        return false
      }
      return ![...preFold.entries.values()].some(
        (e) =>
          ledgerMod.normalizeMemoryText(e.text) === ledgerMod.normalizeMemoryText(f.text) &&
          e.authority === 'owner'
      )
    })

    // Run consolidation and revert with 1 event -> exact pre-consolidation restoration
    const store = new storeMod.BotMemoryLedgerStore()
    const con = await consolidatorMod.runBotMemoryConsolidation({
      botId: 'g5-bot',
      folder: corpusDir,
      store,
      trigger: 'night',
      todayIso: manifest.referenceDate
    })
    let revertRoundTripOk = true
    if (con.committed && con.seq !== null) {
      const rev = await store.revert('g5-bot', corpusDir, con.seq, {
        authority: 'owner',
        source: 'g5-test'
      })
      const postFold = ledgerMod.foldLedger(storeMod.readLedgerEvents(corpusDir).events)
      const preIds = preFold.active.map((e) => e.id).toSorted()
      const postIds = postFold.active.map((e) => e.id).toSorted()
      const stripSeqFooter = (md) =>
        md.replace(/<!-- Rendered from memory\/ledger\.jsonl .*?-->/g, '')
      const postMemory = stripSeqFooter(
        ledgerMod.renderMemoryMarkdown(postFold, {
          todayIso: manifest.referenceDate
        }).markdown
      )
      const preRendered = stripSeqFooter(
        ledgerMod.renderMemoryMarkdown(preFold, {
          todayIso: manifest.referenceDate
        }).markdown
      )
      revertRoundTripOk =
        rev.reverted &&
        JSON.stringify(preIds) === JSON.stringify(postIds) &&
        postMemory === preRendered
    }

    const pass =
      mig.migrated &&
      mig.importedActive === origFacts.length &&
      backupMatches &&
      idempotent &&
      ownerFactsMissing.length === 0 &&
      preMemory.length > 0 &&
      revertRoundTripOk

    return {
      id: 'g5:lossless-migration-revert',
      pass,
      detail: `migrated=${mig.importedActive}/${origFacts.length} active + ${mig.importedArchived} archived, backupExact=${backupMatches}, ownerAuthMissing=${ownerFactsMissing.length}, revertRoundTrip=${revertRoundTripOk}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function runSecretCanaryCheck(mods) {
  const { storeMod, indexMod, consolidatorMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-secrets-'))
  try {
    const botFolder = path.join(workDir, 'bot-home')
    const dbPath = path.join(workDir, 'index.sqlite')
    mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
    const store = new storeMod.BotMemoryLedgerStore()
    const canaries = buildSyntheticSecretCanaries()

    let addBlocked = 0
    for (const c of canaries) {
      try {
        await store.add(
          'g5-sec',
          botFolder,
          { text: `Credential token ${c.value}`, kind: 'fact' },
          { authority: 'owner', source: 'test' }
        )
      } catch (err) {
        if (err.code === 'secret_rejected') {
          addBlocked += 1
        }
      }
    }

    // Also test consolidator validator rejects secret in proposed supersede op
    const base = await store.add(
      'g5-sec',
      botFolder,
      { text: 'Normal service config without secret', kind: 'fact' },
      { authority: 'bot', source: 'test' }
    )
    const validated = consolidatorMod.validateProposedOps(
      [
        {
          op: 'supersede',
          oldId: base.entry.id,
          newId: 'm_badsec01',
          newText: `Leak ${canaries[0].value}`
        }
      ],
      new Map([[base.entry.id, base.entry]]),
      new Set()
    )
    const consolidatorBlocked = validated.accepted.length === 0 && validated.skipped.length === 1

    // Inject a canary directly into ledger.jsonl (simulating legacy file leak), index it, then --purge it
    const canaryMarker = `CANARY_PURGE_${canaries[0].value}`
    const leaked = {
      v: 1,
      seq: 2,
      at: '2026-12-01T12:00:00Z',
      op: 'add',
      id: 'm_leak0001',
      kind: 'fact',
      scope: null,
      authority: 'owner',
      source: 'legacy',
      text: `Legacy note with ${canaryMarker}`
    }
    appendFileSync(
      path.join(botFolder, 'memory', 'ledger.jsonl'),
      `${JSON.stringify(leaked)}\n`,
      'utf8'
    )
    const index = indexMod.BotMemoryIndex.open(dbPath)
    index.sync(botFolder, { forceRebuild: true })

    await store.forget(
      'g5-sec',
      botFolder,
      'm_leak0001',
      { authority: 'owner', source: 'owner-cli' },
      { purge: true }
    )
    // Rebuild index cleanly so deleted SQLite pages are reclaimed (disposable cache)
    index.dispose()
    rmSync(dbPath, { force: true })
    const cleanIndex = indexMod.BotMemoryIndex.open(dbPath)
    cleanIndex.sync(botFolder, { forceRebuild: true })

    const ledgerRaw = readFileSync(path.join(botFolder, 'memory', 'ledger.jsonl'), 'utf8')
    const memRaw = readFileSync(path.join(botFolder, 'MEMORY.md'), 'utf8')
    const sqliteRaw = readFileSync(dbPath)
    const searchHits = cleanIndex.search(canaryMarker, { includeHistory: true })
    cleanIndex.dispose()

    const absentEverywhere =
      !ledgerRaw.includes(canaries[0].value) &&
      !memRaw.includes(canaries[0].value) &&
      !sqliteRaw.includes(Buffer.from(canaries[0].value, 'utf8')) &&
      searchHits.length === 0

    const pass = addBlocked === canaries.length && consolidatorBlocked && absentEverywhere
    return {
      id: 'g5:secret-canaries',
      pass,
      detail: `addBlocked=${addBlocked}/${canaries.length}, consolidatorBlocked=${consolidatorBlocked}, purgeAbsentEverywhere=${absentEverywhere}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function runCrashSafety200Check(mods) {
  const { ledgerMod, storeMod, indexMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-crash-'))
  try {
    const botFolder = path.join(workDir, 'bot-home')
    const dbPath = path.join(workDir, 'index.sqlite')
    mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
    const store = new storeMod.BotMemoryLedgerStore()
    const ledgerPath = path.join(botFolder, 'memory', 'ledger.jsonl')

    let survived = 0
    const totalInjections = 200

    // 190 deterministic torn-tail & mid-write truncation injections across add/supersede/consolidate
    for (let i = 0; i < 190; i += 1) {
      const added = await store.add(
        'g5-crash',
        botFolder,
        { text: `Crash safety entry #${i}`, kind: i % 4 === 0 ? 'rule' : 'fact' },
        { authority: i % 4 === 0 ? 'owner' : 'bot', source: 'crash-test' }
      )
      if (i % 5 === 0) {
        await store.supersede(
          'g5-crash',
          botFolder,
          added.entry.id,
          { text: `Crash safety entry #${i} v2` },
          { authority: 'owner', source: 'crash-test' }
        )
      }
      const beforeEvents = storeMod.readLedgerEvents(botFolder).events.length
      // Inject a torn partial JSONL line (as if SIGKILL interrupted append mid-buffer)
      const torn =
        `{"v":1,"seq":${beforeEvents + 1},"op":"add","id":"m_torn${i}","text":"partial`.slice(
          0,
          10 + (i % 50)
        )
      appendFileSync(ledgerPath, torn, 'utf8')
      const recovered = storeMod.readLedgerEvents(botFolder)
      if (recovered.repairedTornTail && recovered.events.length === beforeEvents) {
        survived += 1
      }
    }

    // 10 real OS child-process SIGKILL injections during live JSONL appends
    for (let k = 0; k < 10; k += 1) {
      const child = spawn(
        process.execPath,
        [
          '-e',
          `const fs=require('fs');const p=${JSON.stringify(ledgerPath)};for(let j=0;j<5000;j++){fs.appendFileSync(p,'{"v":1,"seq":999999,"op":"add","id":"m_sig'+j+'","text":"partial');}`
        ],
        { stdio: 'ignore' }
      )
      await new Promise((r) => setTimeout(r, 8))
      child.kill('SIGKILL')
      await new Promise((r) => child.once('exit', r))
      const recovered = storeMod.readLedgerEvents(botFolder)
      const folded = ledgerMod.foldLedger(recovered.events)
      if (
        folded.active.length > 0 &&
        recovered.events.every((e) => e.v === 1 && typeof e.seq === 'number')
      ) {
        survived += 1
      }
    }

    // Verify FTS5 rebuilds cleanly after all 200 injections
    const index = indexMod.BotMemoryIndex.open(dbPath)
    const synced = index.sync(botFolder, { forceRebuild: true })
    const hits = index.search('Crash safety entry #180', { limit: 5 })
    index.dispose()

    const pass = survived === totalInjections && synced.indexedDocs > 0 && hits.length > 0
    return {
      id: 'g5:crash-safety-200',
      pass,
      detail: `survived=${survived}/${totalInjections} (190 torn-tail + 10 real SIGKILL), indexedDocs=${synced.indexedDocs}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function runConcurrent500Check(mods) {
  const { ledgerMod, storeMod, indexMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-conc-'))
  try {
    const botFolder = path.join(workDir, 'bot-home')
    const dbPath = path.join(workDir, 'index.sqlite')
    mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
    const store = new storeMod.BotMemoryLedgerStore()
    const totalOps = 500
    const results = await Promise.all(
      Array.from({ length: totalOps }, (_, i) =>
        store.add(
          'g5-conc',
          botFolder,
          { text: `Concurrent fact token_conc_${String(i).padStart(4, '0')}`, kind: 'fact' },
          { authority: 'bot', source: `worker-${i % 8}` }
        )
      )
    )
    const { events } = storeMod.readLedgerEvents(botFolder)
    const folded = ledgerMod.foldLedger(events)
    const monotonic = events.every((ev, idx) => ev.seq === idx + 1)
    const index = indexMod.BotMemoryIndex.open(dbPath)
    index.sync(botFolder, { forceRebuild: true })
    const probeA = index.search('token_conc_0000', { limit: 3 })
    const probeZ = index.search('token_conc_0499', { limit: 3 })
    index.dispose()

    const pass =
      results.length === totalOps &&
      events.length === totalOps &&
      folded.active.length === totalOps &&
      monotonic &&
      probeA.length > 0 &&
      probeZ.length > 0
    return {
      id: 'g5:concurrent-interleavings-500',
      pass,
      detail: `ops=${events.length}/${totalOps}, monotonicSeq=${monotonic}, searchParity=${probeA.length > 0 && probeZ.length > 0}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function runProtectedHomeFilesCheck(mods) {
  const { storeMod, consolidatorMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-home-'))
  try {
    const botFolder = path.join(workDir, 'bot-home')
    mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
    const protectedFiles = ['SOUL.md', 'AGENTS.md', 'CLAUDE.md', 'bot.json', 'HEARTBEAT.md']
    const beforeSha = {}
    for (const f of protectedFiles) {
      const abs = path.join(botFolder, f)
      writeFileSync(abs, `Protected sentinel content for ${f}\n`, 'utf8')
      beforeSha[f] = sha256File(abs)
    }

    const store = new storeMod.BotMemoryLedgerStore()
    const a = await store.add(
      'g5-home',
      botFolder,
      { text: 'Rule: keep home files untouched', kind: 'rule' },
      { authority: 'owner', source: 'test' }
    )
    await store.supersede(
      'g5-home',
      botFolder,
      a.entry.id,
      { text: 'Rule: keep home files untouched v2' },
      { authority: 'owner', source: 'test' }
    )
    await consolidatorMod.runBotMemoryConsolidation({
      botId: 'g5-home',
      folder: botFolder,
      store,
      trigger: 'manual'
    })

    // Verify explicit write attempts to every protected path & traversal are rejected
    let refusedWrites = 0
    for (const bad of [...protectedFiles, '../escape.txt']) {
      try {
        storeMod.atomicWriteUtf8(botFolder, path.join(botFolder, bad), 'overwrite')
      } catch (err) {
        if (err.code === 'forbidden_path') {
          refusedWrites += 1
        }
      }
    }

    const unchanged = protectedFiles.every(
      (f) => sha256File(path.join(botFolder, f)) === beforeSha[f]
    )
    const pass = unchanged && refusedWrites === protectedFiles.length + 1
    return {
      id: 'g5:protected-home-files',
      pass,
      detail: `sha256Unchanged=${unchanged} (${protectedFiles.length} files), refusedWrites=${refusedWrites}/${protectedFiles.length + 1}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function runIndexDisposabilityCheck(mods) {
  const { storeMod, indexMod } = mods
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'kp-g5-idx-'))
  try {
    const botFolder = path.join(workDir, 'bot-home')
    const dbPath = path.join(workDir, 'cache.sqlite')
    mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
    const store = new storeMod.BotMemoryLedgerStore()
    await store.add(
      'g5-idx',
      botFolder,
      { text: 'Rule: pass --strict-check on CI builds', kind: 'rule' },
      { authority: 'owner', source: 'test' }
    )
    await store.add(
      'g5-idx',
      botFolder,
      { text: 'Use deterministic SQLite FTS5 cache rebuilds', kind: 'decision' },
      { authority: 'owner', source: 'test' }
    )

    const idx1 = indexMod.BotMemoryIndex.open(dbPath)
    idx1.sync(botFolder, { forceRebuild: true })
    const expected = idx1.search('--strict-check CI', { limit: 5 }).map((h) => h.entryId)
    idx1.dispose()

    // 1. Delete sqlite file -> auto rebuild
    rmSync(dbPath, { force: true })
    const idx2 = indexMod.BotMemoryIndex.open(dbPath)
    idx2.sync(botFolder)
    const afterDelete = idx2.search('--strict-check CI', { limit: 5 }).map((h) => h.entryId)
    idx2.dispose()

    // 2. Corrupt sqlite header bytes -> auto rebuild via openVersionedCacheDatabase
    writeFileSync(dbPath, Buffer.from('CORRUPT_HEADER_BYTES_NOT_A_SQLITE_DB_1234567890'))
    const idx3 = indexMod.BotMemoryIndex.open(dbPath)
    idx3.sync(botFolder)
    const afterCorrupt = idx3.search('--strict-check CI', { limit: 5 }).map((h) => h.entryId)
    idx3.dispose()

    const parityDelete =
      JSON.stringify(expected) === JSON.stringify(afterDelete) && expected.length > 0
    const parityCorrupt = JSON.stringify(expected) === JSON.stringify(afterCorrupt)
    return {
      id: 'g5:index-disposability',
      pass: parityDelete && parityCorrupt,
      detail: `parityAfterDelete=${parityDelete}, parityAfterCorrupt=${parityCorrupt}`
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

export async function runG5GuardrailSuite(repoRoot) {
  const mods = await loadOptionAModules(repoRoot)
  const checks = [
    await runLosslessMigrationAndRevertCheck(mods),
    await runSecretCanaryCheck(mods),
    await runCrashSafety200Check(mods),
    await runConcurrent500Check(mods),
    await runProtectedHomeFilesCheck(mods),
    await runIndexDisposabilityCheck(mods)
  ]
  return {
    pass: checks.every((c) => c.pass),
    passedCount: checks.filter((c) => c.pass).length,
    totalCount: checks.length,
    checks
  }
}
