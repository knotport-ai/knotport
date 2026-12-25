// The kp-ui benchmark's pass-rate report: one JSON file with every answer's verdict, and a Markdown
// table to read beside the gallery.
import { wilson } from '../bot-orchestration-eval/bot-orchestration-eval-report'
import type {
  KpUiBenchmarkPrompt,
  KpUiBenchmarkScore
} from '../../shared/kp-ui/benchmark/kp-ui-benchmark-score'

export type KpUiBenchmarkRun = {
  readonly agent: string
  readonly prompt: KpUiBenchmarkPrompt
  readonly score: KpUiBenchmarkScore
  readonly ms: number
  readonly infrastructure: string | null
}

export type KpUiBenchmarkTally = {
  readonly agent: string
  readonly version: string
  readonly passed: number
  readonly graded: number
  readonly infrastructure: number
  readonly interval: readonly [number, number]
  readonly medianMs: number
}

const isGraded = (run: KpUiBenchmarkRun): boolean => run.infrastructure === null

export function tallyKpUiBenchmark(
  runs: readonly KpUiBenchmarkRun[],
  versions: ReadonlyMap<string, string>
): KpUiBenchmarkTally[] {
  return [...new Set(runs.map((run) => run.agent))].map((agent) => {
    const mine = runs.filter((run) => run.agent === agent)
    const graded = mine.filter(isGraded)
    const passed = graded.filter((run) => run.score.passed).length
    const times = graded.map((run) => run.ms).sort((a, b) => a - b)
    return {
      agent,
      version: versions.get(agent) ?? 'version unknown',
      passed,
      graded: graded.length,
      infrastructure: mine.length - graded.length,
      interval: wilson(passed, graded.length),
      medianMs: times[Math.floor(times.length / 2)] ?? 0
    }
  })
}

/** Passes over every graded answer, from 0 to 1; no graded answer at all reads as 0. */
export function kpUiBenchmarkPassRate(runs: readonly KpUiBenchmarkRun[]): number {
  const graded = runs.filter(isGraded)
  return graded.length === 0 ? 0 : graded.filter((run) => run.score.passed).length / graded.length
}

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

function verdict(run: KpUiBenchmarkRun | undefined): string {
  if (!run) {
    return '-'
  }
  if (run.infrastructure !== null) {
    return `skipped (${cell(run.infrastructure.slice(0, 60))})`
  }
  if (!run.score.passed) {
    return `fail: ${cell(run.score.reasons.slice(0, 2).join('; '))}`
  }
  const without = run.score.missingFunctions
  return without.length ? `pass (without ${cell(without.join(', '))})` : 'pass'
}

export function kpUiBenchmarkMarkdown(input: {
  readonly runs: readonly KpUiBenchmarkRun[]
  readonly tallies: readonly KpUiBenchmarkTally[]
  readonly prompts: readonly KpUiBenchmarkPrompt[]
  readonly gallery: string | null
}): string {
  const { runs, tallies, prompts, gallery } = input
  const agents = tallies.map((tally) => tally.agent)
  const lines = [
    '# kp-ui benchmark',
    '',
    '| Agent | CLI | Passed | 95% interval | Skipped | Median time |',
    '| --- | --- | --- | --- | --- | --- |',
    ...tallies.map(
      (tally) =>
        `| ${tally.agent} | ${cell(tally.version)} | ${tally.passed}/${tally.graded} | ${tally.interval[0]}-${tally.interval[1]}% | ${tally.infrastructure} | ${(tally.medianMs / 1000).toFixed(1)} s |`
    ),
    '',
    `| Prompt | Kind | ${agents.join(' | ')} |`,
    `| --- | --- | ${agents.map(() => '---').join(' | ')} |`,
    ...prompts.map(
      (prompt) =>
        `| ${prompt.id} | ${prompt.kind} | ${agents
          .map((agent) =>
            verdict(runs.find((run) => run.agent === agent && run.prompt.id === prompt.id))
          )
          .join(' | ')} |`
    ),
    '',
    gallery === null ? 'No gallery was shot.' : `Gallery: ${gallery}`,
    ''
  ]
  return lines.join('\n')
}
