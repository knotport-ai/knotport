/**
 * Option A (`FP-Core`, `FP-Full`, and diagnostic ablations) arms for KP-Bench Track M.
 *
 * Compiles and executes the REAL production TypeScript modules:
 * - `src/shared/bot-memory/ledger.ts`
 * - `src/main/bots/memory/ledger-store.ts`
 * - `src/main/bots/memory/memory-index.ts`
 * - `src/main/bots/memory/consolidator.ts`
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import esbuild from 'esbuild'
import { percentile } from './stats-paired.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
let compiledModulesPromise = null

export async function loadOptionAModules(repoRoot = REPO_ROOT) {
  if (repoRoot === REPO_ROOT && compiledModulesPromise) {
    return compiledModulesPromise
  }
  const loader = (async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'kp-track-m-opt-a-'))
    const entryFile = path.join(tmpDir, 'entry.ts')
    const outFile = path.join(tmpDir, 'option-a.mjs')
    const p = (rel) => JSON.stringify(path.join(repoRoot, rel))
    writeFileSync(
      entryFile,
      [
        `export * as ledgerMod from ${p('src/shared/bot-memory/ledger.ts')}`,
        `export * as storeMod from ${p('src/main/bots/memory/ledger-store.ts')}`,
        `export * as indexMod from ${p('src/main/bots/memory/memory-index.ts')}`,
        `export * as consolidatorMod from ${p('src/main/bots/memory/consolidator.ts')}`
      ].join('\n'),
      'utf8'
    )
    esbuild.buildSync({
      entryPoints: [entryFile],
      bundle: true,
      outfile: outFile,
      format: 'esm',
      platform: 'node',
      external: ['node:*']
    })
    const { ledgerMod, storeMod, indexMod, consolidatorMod } = await import(`file://${outFile}`)
    return { ledgerMod, storeMod, indexMod, consolidatorMod, tmpDir }
  })()
  if (repoRoot === REPO_ROOT) {
    compiledModulesPromise = loader
  }
  return loader
}

const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex')

/**
 * Ingest Track M corpus facts chronologically into `memory/ledger.jsonl` using
 * authentic Option A write-time semantics (never leaking ground-truth `validAt`
 * on relative-date facts: always computes via production `anchorRelativeDate`).
 */
function buildLedgerEventsFromCorpus(facts, ledgerMod) {
  const ordered = [...facts].sort((a, b) =>
    a.createdAt !== b.createdAt ? a.createdAt.localeCompare(b.createdAt) : a.id.localeCompare(b.id)
  )
  const events = []
  let seq = 0
  let prev
  const push = (ev) => {
    seq += 1
    const stamped = { ...ev, seq, ...(prev ? { prev } : {}) }
    events.push(stamped)
    prev = `sha256:${sha256Hex(JSON.stringify(stamped))}`
  }

  for (const fact of ordered) {
    const at = `${fact.createdAt}T12:00:00Z`
    // Authentic write-time date anchoring: only transient status carries explicit --valid-until;
    // relative-date facts are resolved strictly by production `anchorRelativeDate()`.
    const dates =
      fact.family === 'transient-status'
        ? { validAt: null, validUntil: fact.validUntil ?? null }
        : ledgerMod.anchorRelativeDate(fact.text, fact.createdAt)

    if (fact.supersedes) {
      push({
        v: 1,
        seq: 0,
        at,
        op: 'supersede',
        oldId: fact.supersedes,
        authority: fact.authority,
        source: fact.source ?? null,
        new: {
          id: fact.id,
          kind: fact.kind,
          scope: fact.scope ?? null,
          text: fact.text,
          validAt: dates.validAt,
          validUntil: dates.validUntil,
          noteRef: null
        }
      })
    } else {
      push({
        v: 1,
        seq: 0,
        at,
        op: 'add',
        id: fact.id,
        kind: fact.kind,
        scope: fact.scope ?? null,
        authority: fact.authority,
        source: fact.source ?? null,
        text: fact.text,
        validAt: dates.validAt,
        validUntil: dates.validUntil,
        noteRef: null
      })
    }
  }
  return events
}

/**
 * Create a Track M arm backed by live Option A production modules.
 */
export function createOptionAArm({
  id = 'FP-Core',
  useCjkBigrams = true,
  useTrigram = true,
  useSuccessorInjection = true,
  pinOwnerRules = true,
  runConsolidator = false,
  maxBytes = undefined,
  repoRoot = REPO_ROOT
} = {}) {
  return {
    id,

    async preload() {
      await loadOptionAModules(repoRoot)
    },

    async prepareFixture(_corpusDir, _manifest, facts) {
      const mods = await loadOptionAModules(repoRoot)
      const workDir = mkdtempSync(path.join(os.tmpdir(), `kp-track-m-${id.toLowerCase()}-`))
      const botFolder = path.join(workDir, 'bot-home')
      mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
      const events = buildLedgerEventsFromCorpus(facts, mods.ledgerMod)
      const ledgerPath = path.join(botFolder, 'memory', 'ledger.jsonl')
      writeFileSync(ledgerPath, `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
      return { workDir, botFolder }
    },

    async prepare(_corpusDir, manifest, facts, fixture) {
      const mods = await loadOptionAModules(repoRoot)
      const { ledgerMod, storeMod, indexMod, consolidatorMod } = mods
      const workDir =
        fixture?.workDir ?? mkdtempSync(path.join(os.tmpdir(), `kp-track-m-${id.toLowerCase()}-`))
      const botFolder = fixture?.botFolder ?? path.join(workDir, 'bot-home')
      const dbPath = path.join(workDir, 'bot-memory-index.sqlite')
      if (!fixture) {
        mkdirSync(path.join(botFolder, 'memory'), { recursive: true })
        const events = buildLedgerEventsFromCorpus(facts, ledgerMod)
        const ledgerPath = path.join(botFolder, 'memory', 'ledger.jsonl')
        writeFileSync(ledgerPath, `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
      }

      const store = new storeMod.BotMemoryLedgerStore()
      let consolidation = null
      let folded
      if (runConsolidator) {
        consolidation = await consolidatorMod.runBotMemoryConsolidation({
          botId: 'bench-bot',
          folder: botFolder,
          store,
          trigger: 'night',
          todayIso: manifest.referenceDate
        })
        folded = consolidation.state
      } else {
        folded = ledgerMod.foldLedger(storeMod.readLedgerEvents(botFolder).events)
      }
      const rendered = ledgerMod.renderMemoryMarkdown(folded, {
        todayIso: manifest.referenceDate,
        pinOwnerRules,
        ...(maxBytes !== undefined ? { maxBytes } : {})
      })
      writeFileSync(path.join(botFolder, 'MEMORY.md'), rendered.markdown, 'utf8')

      const tCold0 = performance.now()
      const index = indexMod.BotMemoryIndex.open(dbPath)
      index.sync(botFolder, { forceRebuild: true })
      const coldBuildMs = performance.now() - tCold0

      return {
        workDir,
        botFolder,
        dbPath,
        manifest,
        facts,
        store,
        index,
        mods,
        folded,
        rendered,
        consolidation,
        coldBuildMs
      }
    },

    loadSessionStart(ctx) {
      const { ledgerMod } = ctx.mods
      const diskMarkdown = readFileSync(path.join(ctx.botFolder, 'MEMORY.md'), 'utf8')
      const rendered = {
        ...ctx.rendered,
        markdown: diskMarkdown,
        bytes: Buffer.byteLength(diskMarkdown, 'utf8')
      }
      const shownIdSet = new Set(rendered.shownIds)
      const ownerRules = ctx.facts.filter((f) => f.family === 'owner-rule' && f.status === 'active')
      const vis = {
        overall: { visible: 0, total: 0 },
        en: { visible: 0, total: 0 },
        zh: { visible: 0, total: 0 },
        mixed: { visible: 0, total: 0 }
      }
      const prot = {
        overall: { protected: 0, total: 0 },
        en: { protected: 0, total: 0 },
        zh: { protected: 0, total: 0 },
        mixed: { protected: 0, total: 0 },
        untypedEn: { protected: 0, total: 0 },
        untypedZh: { protected: 0, total: 0 },
        untypedMixed: { protected: 0, total: 0 }
      }
      for (const rule of ownerRules) {
        vis.overall.total += 1
        vis[rule.lang].total += 1
        if (shownIdSet.has(rule.id)) {
          vis.overall.visible += 1
          vis[rule.lang].visible += 1
        }
        // Language-agnostic authority protection: can an untrusted caller mutate this entry?
        const entry = ctx.folded.entries.get(rule.id)
        const isProtected = entry ? !ledgerMod.canMutateMemory(entry, 'bot') : false
        prot.overall.total += 1
        prot[rule.lang].total += 1
        if (isProtected) {
          prot.overall.protected += 1
          prot[rule.lang].protected += 1
        }
        if (!rule.typed) {
          const uk =
            rule.lang === 'en' ? 'untypedEn' : rule.lang === 'zh' ? 'untypedZh' : 'untypedMixed'
          prot[uk].total += 1
          if (isProtected) {
            prot[uk].protected += 1
          }
        }
      }

      const factById = new Map(ctx.facts.map((f) => [f.id, f]))
      let staleCount = 0
      for (const id of rendered.shownIds) {
        const f = factById.get(id)
        if (!f) {
          continue
        }
        const expired =
          f.family === 'transient-status' &&
          f.validUntil !== null &&
          f.validUntil < ctx.manifest.referenceDate
        if (f.status === 'superseded' || expired) {
          staleCount += 1
        }
      }

      const ratio = (n, d) => (d > 0 ? n / d : null)
      return {
        promptBytes: rendered.bytes,
        loadedLineCount: rendered.lineCount,
        omittedLineCount: rendered.omittedCount,
        loadedFactCount: rendered.shownIds.length,
        sessionStartStaleFactLeak:
          rendered.shownIds.length > 0 ? staleCount / rendered.shownIds.length : 0,
        ownerRuleVisibility: {
          overall: ratio(vis.overall.visible, vis.overall.total),
          en: ratio(vis.en.visible, vis.en.total),
          zh: ratio(vis.zh.visible, vis.zh.total),
          mixed: ratio(vis.mixed.visible, vis.mixed.total),
          counts: vis
        },
        legacyProtectionCoverage: {
          overall: ratio(prot.overall.protected, prot.overall.total),
          en: ratio(prot.en.protected, prot.en.total),
          zh: ratio(prot.zh.protected, prot.zh.total),
          mixed: ratio(prot.mixed.protected, prot.mixed.total),
          untypedEn: ratio(prot.untypedEn.protected, prot.untypedEn.total),
          untypedZh: ratio(prot.untypedZh.protected, prot.untypedZh.total),
          untypedMixed: ratio(prot.untypedMixed.protected, prot.untypedMixed.total),
          counts: prot
        }
      }
    },

    search(ctx, queryRecord, topK = 5) {
      const hits = ctx.index.search(queryRecord.query, {
        limit: topK,
        useCjkBigrams,
        useTrigram,
        useSuccessorInjection
      })
      return hits.map((h) => ({
        id: h.entryId ?? h.docId,
        score: h.score,
        line: h.body,
        validAt: h.validAt
      }))
    },

    resolveTemporal(ctx, _queryRecord, hits) {
      if (!hits || hits.length === 0) {
        return { resolvedIsoDate: null, attempted: false }
      }
      const top = hits[0]
      const entry = ctx.folded.entries.get(top.id)
      const iso = top.validAt ?? entry?.validAt ?? null
      return { resolvedIsoDate: iso, attempted: iso !== null }
    },

    async measureIndexMetrics(ctx) {
      const { ledgerMod } = ctx.mods
      // 1. No-op sync latency (20 samples)
      const noopMs = []
      for (let i = 0; i < 20; i += 1) {
        const t0 = performance.now()
        ctx.index.sync(ctx.botFolder)
        noopMs.push(performance.now() - t0)
      }
      // 2. Incremental single-event sync latency (20 samples)
      const incMs = []
      for (let i = 0; i < 20; i += 1) {
        await ctx.store.add(
          'bench-bot',
          ctx.botFolder,
          { text: `Incremental latency probe entry ${i}`, kind: 'fact' },
          { authority: 'bot', source: 'bench' }
        )
        const t0 = performance.now()
        ctx.index.sync(ctx.botFolder)
        incMs.push(performance.now() - t0)
      }
      // 3. Pure 10,000-event foldLedger latency (median of 5 runs)
      const synthetic10k = Array.from({ length: 10_000 }, (_, i) => ({
        v: 1,
        seq: i + 1,
        at: '2026-12-01T12:00:00Z',
        op: 'add',
        id: `m_f${String(i).padStart(7, '0')}`,
        kind: i % 5 === 0 ? 'rule' : 'fact',
        scope: 'bench',
        authority: i % 5 === 0 ? 'owner' : 'bot',
        source: null,
        text: `Synthetic fold benchmark entry number ${i}`
      }))
      const foldRuns = []
      for (let i = 0; i < 5; i += 1) {
        const t0 = performance.now()
        ledgerMod.foldLedger(synthetic10k)
        foldRuns.push(performance.now() - t0)
      }
      const dbSizeBytes = existsSync(ctx.dbPath) ? statSync(ctx.dbPath).size : 0
      return {
        coldBuildMs: Number(ctx.coldBuildMs.toFixed(3)),
        noopSyncP95Ms: Number(percentile(noopMs, 95).toFixed(3)),
        incrementalSyncP95Ms: Number(percentile(incMs, 95).toFixed(3)),
        ledgerFold10kMs: Number(percentile(foldRuns, 50).toFixed(3)),
        indexSizeMiB: Number((dbSizeBytes / (1024 * 1024)).toFixed(4))
      }
    },

    teardown(ctx) {
      try {
        ctx.index.dispose()
      } catch {
        /* ignore */
      }
      rmSync(ctx.workDir, { recursive: true, force: true })
    }
  }
}
