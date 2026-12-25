// A checkout on this computer: its commit, how far it is from its upstream, and whether it holds
// uncommitted work. It reads what is already here and never fetches.
import { basename } from 'node:path'
import * as z from 'zod'
import { GoalProbeTargetSchemas } from '../../../../shared/bots/bot-goal-probes'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { readWatermark } from './probe-json'
import type { GoalFactFields, GoalProbeAdapter, GoalProbeFact } from './probe-adapter'

export type GitReader = (path: string, args: string[], signal: AbortSignal) => Promise<string>

const State = lazyZodSchema(() =>
  z.object({
    head: z.string(),
    branch: z.string(),
    ahead: z.number(),
    behind: z.number(),
    dirty: z.boolean()
  })
)
type State = z.infer<typeof State>

export function parseGitStatus(output: string): State {
  const field = (name: string): string =>
    new RegExp(`^# ${name} (.+)$`, 'm').exec(output)?.[1]?.trim() ?? ''
  const [, ahead = '0', behind = '0'] = /^\+(\d+) -(\d+)$/.exec(field('branch\\.ab')) ?? []
  const head = field('branch\\.oid')
  if (!head) {
    throw new Error('not a Git checkout')
  }
  return {
    head,
    branch: field('branch\\.head'),
    ahead: Number(ahead),
    behind: Number(behind),
    dirty: /^[12u?] /m.test(output)
  }
}

export function localGitProbe(git: GitReader): GoalProbeAdapter {
  const stateOf = async (target: Record<string, unknown>, signal: AbortSignal) => {
    const { path } = GoalProbeTargetSchemas.local_git.parse(target)
    const state = parseGitStatus(await git(path, ['status', '--porcelain=v2', '--branch'], signal))
    return { path, state }
  }
  return {
    minIntervalMs: 5 * 60 * 1000,
    head: async (target, { signal }) => JSON.stringify((await stateOf(target, signal)).state),
    poll: async (target, watermark, { signal, now }) => {
      const before = readWatermark(State, watermark)
      const { path, state } = await stateOf(target, signal)
      const name = basename(path)
      const fields: GoalFactFields = {
        place: name,
        branch: state.branch,
        ahead: state.ahead,
        behind: state.behind,
        dirty: state.dirty
      }
      const fact = (event: string, summary: string): GoalProbeFact => ({
        source: 'git',
        key: `${event}:${path}:${state.branch}@${state.head}+${state.ahead}-${state.behind}`,
        event,
        summary,
        occurredAt: now,
        anchor: `git:${path}:${state.branch}`,
        fields
      })
      const facts: GoalProbeFact[] = []
      if (state.head !== before.head) {
        const short = state.head.slice(0, 7)
        facts.push(
          state.branch === before.branch
            ? fact('commits_added', `${name} (${state.branch}) moved to ${short}`)
            : fact('branch_changed', `${name} switched to ${state.branch} at ${short}`)
        )
      }
      if (state.behind > before.behind) {
        facts.push(
          fact('upstream_moved', `${name} (${state.branch}) is ${state.behind} behind its upstream`)
        )
      }
      return { facts, watermark: JSON.stringify(state) }
    }
  }
}
