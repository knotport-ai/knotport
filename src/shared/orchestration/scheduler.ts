import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { z } from 'zod'

const id = lazyZodSchema(() => z.string().min(1).max(2048))
const count = lazyZodSchema(() => z.number().int().nonnegative())
const priority = lazyZodSchema(() => count.max(100))
const lane = lazyZodSchema(() => z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]))
const fraction = lazyZodSchema(() => z.number().min(0).max(1))
export const GovernorState = lazyZodSchema(() =>
  z.object({
    effectiveLimit: count.positive(),
    configuredMax: count.positive(),
    policyMode: z.enum(['static', 'adaptive']),
    pressureState: z.enum(['off', 'unknown', 'steady', 'headroom', 'pressure', 'urgent']),
    holdRemainingMs: count,
    lastDecisionReason: z.enum([
      'waiting',
      'serious',
      'critical',
      'memoryCritical',
      'lowPower',
      'memory',
      'cpu',
      'battery',
      'headroom',
      'incomplete',
      'steady',
      'fixed',
      'maximum',
      'idle'
    ]),
    queueDepth: count
  })
)
export type GovernorState = z.infer<typeof GovernorState>

export const Pool = lazyZodSchema(() =>
  z.object({
    id,
    host: id,
    capacity: count,
    hostThreads: count.optional(),
    governor: GovernorState.optional(),
    memoryMiB: count,
    scratchMiB: count,
    accountCap: count,
    revision: count
  })
)
export type Pool = z.infer<typeof Pool>

/** The root is the host's shared repository or worktree identity. "." covers the root. */
export function normalizeScope(path: string): string | null {
  if (!path || /^(?:[a-z]:|[\\/])/i.test(path) || path.includes('\0')) {
    return null
  }
  const parts: string[] = []
  for (const part of path.split(/[\\/]+/)) {
    if (!part || part === '.') {
      continue
    }
    if (part === '..') {
      if (!parts.pop()) {
        return null
      }
    } else {
      parts.push(part)
    }
  }
  return parts.join('/') || '.'
}
export const Touch = lazyZodSchema(() =>
  z
    .object({
      root: id,
      path: id.transform(normalizeScope).pipe(id),
      kind: z.enum(['file', 'dir'])
    })
    .refine((t) => t.kind === 'dir' || t.path !== '.')
)
export type Touch = z.infer<typeof Touch>
export const Guard = lazyZodSchema(() => z.object({ after: z.array(id), touches: z.array(Touch) }))
export type Guard = z.infer<typeof Guard>
export const Coord = lazyZodSchema(() =>
  z.object({
    priority,
    estimateMs: count.positive(),
    checkpointable: z.boolean()
  })
)
export type Coord = z.infer<typeof Coord>

export const Preference = lazyZodSchema(() =>
  z.object({
    priority,
    preferredLane: lane,
    pin: z.object({ x: fraction, y: fraction }).nullable()
  })
)
export type Preference = z.infer<typeof Preference>
export const Propose = lazyZodSchema(() =>
  z.object({
    verb: z.literal('propose'),
    key: id,
    revision: count,
    preference: Preference.nullable()
  })
)
export type Propose = z.infer<typeof Propose>
export const Mutation = lazyZodSchema(() =>
  z.discriminatedUnion('verb', [
    Propose,
    z.object({ verb: z.literal('heartbeat'), key: id, remainingMs: count }),
    z.object({
      verb: z.literal('settle'),
      key: id,
      outcome: z.enum(['succeeded', 'failed', 'blocked', 'yield'])
    })
  ])
)
export type Mutation = z.infer<typeof Mutation>

const measurement = lazyZodSchema(() => z.number().nonnegative().nullable())
export const ScanLink = lazyZodSchema(() =>
  z.object({
    key: id,
    kind: z.enum(['after', 'conflict']),
    reason: z.string().min(1).max(160).optional()
  })
)
export type ScanLink = z.infer<typeof ScanLink>
export const ScheduleScan = lazyZodSchema(() =>
  z.object({
    preference: Preference,
    after: z.array(id).max(8),
    /** Relations the scan found, with its reason for each. Absent from scans before version 2. */
    links: z.array(ScanLink).max(16).optional(),
    modules: z.array(z.string().min(1).max(120)).max(8),
    minutes: count.min(1).max(1440),
    tier: z.enum(['L1', 'L2', 'L3']),
    rationale: z.string().min(1).max(240)
  })
)
export type ScheduleScan = z.infer<typeof ScheduleScan>
const scanStatus = lazyZodSchema(() => z.enum(['scanning', 'deferred', 'paused']))
export type ScanStatus = z.infer<typeof scanStatus>

export const BoardSeed = lazyZodSchema(() =>
  z.object({
    key: id,
    status: z.enum(['queued', 'running', 'blocked']),
    dispatchIds: z.array(id),
    botUid: id.optional(),
    workspace: id.optional(),
    context: z
      .object({
        title: z.string().max(512),
        description: z.string().max(2000).optional(),
        state: z.string().max(160),
        labels: z.array(z.string().max(120)).max(32),
        ref: z.string().max(512),
        url: z.string().max(2048),
        links: z.array(z.string().max(512)).max(16),
        repository: z.string().max(512).optional()
      })
      .optional(),
    updatedAt: count
  })
)
export type BoardSeed = z.infer<typeof BoardSeed>
export const ScheduleSubscribe = lazyZodSchema(() =>
  z.object({
    cards: z.array(BoardSeed).max(5000),
    since: count.optional()
  })
)
export const SchedulePropose = Propose.extend({ stream: id })
export type ProposalResult = { revision: number; rejected?: 'stale' | 'superseded' | 'unknown' }
export type ScheduleTask = Guard &
  Coord & {
    key: string
    status: 'queued' | 'running' | 'blocked' | 'failed' | 'succeeded'
    /** The agent running or last assigned to the task's worker. */
    account?: string
    /** The worktree its worker uses, when one is known. */
    workspace?: string
    queuedAt: number
    startedAt?: number
    preference?: Preference
    scan?: ScheduleScan
    work?: {
      runId: string
      objective: string
      taskId: string
      dispatchId: string | null
      title: string
    }
  }
export type Placement = {
  key: string
  ready: boolean
  startMs: number | null
  finishMs: number | null
  effectivePriority: number
  conflicts: string[]
}
export type ScheduleRow = Placement &
  Pick<
    ScheduleTask,
    'status' | 'work' | 'after' | 'preference' | 'priority' | 'scan' | 'account' | 'workspace'
  >
export type Frame = {
  stream: string
  seq: number
  revision: number
  pool: Pool
  scanStatus?: ScanStatus
  active: number
  slots: { name: string; running: number }[]
  quotas: { name: string; usedPercent: number }[]
  rows: ScheduleRow[]
}
export type ScheduleEvent = Frame &
  ({ type: 'snapshot' } | { type: 'delta'; base: number; removed: string[] })
export function replay(previous: Frame | undefined, event: ScheduleEvent): Frame | undefined {
  if (previous && event.seq <= previous.seq) {
    return previous
  }
  if (event.type === 'snapshot') {
    return event
  }
  if (!previous || previous.stream !== event.stream || previous.seq !== event.base) {
    return undefined
  }
  const rows = new Map(previous.rows.map((row) => [row.key, row]))
  for (const key of event.removed) {
    rows.delete(key)
  }
  for (const row of event.rows) {
    rows.set(row.key, row)
  }
  return { ...event, rows: [...rows.values()] }
}

const rowSchema = lazyZodSchema(() =>
  z.object({
    key: id,
    ready: z.boolean(),
    startMs: measurement,
    finishMs: measurement,
    effectivePriority: priority,
    conflicts: z.array(id),
    after: z.array(id),
    priority,
    preference: Preference.optional(),
    scan: ScheduleScan.optional(),
    account: id.optional(),
    workspace: id.optional(),
    status: z.enum(['queued', 'running', 'blocked', 'failed', 'succeeded']),
    work: z
      .object({
        runId: id,
        objective: z.string(),
        taskId: id,
        dispatchId: id.nullable(),
        title: z.string()
      })
      .optional()
  })
)
const frameSchema = lazyZodSchema(() =>
  z.object({
    stream: id,
    seq: count,
    revision: count,
    pool: Pool,
    scanStatus: scanStatus.optional(),
    active: count,
    slots: z.array(z.object({ name: id, running: count })),
    quotas: z.array(z.object({ name: id, usedPercent: z.number() })),
    rows: z.array(rowSchema)
  })
)
export const ScheduleEvent = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    frameSchema.extend({ type: z.literal('snapshot') }),
    frameSchema.extend({ type: z.literal('delta'), base: count, removed: z.array(id) })
  ])
)
