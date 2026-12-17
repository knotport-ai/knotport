import type {
  Mutation,
  Placement,
  Pool,
  ProposalResult,
  ScheduleTask
} from '../../../../shared/orchestration/scheduler'
export type Request = {
  id: number
  now: number
  action:
    | { verb: 'load'; tasks: ScheduleTask[]; pool: Pool; history?: number[] }
    | { verb: 'tick' }
    | Mutation
}
export type Answer = { id: number } & (
  | ({ ok: true; rows: Placement[] } & ProposalResult)
  | { ok: false; error: string; witness?: string[] }
)

// A warm drag changes only timing, readiness and priority. Each peer list stays with the graph.
export type WireAnswer = Answer | { id: number; ok: true; timings: Float64Array; revision: number }
