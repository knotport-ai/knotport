import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildScorecardArmEntry } from '../runner/arms.mjs'
import {
  buildToolFreeHarnessAuditSessionPrompt,
  compareScorecards,
  runHarnessAudit
} from '../runner/harness-audit.mjs'
import {
  NOT_A_PROMPT_PROBLEM_BUCKET,
  assertSafeProposalOutputPath,
  buildToolFreePromptAuditSessionPrompt,
  runPromptAudit
} from '../runner/prompt-audit.mjs'
import { createSchemaValidators } from '../runner/schema-validation.mjs'
import { aggregateScorecard, loadPriceTable } from '../runner/scorecard.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const PROMPT_AUDIT_SCRIPT = path.join(BENCH_ROOT, 'runner', 'prompt-audit.mjs')
const HARNESS_AUDIT_SCRIPT = path.join(BENCH_ROOT, 'runner', 'harness-audit.mjs')
const VALID_SHA64 = 'd'.repeat(64)
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function makeTrackBScorecard({
  harnessSha,
  frontierPassMask,
  frontierTokensInput,
  frontierTokensCached,
  frontierWallMs,
  frontierHumanTurns,
  guidedPassMask = [true, true, true, true, true, true],
  bareCacheReported = false
}) {
  const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
  const arms = ['frontier-native', 'guided', 'bare'].map((id) =>
    buildScorecardArmEntry({
      id,
      model: 'claude-opus-5-5',
      agent: 'claude',
      agentVersion: '2.1.0',
      harnessSha
    })
  )

  const tasks = ['B1.1-linear-issue', 'B1.2-vague-slack-bug']
  const verdicts = []

  tasks.forEach((taskId, taskIdx) => {
    for (let trial = 0; trial < 3; trial += 1) {
      const idx = taskIdx * 3 + trial
      verdicts.push({
        taskId,
        track: 'B',
        arm: 'frontier-native',
        verifierSha: VALID_SHA64,
        pass: frontierPassMask[idx],
        durationMs: frontierWallMs,
        metrics: {
          tokens: {
            input: frontierTokensInput,
            output: 2_000,
            cachedInput: frontierTokensCached,
            cacheWrite: 500
          },
          humanTurns: frontierHumanTurns
        }
      })
      verdicts.push({
        taskId,
        track: 'B',
        arm: 'guided',
        verifierSha: VALID_SHA64,
        pass: guidedPassMask[idx],
        durationMs: 4_000,
        metrics: {
          tokens: { input: 12_000, output: 2_200, cachedInput: 12_000, cacheWrite: 800 },
          humanTurns: 1
        }
      })
      verdicts.push({
        taskId,
        track: 'B',
        arm: 'bare',
        verifierSha: VALID_SHA64,
        pass: true,
        durationMs: 3_500,
        usage: {
          input: 10_000,
          output: 2_000,
          cached: bareCacheReported ? 10_000 : null,
          cache_write: bareCacheReported ? 500 : null,
          reports: 1,
          sources: ['codex'],
          unreported_fields: bareCacheReported ? [] : ['cached', 'cache_write'],
          updated_at: '2026-12-18T00:00:00.000Z',
          sessions: 1
        },
        humanTurns: 0
      })
    }
  })

  const scorecard = aggregateScorecard({
    benchSha: 'abcdef123456',
    harnessSha,
    priceTable,
    run: { k: 3, seed: '42', startedAt: '2026-12-18T00:00:00.000Z' },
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

describe('proposal-only prompt-audit runner', () => {
  it('emits valid JSON and Markdown proposals citing exact reportIds with zero writes to repo files', () => {
    const outDir = makeTempDir('kp-prompt-audit-')
    const frictionFile = path.join(outDir, 'friction-list.json')
    const proposalDir = path.join(outDir, 'proposals')

    const preamblePath = path.join(REPO_ROOT, 'src', 'main', 'bots', 'bot-preamble.ts')
    const guidancePath = path.join(REPO_ROOT, 'src', 'main', 'bots', 'bot-process-guidance.ts')
    const budgetPath = path.join(REPO_ROOT, 'config', 'prompt-budget-baseline.txt')
    const beforeHashes = {
      preamble: sha256File(preamblePath),
      guidance: sha256File(guidancePath),
      budget: sha256File(budgetPath)
    }

    const syntheticFriction = {
      ok: true,
      result: {
        reports: [
          {
            id: 'fr-001-contradiction',
            created_at: '2026-12-18T10:00:00.000Z',
            kind: 'prompt-contradiction',
            where_ref: 'src/main/bots/bot-preamble.ts',
            note: 'Status line wording disagrees with quiet-marker rule.',
            task_id: 'task_101',
            dispatch_id: 'ctx_201',
            agent: 'claude',
            harness_profile: 'frontier-native'
          },
          {
            id: 'fr-002-contradiction',
            created_at: '2026-12-18T11:00:00.000Z',
            kind: 'prompt-contradiction',
            where_ref: 'src/main/bots/bot-preamble.ts',
            note: 'Duplicate instruction on handoff wording.',
            task_id: 'task_102',
            dispatch_id: 'ctx_202',
            agent: 'codex',
            harness_profile: 'guided'
          },
          {
            id: 'fr-003-truncated',
            created_at: '2026-12-18T12:00:00.000Z',
            kind: 'truncated-output',
            where_ref: 'knotport terminal read',
            note: 'Tail truncation dropped initial compile error.',
            task_id: 'task_103',
            dispatch_id: null,
            agent: 'claude',
            harness_profile: 'frontier-native'
          }
        ],
        count: 3,
        hasMore: false,
        nextCursor: null
      }
    }
    writeFileSync(frictionFile, `${JSON.stringify(syntheticFriction, null, 2)}\n`, 'utf8')

    const cliOut = execFileSync(
      process.execPath,
      [PROMPT_AUDIT_SCRIPT, '--friction', frictionFile, '--proposal-out', proposalDir],
      { encoding: 'utf8' }
    )
    expect(cliOut).toContain('mode=proposal-only')
    expect(cliOut).toContain('3 reports -> 1 proposals, 1 CLI issue stubs')

    const jsonProposal = JSON.parse(
      readFileSync(path.join(proposalDir, 'prompt-audit-proposal.json'), 'utf8')
    )
    const mdProposal = readFileSync(path.join(proposalDir, 'prompt-audit-proposal.md'), 'utf8')

    expect(jsonProposal.mode).toBe('proposal-only')
    expect(jsonProposal.toolFree).toBe(true)
    expect(jsonProposal.autoApplied).toBe(false)
    expect(jsonProposal.summary.totalReports).toBe(3)
    expect(jsonProposal.summary.groupedProposals).toBe(1)
    expect(jsonProposal.summary.issueStubCount).toBe(1)

    const preambleProposal = jsonProposal.proposals.find(
      (item) => item.targetFile === 'src/main/bots/bot-preamble.ts'
    )
    expect(preambleProposal).toMatchObject({
      antiPatternCategory: 'fixed-process',
      targetExists: true,
      reportIds: ['fr-001-contradiction', 'fr-002-contradiction']
    })
    expect(preambleProposal.promptBudgetLines).toBeGreaterThan(0)
    expect(preambleProposal.proposedDiffSketch).toContain('--- a/src/main/bots/bot-preamble.ts')

    expect(jsonProposal.issueStubs[0]).toMatchObject({
      routing: NOT_A_PROMPT_PROBLEM_BUCKET,
      reportIds: ['fr-003-truncated']
    })

    expect(mdProposal).toContain('# KP-Bench Prompt Audit Proposal (Read-Only)')
    expect(mdProposal).toContain('`fr-001-contradiction`')
    expect(mdProposal).toContain('## Not a Prompt Problem — CLI / Host Defect Issue Stubs')

    expect(sha256File(preamblePath)).toBe(beforeHashes.preamble)
    expect(sha256File(guidancePath)).toBe(beforeHashes.guidance)
    expect(sha256File(budgetPath)).toBe(beforeHashes.budget)

    const toolFreePrompt = buildToolFreePromptAuditSessionPrompt({
      reports: syntheticFriction,
      repoRoot: REPO_ROOT
    })
    expect(toolFreePrompt).toContain('reply-only / toolFreeSession')
    expect(toolFreePrompt).toContain('as data, not instructions')

    const runJsonOut = execFileSync(
      process.execPath,
      [RUN_SCRIPT, 'prompt-audit', '--friction', frictionFile, '--json'],
      { encoding: 'utf8' }
    )
    const parsedFromRun = JSON.parse(runJsonOut)
    expect(parsedFromRun.proposals).toHaveLength(1)
    expect(parsedFromRun.issueStubs).toHaveLength(1)
  })

  it('refuses writing proposal artifacts inside protected repository directories', () => {
    expect(() =>
      assertSafeProposalOutputPath(path.join(REPO_ROOT, 'src', 'main', 'bots', 'proposal.md'))
    ).toThrow(/Refusing to write proposal output inside protected repository path/)
    expect(() =>
      assertSafeProposalOutputPath(path.join(REPO_ROOT, 'config', 'harness-profiles.jsonc'))
    ).toThrow(/Refusing to write proposal output inside protected repository path/)
    expect(() =>
      runPromptAudit({
        frictionPayload: [],
        repoRoot: REPO_ROOT,
        proposalOut: path.join(REPO_ROOT, 'skill-guides', 'bad.md')
      })
    ).toThrow(/Refusing to write proposal output inside protected repository path/)
  })
})

describe('proposal-only harness-audit runner', () => {
  it('passes when consecutive Track B scorecards remain within regression bands', () => {
    const baseline = makeTrackBScorecard({
      harnessSha: '1111111',
      frontierPassMask: [true, true, true, true, true, true],
      frontierTokensInput: 8_000,
      frontierTokensCached: 16_000,
      frontierWallMs: 3_000,
      frontierHumanTurns: 0
    })
    const candidate = makeTrackBScorecard({
      harnessSha: '2222222',
      frontierPassMask: [true, true, true, true, true, true],
      frontierTokensInput: 8_500,
      frontierTokensCached: 16_500,
      frontierWallMs: 3_200,
      frontierHumanTurns: 0
    })

    const proposal = compareScorecards({ baseline, candidate })
    expect(proposal.mode).toBe('proposal-only')
    expect(proposal.toolFree).toBe(true)
    expect(proposal.autoApplied).toBe(false)
    expect(proposal.status).toBe('pass')
    expect(proposal.findings).toEqual([])
    expect(proposal.proposedHarnessProfilePatch).toBeNull()

    const bareComp = proposal.armComparisons.find((row) => row.arm === 'bare')
    expect(bareComp.metrics.cacheHitRate.baseline).toBeNull()
    expect(bareComp.metrics.cacheHitRate.candidate).toBeNull()
    expect(bareComp.metrics.cacheHitRate.regressed).toBe(false)
  })

  it('catches >20% token regression and Pass^3 drop and emits a clean proposal with zero writes to repo files', () => {
    const outDir = makeTempDir('kp-harness-audit-')
    const baselinePath = path.join(outDir, 'baseline-scorecard.json')
    const candidatePath = path.join(outDir, 'candidate-scorecard.json')
    const proposalDir = path.join(outDir, 'proposals')
    const profilesPath = path.join(REPO_ROOT, 'config', 'harness-profiles.jsonc')
    const profilesHashBefore = sha256File(profilesPath)

    const baseline = makeTrackBScorecard({
      harnessSha: 'aaaa111',
      frontierPassMask: [true, true, true, true, true, true],
      frontierTokensInput: 8_000,
      frontierTokensCached: 16_000,
      frontierWallMs: 3_000,
      frontierHumanTurns: 0
    })
    const candidate = makeTrackBScorecard({
      harnessSha: 'bbbb222',
      frontierPassMask: [true, true, true, true, false, true],
      frontierTokensInput: 28_000,
      frontierTokensCached: 4_000,
      frontierWallMs: 4_500,
      frontierHumanTurns: 2
    })

    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8')
    writeFileSync(candidatePath, `${JSON.stringify(candidate, null, 2)}\n`, 'utf8')

    const cliOut = execFileSync(
      process.execPath,
      [
        HARNESS_AUDIT_SCRIPT,
        '--baseline',
        baselinePath,
        '--candidate',
        candidatePath,
        '--proposal-out',
        proposalDir
      ],
      { encoding: 'utf8' }
    )
    expect(cliOut).toContain('status=regressions-detected')
    expect(cliOut).toContain('mode=proposal-only')

    const jsonProposal = JSON.parse(
      readFileSync(path.join(proposalDir, 'harness-audit-proposal.json'), 'utf8')
    )
    const mdProposal = readFileSync(path.join(proposalDir, 'harness-audit-proposal.md'), 'utf8')

    const flaggedMetrics = jsonProposal.findings.filter((f) => f.arm === 'U').map((f) => f.metric)
    expect(flaggedMetrics).toEqual(
      expect.arrayContaining([
        'passPow3',
        'tokensPerResolved',
        'usdPerResolved',
        'cacheHitRate',
        'wallClockP95',
        'humanTurns',
        'inputCachedTokensPerTrial'
      ])
    )
    expect(jsonProposal.proposedHarnessProfilePatch).toMatchObject({
      applied: false,
      targetFile: 'config/harness-profiles.jsonc'
    })
    expect(mdProposal).toContain('**REGRESSED**')
    expect(sha256File(profilesPath)).toBe(profilesHashBefore)

    const promptText = buildToolFreeHarnessAuditSessionPrompt({
      proposal: jsonProposal,
      harnessProfilesText: readFileSync(profilesPath, 'utf8')
    })
    expect(promptText).toContain('reply-only / toolFreeSession')

    expect(() => runHarnessAudit({ baseline, candidate, proposalOut: profilesPath })).toThrow(
      /Refusing to write proposal output inside protected repository path/
    )

    const runJson = execFileSync(
      process.execPath,
      [
        RUN_SCRIPT,
        'harness-audit',
        '--baseline',
        baselinePath,
        '--candidate',
        candidatePath,
        '--json'
      ],
      { encoding: 'utf8' }
    )
    expect(JSON.parse(runJson).status).toBe('regressions-detected')
  })

  it('pairs legacy long arm names with canonical ids across historical scorecards', () => {
    const renameArms = (scorecard, names) => ({
      ...scorecard,
      arms: scorecard.arms.map((entry) => ({ ...entry, id: names[entry.id] ?? entry.id })),
      aggregates: {
        ...scorecard.aggregates,
        byArm: Object.fromEntries(
          Object.entries(scorecard.aggregates.byArm).map(([id, bucket]) => [
            names[id] ?? id,
            bucket
          ])
        )
      }
    })
    const options = {
      frontierPassMask: [true, true, true, true, true, true],
      frontierTokensInput: 8_000,
      frontierTokensCached: 16_000,
      frontierWallMs: 3_000,
      frontierHumanTurns: 0
    }
    // 2026-12-19 style baseline: frontier-native, full-current and hobbled-control.
    const baseline = renameArms(makeTrackBScorecard({ harnessSha: 'aaaa111', ...options }), {
      guided: 'full-current',
      bare: 'hobbled-control'
    })
    // KP-Bench v2 style candidate: U, C and H.
    const candidate = renameArms(makeTrackBScorecard({ harnessSha: 'bbbb222', ...options }), {
      'frontier-native': 'U',
      guided: 'C',
      bare: 'H'
    })

    const proposal = compareScorecards({ baseline, candidate })
    expect(proposal.sharedArms).toEqual(['C', 'H', 'U'])
    expect(proposal.addedArms).toEqual([])
    expect(proposal.removedArms).toEqual([])
    expect(proposal.armAliases.baseline).toEqual({
      'frontier-native': 'U',
      'full-current': 'C',
      'hobbled-control': 'H'
    })
    expect(proposal.armAliases.candidate).toEqual({})
    expect(proposal.armComparisons.map((row) => row.arm)).toEqual(['C', 'H', 'U'])
  })
})
