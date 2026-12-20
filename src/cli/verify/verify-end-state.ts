// `knotport verify end-state`: grades a candidate tree with the KP-Bench immutable end-state
// verifier runner. The runner lives in the grading repository, so this command first proves that
// the runner matches the base ref and is not part of the candidate, then delegates to it.

import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { runProcess } from '@knotport/process-host'
import type { ProcessResult, ProcessSpec } from '@knotport/process-host/process-spec'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  EndStateVerdictReferenceSchema,
  type EndStateVerdictReference
} from '../../shared/orchestration/end-state-verdict-reference'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { selectPluginTestNode } from '../plugins/authoring/plugin-test-node'
import { RuntimeClientError } from '../runtime/connection/types'

export const VERIFY_RUNNER_REL = 'benchmarks/kp-bench/runner/verify.mjs'
/** Everything the runner loads from the grading checkout; it must equal the base ref. */
export const GRADER_PATHS = ['benchmarks/kp-bench/runner', 'benchmarks/kp-bench/schema'] as const
export const VERIFY_REFUSED_CODE = 'verifier_refused'
const RUNNER_TIMEOUT_GRACE_MS = 60_000
const RUNNER_MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000 + RUNNER_TIMEOUT_GRACE_MS

const FORWARDED_FLAGS = [
  'task-dir',
  'task-id',
  'verifier-dir',
  'candidate',
  'base',
  'db',
  'results',
  'expected-verifier-sha',
  'sandbox'
] as const
const PATH_FLAGS = new Set(['task-dir', 'verifier-dir', 'candidate', 'db', 'results'])

const CheckSchema = z.object({ id: z.string(), pass: z.boolean(), detail: z.string().optional() })
const RunnerOutputSchema = lazyZodSchema(() =>
  z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      result: z
        .object({
          status: z.string(),
          taskId: z.string(),
          baseCommit: z.string(),
          verifierDir: z.string(),
          verdict: z.object({ pass: z.boolean(), checks: z.array(CheckSchema) }).passthrough()
        })
        .passthrough(),
      mergeReady: EndStateVerdictReferenceSchema
    }),
    z.object({
      ok: z.literal(false),
      refused: z.object({ code: z.string(), message: z.string(), details: z.unknown() })
    })
  ])
)

type RunnerResult = Extract<z.infer<typeof RunnerOutputSchema>, { ok: true }>['result']
export type VerifyEndStateResult = RunnerResult & { mergeReady: EndStateVerdictReference }

export type VerifyEndStateDeps = {
  run: (spec: ProcessSpec) => Promise<ProcessResult>
  selectNode: () => Promise<{ program: string; env: Record<string, string> }>
}

const defaultDeps = (): VerifyEndStateDeps => ({
  run: runProcess,
  selectNode: selectPluginTestNode
})

function refuse(reason: string, message: string, details: Record<string, unknown> = {}): never {
  throw new RuntimeClientError(VERIFY_REFUSED_CODE, message, { reason, ...details })
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function git(deps: VerifyEndStateDeps, cwd: string, args: string[]): Promise<ProcessResult> {
  return deps.run({ program: 'git', args: ['-C', cwd, ...args], timeoutMs: 30_000 })
}

/** Resolve the grading repository: --repo-root, else the repository containing the cwd. */
export async function resolveGradingRepoRoot(
  ctx: Pick<HandlerContext, 'flags' | 'cwd'>,
  deps: VerifyEndStateDeps
): Promise<string> {
  const start = resolve(ctx.cwd, getOptionalStringFlag(ctx.flags, 'repo-root') ?? '.')
  const result = await git(deps, start, ['rev-parse', '--show-toplevel'])
  const toplevel = result.code === 0 ? result.stdout.trim() : ''
  if (!toplevel) {
    throw new RuntimeClientError('invalid_argument', `Not inside a git repository: ${start}`)
  }
  return realpathSync(toplevel)
}

/**
 * The runner grades, so it must be the base ref's runner: no tracked difference from --base and
 * no untracked files under the runner and schema directories, and not part of the candidate.
 */
export async function assertGraderIntegrity(
  repoRoot: string,
  base: string,
  candidatePath: string,
  deps: VerifyEndStateDeps
): Promise<void> {
  if (!existsSync(join(repoRoot, VERIFY_RUNNER_REL))) {
    refuse('runner_missing', `No KP-Bench verifier runner at ${join(repoRoot, VERIFY_RUNNER_REL)}`)
  }
  const candidate = existsSync(candidatePath) ? realpathSync(candidatePath) : candidatePath
  if (isInside(candidate, repoRoot)) {
    refuse(
      'grader_inside_candidate',
      'Refusing to score: the grading checkout is inside the candidate tree; run from the base checkout',
      { repoRoot, candidatePath: candidate }
    )
  }
  if (base.startsWith('-')) {
    throw new RuntimeClientError('invalid_argument', `Invalid --base ref: ${base}`)
  }
  const diff = await git(deps, repoRoot, ['diff', '--quiet', base, '--', ...GRADER_PATHS])
  const untracked = await git(deps, repoRoot, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    ...GRADER_PATHS
  ])
  if (diff.code !== 0 || untracked.code !== 0 || untracked.stdout.trim() !== '') {
    refuse(
      'grader_modified',
      `Refusing to score: ${GRADER_PATHS.join(' and ')} in ${repoRoot} differ from ${base}`,
      { repoRoot, base, gitDiffExit: diff.code, untracked: untracked.stdout.trim() }
    )
  }
}

export function buildRunnerArgs(
  flags: HandlerContext['flags'],
  cwd: string,
  repoRoot: string
): string[] {
  const args = [join(repoRoot, VERIFY_RUNNER_REL), '--repo-root', repoRoot, '--json']
  for (const name of FORWARDED_FLAGS) {
    const value = getOptionalStringFlag(flags, name)
    if (value !== undefined) {
      args.push(`--${name}`, PATH_FLAGS.has(name) ? resolve(cwd, value) : value)
    }
  }
  return args
}

function parseRunnerOutput(result: ProcessResult): z.infer<typeof RunnerOutputSchema> {
  let payload: unknown = null
  try {
    payload = JSON.parse(result.stdout)
  } catch {
    // Reported below with the runner's stderr.
  }
  const parsed = RunnerOutputSchema.safeParse(payload)
  if (!parsed.success) {
    const stderr = result.stderr.trim().slice(-2000)
    throw new RuntimeClientError(
      'verifier_runner_failed',
      `The verifier runner exited ${result.timedOut ? 'on timeout' : String(result.code)} without a result${stderr ? `: ${stderr}` : ''}`
    )
  }
  return parsed.data
}

export function formatVerifyEndStateResult(result: VerifyEndStateResult): string {
  const { verdict, mergeReady } = result
  return [
    `${verdict.pass ? 'PASS' : 'FAIL'} ${result.taskId} (${result.status})`,
    `Base ${result.baseCommit}, verifier ${result.verifierDir} @ ${mergeReady.verifierSha}`,
    ...verdict.checks.map(
      (check) =>
        `  ${check.pass ? 'pass' : 'FAIL'} ${check.id}${check.detail ? `: ${check.detail.split('\n')[0]}` : ''}`
    ),
    ...(mergeReady.verdictPath ? [`Verdict: ${mergeReady.verdictPath}`] : [])
  ].join('\n')
}

export async function verifyEndState(
  ctx: Pick<HandlerContext, 'flags' | 'cwd'>,
  deps: VerifyEndStateDeps = defaultDeps()
): Promise<VerifyEndStateResult> {
  const candidate = getOptionalStringFlag(ctx.flags, 'candidate')
  if (!candidate) {
    throw new RuntimeClientError('invalid_argument', '--candidate is required')
  }
  const hasTask = ctx.flags.has('task-dir') || ctx.flags.has('task-id')
  const hasVerifierDir = ctx.flags.has('verifier-dir')
  if (!hasTask && !hasVerifierDir) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass --task-dir, --task-id, or --verifier-dir'
    )
  }
  if (hasVerifierDir && hasTask) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass --verifier-dir without --task-dir or --task-id'
    )
  }
  const repoRoot = await resolveGradingRepoRoot(ctx, deps)
  const base = getOptionalStringFlag(ctx.flags, 'base') ?? 'HEAD'
  await assertGraderIntegrity(repoRoot, base, resolve(ctx.cwd, candidate), deps)
  const node = await deps.selectNode()
  const output = parseRunnerOutput(
    await deps.run({
      program: node.program,
      args: buildRunnerArgs(ctx.flags, ctx.cwd, repoRoot),
      cwd: repoRoot,
      env: { ...process.env, ...node.env },
      // The runner enforces the task timeout itself; this only bounds a wedged runner.
      timeoutMs: RUNNER_MAX_TIMEOUT_MS,
      maxOutputBytes: 8 * 1024 * 1024
    })
  )
  if (!output.ok) {
    refuse(output.refused.code, output.refused.message, { details: output.refused.details })
  }
  return { ...output.result, mergeReady: output.mergeReady }
}

export const VERIFY_HANDLERS: Record<string, CommandHandler> = {
  'verify end-state': async (ctx) => {
    const result = await verifyEndState(ctx)
    printResult(
      { id: 'local', ok: true, result, _meta: { runtimeId: 'local' } },
      ctx.json,
      (value) => formatVerifyEndStateResult(value)
    )
    if (!result.verdict.pass) {
      process.exitCode = 1
    }
  }
}
