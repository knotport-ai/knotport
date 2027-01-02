import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  anchorRelativeDate,
  BOT_MEMORY_INDEX_LINE_CAP,
  BOT_MEMORY_MAX_BYTES,
  canMutateMemory,
  foldLedger,
  renderMemoryMarkdown
} from '../../../shared/bot-memory/ledger'
import {
  CONSOLIDATION_IDLE_MS,
  evaluateConsolidationTrigger,
  planDeterministicHygiene,
  runBotMemoryConsolidation,
  validateProposedOps
} from './consolidator'
import {
  assertAllowedMemoryPath,
  BotMemoryError,
  BotMemoryLedgerStore,
  migrateLegacyBotMemory,
  readLedgerEvents
} from './ledger-store'
import { BotMemoryIndex } from './memory-index'

const dirs: string[] = []
function makeBotDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-opt-a-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length > 0) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

describe('Option A first-principles bot memory', () => {
  it('anchors unambiguous EN/ZH relative dates at write time without guessing ambiguous phrases', () => {
    expect(anchorRelativeDate('Ship release tomorrow', '2026-06-10')).toEqual({
      validAt: '2026-06-11',
      validUntil: null
    })
    expect(anchorRelativeDate('Run check in 3 days', '2026-06-10')).toEqual({
      validAt: '2026-06-13',
      validUntil: null
    })
    expect(anchorRelativeDate('\u4e24\u5929\u540e\u53d1\u5e03', '2026-06-10')).toEqual({
      validAt: '2026-06-12',
      validUntil: null
    })
    expect(anchorRelativeDate('\u6628\u5929\u5b8c\u6210\u590d\u76d8', '2026-06-10')).toEqual({
      validAt: '2026-06-09',
      validUntil: null
    })
    expect(anchorRelativeDate('Sometime next quarter', '2026-06-10')).toEqual({
      validAt: null,
      validUntil: null
    })
  })

  it('protects owner rules equally in EN and ZH by typed authority without language regexes', () => {
    expect(canMutateMemory({ authority: 'owner', kind: 'rule' }, 'bot')).toBe(false)
    expect(canMutateMemory({ authority: 'owner', kind: 'preference' }, 'external')).toBe(false)
    expect(canMutateMemory({ authority: 'owner', kind: 'decision' }, 'bot')).toBe(false)
    expect(canMutateMemory({ authority: 'owner', kind: 'rule' }, 'owner')).toBe(true)
    expect(canMutateMemory({ authority: 'owner', kind: 'rule' }, 'owner-delegated')).toBe(true)
    expect(canMutateMemory({ authority: 'bot', kind: 'fact' }, 'bot')).toBe(true)
  })

  it('migrates legacy MEMORY.md and archive.md losslessly, idempotently, and pins EN + ZH owner rules', async () => {
    const dir = makeBotDir()
    const legacyMd = [
      '# Memory',
      '- 2026-04-01 Always run pnpm install --frozen-lockfile',
      '- 2026-04-02 \u53d1\u5e03\u524d\u5fc5\u987b\u6709\u4e24\u540d\u5de5\u7a0b\u5e08\u8bc4\u5ba1',
      '- 2026-04-03 Deployment note \u00b7 from: Slack, Alex'
    ].join('\n')
    fs.writeFileSync(path.join(dir, 'MEMORY.md'), `${legacyMd}\n`, 'utf8')
    fs.mkdirSync(path.join(dir, 'memory'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'memory', 'archive.md'),
      '- 2026-03-01 ~~Old staging cluster ip~~\n',
      'utf8'
    )

    const first = migrateLegacyBotMemory(dir, { todayIso: '2026-06-01' })
    expect(first.migrated).toBe(true)
    expect(first.importedActive).toBe(3)
    expect(first.importedArchived).toBe(1)
    expect(fs.readFileSync(first.backupPath!, 'utf8')).toBe(`${legacyMd}\n`)

    const second = migrateLegacyBotMemory(dir, { todayIso: '2026-06-01' })
    expect(second.migrated).toBe(false)

    const folded = foldLedger(readLedgerEvents(dir).events)
    const ownerRules = folded.active.filter((e) => e.authority === 'owner')
    expect(ownerRules).toHaveLength(2)
    expect(folded.active.some((e) => e.authority === 'external')).toBe(true)

    const store = new BotMemoryLedgerStore()
    await expect(
      store.forget('b1', dir, ownerRules[1]!.id, { authority: 'bot', source: 'bot-turn' })
    ).rejects.toThrow(BotMemoryError)
  })

  it('renders pinned-first MEMORY.md within 200 lines & 25,600 bytes even with 220+ rules', async () => {
    const dir = makeBotDir()
    const store = new BotMemoryLedgerStore()
    const own = { authority: 'owner' as const, source: 'owner-settings' }
    for (let i = 0; i < 210; i += 1) {
      await store.add(
        'b1',
        dir,
        {
          kind: 'rule',
          scope: 'ops',
          text: `Rule ${i}: enforce strict verification check_${i}`
        },
        own
      )
    }
    const folded = foldLedger(readLedgerEvents(dir).events)
    const rendered = renderMemoryMarkdown(folded)
    expect(rendered.lineCount).toBeLessThanOrEqual(BOT_MEMORY_INDEX_LINE_CAP)
    expect(rendered.bytes).toBeLessThanOrEqual(BOT_MEMORY_MAX_BYTES)
    expect(rendered.shownIds).toHaveLength(210)
  })

  it('reconciles idle owner edits, re-renders rogue turn edits, and repairs torn ledger tails', async () => {
    const dir = makeBotDir()
    const store = new BotMemoryLedgerStore()
    const own = { authority: 'owner' as const, source: 'owner-settings' }
    const added = await store.add('b1', dir, { kind: 'rule', text: 'Keep logs structured' }, own)

    // Idle owner edit adds a direct line
    const mdPath = path.join(dir, 'MEMORY.md')
    fs.appendFileSync(mdPath, '- 2026-06-10 Never force-push main\n', 'utf8')
    const rec = await store.reconcileIdleOwnerEdit('b1', dir)
    expect(rec.reconciled).toBeGreaterThanOrEqual(1)

    // Rogue bot edit during a turn is overwritten deterministically with a 1-line hint
    fs.appendFileSync(mdPath, '- rogue direct edit\n', 'utf8')
    const check = await store.handleTurnEndMemoryCheck('b1', dir)
    expect(check.hint).toBeTruthy()
    expect(fs.readFileSync(mdPath, 'utf8')).not.toContain('rogue direct edit')
    expect(fs.readFileSync(mdPath, 'utf8')).toContain(added.entry.id)

    // Torn tail line is repaired automatically on read
    fs.appendFileSync(path.join(dir, 'memory', 'ledger.jsonl'), '{"v":1,"seq":999,"op":', 'utf8')
    const repaired = readLedgerEvents(dir)
    expect(repaired.repairedTornTail).toBe(true)
    expect(repaired.events.length).toBeGreaterThanOrEqual(2)
  })

  it('takes in only the lines the owner changed or deleted', async () => {
    const dir = makeBotDir()
    const store = new BotMemoryLedgerStore()
    const own = { authority: 'owner' as const, source: 'owner-settings' }
    for (const text of ['Keep logs structured', 'Ship on Fridays', 'Name branches after work']) {
      await store.add('b1', dir, { kind: 'rule', text }, own)
    }
    const before = (await store.ensureReady('b1', dir)).active
    const mdPath = path.join(dir, 'MEMORY.md')
    const lines = fs.readFileSync(mdPath, 'utf8').split('\n')
    const edited = lines
      .filter((line) => !line.includes('Name branches'))
      .map((line) => line.replace('Fridays', 'Mondays'))
    fs.writeFileSync(mdPath, edited.join('\n'))

    expect(await store.reconcileIdleOwnerEdit('b1', dir)).toEqual({ reconciled: 2 })
    const { active } = await store.ensureReady('b1', dir)
    expect(active).toHaveLength(2)
    expect(active[0]).toEqual(before[0])
    expect(active[1]?.text).toContain('Ship on Mondays')
  })

  it('blocks writes outside memory paths and rejects secrets before append', async () => {
    const dir = makeBotDir()
    expect(() => assertAllowedMemoryPath(dir, path.join(dir, 'SOUL.md'))).toThrow(BotMemoryError)
    expect(() => assertAllowedMemoryPath(dir, path.join(dir, 'HEARTBEAT.md'))).toThrow(
      BotMemoryError
    )
    const store = new BotMemoryLedgerStore()
    const fakeSecret = `${'sk'}-${'ant-api03-'}1234567890abcdef1234567890abcdef`
    await expect(
      store.add(
        'b1',
        dir,
        { kind: 'fact', text: `API key ${fakeSecret}` },
        { authority: 'owner', source: 'test' }
      )
    ).rejects.toThrow(BotMemoryError)
  })

  it('indexes and searches bilingual EN/ZH, exact symbols, superseded successors, and rebuilds after deletion', async () => {
    const dir = makeBotDir()
    const store = new BotMemoryLedgerStore()
    const own = { authority: 'owner' as const, source: 'owner-settings' }
    const old = await store.add(
      'b1',
      dir,
      { kind: 'decision', scope: 'build', text: 'Default bundler is webpack for portal-web' },
      own
    )
    const sup = await store.supersede(
      'b1',
      dir,
      old.entry.id,
      { text: 'Default bundler is esbuild for portal-web', reason: 'faster builds' },
      own
    )
    await store.add(
      'b1',
      dir,
      { kind: 'rule', scope: 'release', text: 'Always pass --frozen-lockfile during CI builds' },
      own
    )
    await store.add(
      'b1',
      dir,
      {
        kind: 'rule',
        scope: 'release',
        text: '\u53d1\u5e03\u6d41\u6c34\u7ebf\u5fc5\u987b\u6709\u4e24\u540d\u5de5\u7a0b\u5e08\u8bc4\u5ba1'
      },
      own
    )

    const dbPath = path.join(dir, 'cache.sqlite')
    const idx = BotMemoryIndex.open(dbPath)
    idx.sync(dir)

    // Superseded query injects active successor
    const supHits = idx.search('Default bundler webpack portal-web', { limit: 3 })
    expect(supHits[0]?.entryId).toBe(sup.newEntry.id)
    expect(supHits[0]?.injectedFromSuperseded).toBe(old.entry.id)

    // Exact symbol match
    const symHits = idx.search('--frozen-lockfile', { limit: 3 })
    expect(symHits[0]?.body).toContain('--frozen-lockfile')

    // CJK bigram match
    const zhHits = idx.search('\u53d1\u5e03\u6d41\u6c34\u7ebf\u5de5\u7a0b\u5e08\u8bc4\u5ba1', {
      limit: 3
    })
    expect(zhHits[0]?.body).toContain('\u8bc4\u5ba1')

    // Disposable rebuild after index file deletion
    idx.dispose()
    fs.rmSync(dbPath, { force: true })
    const idx2 = BotMemoryIndex.open(dbPath)
    idx2.sync(dir)
    expect(idx2.search('--frozen-lockfile', { limit: 3 })[0]?.body).toContain('--frozen-lockfile')
    idx2.dispose()
  })

  it('runs governor-gated consolidation with dry-run, deterministic hygiene, atomic commit, and 1-event revert', async () => {
    const now = new Date(2026, 5, 15, 14, 0, 0).getTime()
    const headroom = {
      v: 1 as const,
      seq: 1,
      sampledAtMs: now - 500,
      stale: false,
      source: 'native' as const,
      host: {
        cpuBusyPct: 20,
        foregroundHeadroomPct: 80,
        ramUsedMiB: 4096,
        ramTotalMiB: 16_384,
        swapUsedMiB: 0,
        memoryPressure: 'normal' as const,
        diskFreeGiB: 100,
        diskTotalGiB: 500
      },
      power: {
        source: 'ac' as const,
        chargePct: 100,
        remainingMinutes: null,
        lowPowerMode: false,
        thermal: 'nominal' as const,
        policyMode: 'ac-full' as const
      }
    }
    const baseTrig = {
      now,
      lastActivityAt: now - CONSOLIDATION_IDLE_MS - 1000,
      telemetry: headroom,
      state: {},
      activeCount: 10,
      renderedBytes: 1000,
      exactDupCount: 1,
      expiredFactCount: 0
    }
    expect(evaluateConsolidationTrigger(baseTrig).allowed).toBe(true)
    expect(evaluateConsolidationTrigger({ ...baseTrig, lastActivityAt: now - 1000 }).reason).toBe(
      'not_idle'
    )
    expect(
      evaluateConsolidationTrigger({
        ...baseTrig,
        state: { lastDayRunDate: '2026-06-15' }
      }).reason
    ).toBe('daytime_quota_used')

    const dir = makeBotDir()
    const store = new BotMemoryLedgerStore()
    const own = { authority: 'owner' as const, source: 'owner-settings' }
    const bot = { authority: 'bot' as const, source: 'chat:s1' }
    const r1 = await store.add('b1', dir, { kind: 'rule', text: 'Owner rule stays protected' }, own)
    const f1 = await store.add(
      'b1',
      dir,
      { kind: 'fact', text: 'Temporary freeze', validUntil: '2026-05-01' },
      bot
    )

    const folded = foldLedger(readLedgerEvents(dir).events)
    const det = planDeterministicHygiene(folded.active, '2026-06-15')
    expect(det.expiredFactCount).toBe(1)

    // Validator refuses bot-proposed archive on owner rule
    const val = validateProposedOps(
      [{ op: 'archive', targetId: r1.entry.id, reason: 'stale' }],
      folded.entries,
      new Set()
    )
    expect(val.accepted).toHaveLength(0)
    expect(val.skipped[0]).toContain('owner_protected')

    // Dry-run does not mutate ledger
    const dry = await runBotMemoryConsolidation({
      botId: 'b1',
      folder: dir,
      store,
      trigger: 'manual',
      todayIso: '2026-06-15',
      dryRun: true
    })
    expect(dry.committed).toBe(false)
    expect(dry.plan.ops).toHaveLength(1)

    // Real commit archives expired fact in 1 event, then 1-event revert restores it
    const committed = await runBotMemoryConsolidation({
      botId: 'b1',
      folder: dir,
      store,
      trigger: 'manual',
      todayIso: '2026-06-15'
    })
    expect(committed.committed).toBe(true)
    expect(foldLedger(readLedgerEvents(dir).events).entries.get(f1.entry.id)?.status).toBe(
      'archived'
    )

    await store.revert('b1', dir, committed.seq!, own)
    expect(foldLedger(readLedgerEvents(dir).events).entries.get(f1.entry.id)?.status).toBe('active')
  })
})
