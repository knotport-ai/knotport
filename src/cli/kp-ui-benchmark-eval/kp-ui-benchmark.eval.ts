// Opt-in benchmark: given the kp-ui guide, does each agent CLI answer 16 tool and 8 dashboard
// prompts with one block that checks clean and draws what was asked? Spends real agent usage; run with
// `pnpm eval:kp-ui` (see the config for knobs). KP_UI_BENCH_REPLAY=1 answers with the reference
// blocks instead, which asks no agent and checks the runner, the report and the gallery.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runProcess } from '@knotport/process-host'
import {
  readKpUiBenchmarkPrompts,
  scoreKpUiBenchmarkAnswer,
  type KpUiBenchmarkPrompt
} from '../../shared/kp-ui/benchmark/kp-ui-benchmark-score'
import {
  askKpUiBenchmarkAgent,
  isKpUiBenchmarkAgentInstalled,
  kpUiBenchmarkAgentVersion,
  readKpUiBenchmarkAgents,
  type KpUiBenchmarkReply
} from './kp-ui-benchmark-eval-agents'
import {
  kpUiBenchmarkMarkdown,
  kpUiBenchmarkPassRate,
  tallyKpUiBenchmark,
  type KpUiBenchmarkRun
} from './kp-ui-benchmark-eval-report'

const ROOT = resolve(import.meta.dirname, '../../..')
const BENCHMARK = join(ROOT, 'src/shared/kp-ui/benchmark')
/** Answers land here, one folder per agent, where the gallery's live set reads them. Git ignores it. */
const LIVE = join(BENCHMARK, 'live')

const env = process.env
const replay = env.KP_UI_BENCH_REPLAY === '1'
const only = new Set(
  env.KP_UI_BENCH_ONLY?.split(',')
    .map((id) => id.trim())
    .filter(Boolean)
)
const out = resolve(env.KP_UI_BENCH_OUT ?? join(LIVE, 'report'))
const timeoutMs = Number(env.KP_UI_BENCH_TIMEOUT_MS ?? 240_000)
const concurrency = Math.max(1, Number(env.KP_UI_BENCH_CONCURRENCY ?? 4))
const minPassRate = Number(env.KP_UI_BENCH_MIN_PASS_RATE ?? 0)
const shootGallery = env.KP_UI_BENCH_GALLERY !== '0'

const FRAMING = [
  'You are answering in a chat app that draws kp-ui blocks natively, as the guide below describes.',
  'Answer the request with exactly one fenced kp-ui block and at most two short sentences around it.',
  'Use only the tags and functions the guide names. Do not use tools, files or the network.'
].join('\n')

/** Who answers: an agent CLI, or the reference blocks in a replay. */
type Answerer = {
  readonly name: string
  readonly answer: (prompt: KpUiBenchmarkPrompt) => Promise<KpUiBenchmarkReply>
}

async function pool<T>(jobs: (() => Promise<T>)[], size: number): Promise<T[]> {
  const results: T[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, jobs.length) }, async () => {
      while (next < jobs.length) {
        const index = next++
        const job = jobs[index]
        if (job) {
          results[index] = await job()
        }
      }
    })
  )
  return results
}

async function replayAnswer(prompt: KpUiBenchmarkPrompt): Promise<KpUiBenchmarkReply> {
  const block = await readFile(join(BENCHMARK, 'fixtures', `${prompt.id}.kp-ui`), 'utf8')
  return { reply: `${prompt.title}.\n\n\`\`\`kp-ui\n${block}\`\`\`\n`, ms: 0, infrastructure: null }
}

async function shoot(): Promise<string | null> {
  if (!shootGallery) {
    return null
  }
  const folder = join(out, 'gallery')
  const result = await runProcess({
    program: process.execPath,
    args: [
      join(ROOT, 'config/scripts/kp-ui-benchmark/kp-ui-gallery-shot.mjs'),
      'live',
      '--out',
      folder
    ],
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeoutMs: 15 * 60_000
  })
  return result.code === 0
    ? folder
    : `not shot: ${result.stderr.trim().split('\n').at(-1) ?? 'failed'}`
}

it('kp-ui benchmark', { timeout: 6 * 60 * 60_000 }, async () => {
  const manifest: unknown = JSON.parse(
    await readFile(join(BENCHMARK, 'kp-ui-benchmark-prompts.json'), 'utf8')
  )
  const prompts = readKpUiBenchmarkPrompts(manifest).filter(
    (prompt) => only.size === 0 || only.has(prompt.id)
  )
  expect(prompts.length, 'KP_UI_BENCH_ONLY names no prompt').toBeGreaterThan(0)
  const wanted = replay ? [] : readKpUiBenchmarkAgents(env.KP_UI_BENCH_AGENTS)
  const installed = wanted.filter(isKpUiBenchmarkAgentInstalled)
  const skipped = wanted.filter((agent) => !installed.includes(agent))
  const guide = `${FRAMING}\n\n${await readFile(join(ROOT, 'skill-guides/knotport-cli/references/kp-ui.md'), 'utf8')}`
  const answerers: Answerer[] = replay
    ? [{ name: 'replay', answer: replayAnswer }]
    : installed.map((agent) => ({
        name: agent,
        answer: (prompt) => askKpUiBenchmarkAgent(agent, guide, prompt.prompt, timeoutMs)
      }))
  expect(answerers.length, 'none of the agent CLIs is on PATH').toBeGreaterThan(0)

  const versions = new Map<string, string>([['replay', 'reference blocks']])
  for (const agent of installed) {
    versions.set(agent, await kpUiBenchmarkAgentVersion(agent))
  }

  await mkdir(out, { recursive: true })
  const runs = await pool(
    answerers.flatMap(({ name: agent, answer: ask }) =>
      prompts.map((prompt) => async (): Promise<KpUiBenchmarkRun> => {
        const folder = join(LIVE, agent)
        await mkdir(folder, { recursive: true })
        await rm(join(folder, `${prompt.id}.kp-ui`), { force: true })
        const answer = await ask(prompt)
        const score = scoreKpUiBenchmarkAnswer(prompt, answer.reply)
        await mkdir(join(out, agent), { recursive: true })
        await writeFile(join(out, agent, `${prompt.id}.md`), answer.reply)
        if (score.block !== null) {
          await writeFile(join(folder, `${prompt.id}.kp-ui`), score.block)
        }
        return { agent, prompt, score, ms: answer.ms, infrastructure: answer.infrastructure }
      })
    ),
    concurrency
  )

  const gallery = await shoot()
  const tallies = tallyKpUiBenchmark(runs, versions)
  await writeFile(
    join(out, 'report.json'),
    `${JSON.stringify(
      {
        format: 'kp-ui-benchmark/report@1',
        replay,
        skipped,
        gallery,
        tallies,
        runs: runs.map((run) => ({ ...run, prompt: run.prompt.id }))
      },
      null,
      2
    )}\n`
  )
  const markdown = kpUiBenchmarkMarkdown({ runs, tallies, prompts, gallery })
  await writeFile(join(out, 'report.md'), markdown)
  console.log(`${markdown}\nReport: ${join(out, 'report.md')}`)

  const rate = kpUiBenchmarkPassRate(runs)
  if (replay) {
    // Every reference block must pass its own prompt, or the benchmark itself is wrong.
    expect(runs.filter((run) => !run.score.passed).map((run) => run.prompt.id)).toEqual([])
  }
  expect(rate).toBeGreaterThanOrEqual(minPassRate)
})
