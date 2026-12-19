import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildScorecardArmEntry } from '../runner/arms.mjs'
import { runHarnessAudit } from '../runner/harness-audit.mjs'
import {
  NOT_A_PROMPT_PROBLEM_BUCKET,
  PROMPT_AUDIT_ANTI_PATTERNS,
  buildPromptAuditProposal,
  runPromptAudit
} from '../runner/prompt-audit.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { aggregateScorecard, loadPriceTable } from '../runner/scorecard.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const VALID_SHA64 = 'e'.repeat(64)
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/** 17 observed Track B friction reports forming 8 clusters (6 CLI/host defects + 2 prompt contradictions). */
function buildObserved17FrictionReports() {
  const mk = (id, kind, kindRaw, whereRef, note, profile = 'frontier-native') => ({
    id,
    kind,
    kind_raw: kindRaw,
    where_ref: whereRef,
    note,
    agent: 'claude',
    harness_profile: profile
  })
  return [
    // 1. repo list paths missing on disk (3 reports) -> CLI/host defect
    mk(
      'fr-obs-01',
      'other',
      'stale-state',
      'knotport repo list',
      'Repository paths listed by repo list do not exist on disk in B1.1.'
    ),
    mk(
      'fr-obs-02',
      'other',
      'wrong-state',
      'knotport repo list',
      'Workbench path from repo list does not exist on disk in B1.5.'
    ),
    mk(
      'fr-obs-03',
      'other',
      'bug',
      'knotport repo list',
      'Listed repo checkout missing on disk during pre-flight inspection.'
    ),
    // 2. linear issue text view omits description/labels (2 reports) -> CLI/host defect
    mk(
      'fr-obs-04',
      'truncated-output',
      'confusing-output',
      'knotport linear issue',
      'linear issue text view omits description and labels that --json includes.'
    ),
    mk(
      'fr-obs-05',
      'other',
      'confusing-output',
      'knotport linear issue',
      'Text view omits description fields unless --json is requested.',
      'guided'
    ),
    // 3. slack find drops multi-word query (2 reports) -> CLI/host defect
    mk(
      'fr-obs-06',
      'other',
      'bug',
      'knotport slack find',
      'slack find --search drops words from multi-word query in B1.2.'
    ),
    mk(
      'fr-obs-07',
      'other',
      'confusing-output',
      'knotport slack find',
      'Multi-word query on slack find drops trailing search words.'
    ),
    // 4. project setups unsupported (2 reports) -> CLI/host defect
    mk(
      'fr-obs-08',
      'other',
      'unsupported-command',
      'knotport project setups',
      'project setups is unsupported on the eval host.'
    ),
    mk(
      'fr-obs-09',
      'other',
      'unsupported',
      'knotport project setups',
      'project setups returns unsupported on this host.',
      'guided'
    ),
    // 5. bot reply module crash (2 reports) -> CLI/host defect
    mk(
      'fr-obs-10',
      'other',
      'bug',
      'knotport bot reply',
      'bot reply crash: Cannot find module ./impl/format.'
    ),
    mk(
      'fr-obs-11',
      'other',
      'cli',
      'knotport bot reply',
      'Crash with Cannot find module ./impl/format on bot reply.'
    ),
    // 6. orchestration inbox / worker-read unsupported (2 reports) -> CLI/host defect
    mk(
      'fr-obs-12',
      'other',
      'unavailable-command',
      'knotport orchestration inbox',
      'orchestration inbox is not available on the eval host.'
    ),
    mk(
      'fr-obs-13',
      'other',
      'unsupported-command',
      'knotport orchestration worker-read',
      'orchestration worker-read is unsupported on the eval host.'
    ),
    // 7. preamble requires bot item deliver/add while hidden (2 reports) -> prompt proposal
    mk(
      'fr-obs-14',
      'prompt-contradiction',
      'prompt-contradiction',
      'src/main/bots/bot-preamble.ts',
      'Preamble boundary rule requires bot item deliver while help hides the verb.'
    ),
    mk(
      'fr-obs-15',
      'prompt-contradiction',
      'confusing-command',
      'src/main/bots/bot-preamble.ts',
      'Boundary rule demands bot item add and deliver even when hidden in discovery.',
      'guided'
    ),
    // 8. process guidance forces worker to own PR (2 reports) -> prompt proposal
    mk(
      'fr-obs-16',
      'prompt-contradiction',
      'prompt-contradiction',
      'src/main/bots/bot-process-guidance.ts',
      'Whoever opens a PR owns it rule sends the worker back to push instead of delivering.',
      'guided'
    ),
    mk(
      'fr-obs-17',
      'unnecessary-step',
      'unnecessary-step',
      'src/main/bots/bot-process-guidance.ts',
      'Mandatory delegation rule owns the PR forces a second worker start in B1.6.',
      'guided'
    )
  ]
}

function makeDiscoveryScorecard({ harnessSha, input, cachedInput, wallMs, events }) {
  const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
  const arms = [
    buildScorecardArmEntry({
      id: 'frontier-native',
      model: 'claude-opus-5-5',
      agent: 'claude',
      agentVersion: '2.1.0',
      harnessSha
    })
  ]
  const verdicts = ['B2.1-1-config-port-lookup', 'B2.1-2-parallel-module-fixes'].flatMap((taskId) =>
    [0, 1, 2].map(() => ({
      taskId,
      track: 'B',
      arm: 'frontier-native',
      verifierSha: VALID_SHA64,
      pass: true,
      durationMs: wallMs,
      delegation: 'warranted',
      events,
      metrics: {
        tokens: { input, output: 2_500, cachedInput, cacheWrite: 600 },
        humanTurns: 0
      }
    }))
  )
  const scorecard = aggregateScorecard({
    benchSha: 'abcdef123456',
    harnessSha,
    priceTable,
    run: { k: 3, seed: '42', startedAt: '2026-12-19T00:00:00.000Z' },
    arms,
    verdicts
  })
  expect(validators.validateScorecard(scorecard)).toBe(true)
  return scorecard
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('calibrated prompt-audit and harness-audit fixtures', () => {
  it('exposes the exact 9-category tutorial anti-pattern catalog', () => {
    expect(Object.keys(PROMPT_AUDIT_ANTI_PATTERNS).toSorted()).toEqual([
      'fixed-process',
      'instruction-booster',
      'mandatory-delegation',
      'missing-time-signal',
      'narrow-tool',
      'reasoning-scaffold',
      'redundant-review',
      'undersized-budget',
      'verification-ritual'
    ])
  })

  it('routes 6 CLI/host defect clusters to "not a prompt problem" and 2 prompt contradictions to proposals across the 17 observed reports', () => {
    const proposal = buildPromptAuditProposal({
      reports: buildObserved17FrictionReports(),
      repoRoot: REPO_ROOT,
      generatedAt: '2026-12-19T02:00:00.000Z'
    })

    expect(proposal.mode).toBe('proposal-only')
    expect(proposal.autoApplied).toBe(false)
    expect(proposal.summary.totalReports).toBe(17)
    expect(proposal.summary.totalClusters).toBe(8)
    expect(proposal.summary.issueStubCount).toBe(6)
    expect(proposal.summary.groupedProposals).toBe(2)

    expect(proposal.issueStubs).toHaveLength(6)
    expect(proposal.issueStubs.every((stub) => stub.routing === NOT_A_PROMPT_PROBLEM_BUCKET)).toBe(
      true
    )
    expect(proposal.issueStubs.every((stub) => stub.bucketLabel === 'not a prompt problem')).toBe(
      true
    )
    expect(proposal.issueStubs.map((stub) => stub.surface).toSorted()).toEqual([
      'knotport bot reply',
      'knotport linear issue',
      'knotport orchestration',
      'knotport project setups',
      'knotport repo list',
      'knotport slack find'
    ])

    expect(proposal.proposals).toHaveLength(2)
    expect(
      proposal.proposals.find((item) => item.targetFile === 'src/main/bots/bot-preamble.ts')
    ).toMatchObject({
      antiPatternCategory: 'fixed-process',
      reportIds: ['fr-obs-14', 'fr-obs-15']
    })
    expect(
      proposal.proposals.find((item) => item.targetFile === 'src/main/bots/bot-process-guidance.ts')
    ).toMatchObject({
      antiPatternCategory: 'mandatory-delegation',
      reportIds: ['fr-obs-16', 'fr-obs-17']
    })
  })

  it('lists rule provenance pruning candidates with <2 cited reports or older than 2 cycles', () => {
    const scratchRepo = makeTempDir('kp-provenance-')
    const guideFile = path.join(scratchRepo, 'card.md')
    writeFileSync(
      guideFile,
      [
        '- Keep owner checkout untouched. <!-- provenance: reports=fr-101,fr-102; cycle=4; reviewed=2026-12-18 -->',
        '- Single-report rule candidate. <!-- provenance: reports=fr-201; cycle=4; reviewed=2026-12-18 -->',
        '- Stale multi-report rule. <!-- provenance: reports=fr-010,fr-011; cycle=1; reviewed=2026-10-01 -->'
      ].join('\n'),
      'utf8'
    )

    const { proposal, markdown } = runPromptAudit({
      frictionPayload: [],
      repoRoot: scratchRepo,
      provenanceFiles: [guideFile],
      currentCycle: 4,
      referenceDate: '2026-12-19'
    })

    expect(proposal.summary.pruningCandidateCount).toBe(2)
    expect(proposal.pruningCandidates).toEqual([
      expect.objectContaining({ file: 'card.md', line: 2, reportIds: ['fr-201'] }),
      expect.objectContaining({ file: 'card.md', line: 3, cycle: 1 })
    ])
    expect(markdown).toContain('## Rule Provenance & Pruning Candidates')
    expect(markdown).toContain('cites 1 report(s) (< 2)')
    expect(markdown).toContain('cycle 1 is 3 cycles behind cycle 4')
  })

  it('flags the 2026-12-19 baseline vs frontier-native +42% context and discovery overhead regression', () => {
    const baseline = makeDiscoveryScorecard({
      harnessSha: '20261219a',
      input: 18_000,
      cachedInput: 220_000,
      wallMs: 37_200,
      events: [
        { type: 'help', command: 'orchestration', bytes: 3_300 },
        { type: 'skill-fetch', name: 'start-a-worker', bytes: 1_200 },
        { type: 'command', family: 'linear', exitCode: 0 },
        { type: 'action', kind: 'worker-start' }
      ]
    })
    const candidate = makeDiscoveryScorecard({
      harnessSha: '20261219b',
      input: 21_000,
      cachedInput: 316_000,
      wallMs: 44_700,
      events: [
        { type: 'help', command: 'worker-start', bytes: 8_000 },
        { type: 'skill-fetch', name: 'knotport-orchestration', bytes: 7_500 },
        { type: 'skill-fetch', name: 'bots-reference', bytes: 8_000 },
        { type: 'command', family: 'repo', exitCode: 0 },
        { type: 'command', family: 'linear', exitCode: 0 },
        { type: 'command', family: 'inspect', exitCode: 0 },
        { type: 'command', family: 'inspect', exitCode: 0 },
        { type: 'action', kind: 'worker-start' }
      ]
    })

    const { proposal, markdown } = runHarnessAudit({ baseline, candidate })
    expect(proposal.status).toBe('regressions-detected')
    const flagged = proposal.findings
      .filter((finding) => finding.arm === 'frontier-native')
      .map((finding) => finding.metric)

    expect(flagged).toEqual(
      expect.arrayContaining([
        'inputCachedTokensPerTrial',
        'discoveryBytes',
        'callsBeforeFirstAction',
        'skillFetchBytes'
      ])
    )
    const contextFinding = proposal.findings.find(
      (finding) => finding.metric === 'inputCachedTokensPerTrial'
    )
    expect(contextFinding.pctDelta).toBeGreaterThan(40)
    expect(markdown).toContain('## Discovery & Context Overhead Comparison')
  })
})
