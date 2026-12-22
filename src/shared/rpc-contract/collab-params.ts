import * as z from 'zod'
import { CONSENSUS_LIMITS, CONSENSUS_WEIGHTS } from '../collab/consensus-types'
import { WORK_SIGNAL_LIMITS, WORK_SIGNAL_STATES } from '../collab/work-signal'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** The agent's own words. Only their length is checked, never what they say. */
const words = (name: string, max: number) =>
  z
    .string({ error: `Missing ${name}` })
    .trim()
    .min(1, `Missing ${name}`)
    .max(max, `Keep ${name} to ${max} characters`)

const statements = (name: string) =>
  z
    .array(words(name, WORK_SIGNAL_LIMITS.line))
    .max(WORK_SIGNAL_LIMITS.lines, `Give ${name} at most ${WORK_SIGNAL_LIMITS.lines} times`)
    .default([])

const EntryRef = words('consensus id', 40)

export const CollabSignalSetParams = lazyZodSchema(() =>
  z.object({
    intent: words('--intent', WORK_SIGNAL_LIMITS.intent),
    touching: statements('--touching'),
    assumes: statements('--assumes'),
    state: z.enum(WORK_SIGNAL_STATES).default('editing')
  })
)

export const CollabNoParams = lazyZodSchema(() => z.object({}))

/** The Project, for a client that runs in no checkout of its own; an agent here works in its own. */
const project = words('project', 200).optional()

export const CollabProjectParams = lazyZodSchema(() => z.object({ project }))

export const CollabConsensusReadParams = lazyZodSchema(() =>
  z.object({ id: EntryRef.optional(), search: words('--search', 200).optional(), project })
)

export const CollabConsensusProposeParams = lazyZodSchema(() =>
  z.object({
    claim: words('--claim', CONSENSUS_LIMITS.claim),
    why: words('--why', CONSENSUS_LIMITS.why).optional(),
    rejected: z
      .array(words('--rejected', CONSENSUS_LIMITS.rejected))
      .max(
        CONSENSUS_LIMITS.rejectedCount,
        `Give --rejected at most ${CONSENSUS_LIMITS.rejectedCount} times`
      )
      .default([]),
    weight: z.enum(CONSENSUS_WEIGHTS).default('working'),
    supersedes: EntryRef.optional(),
    project
  })
)

export const CollabConsensusChallengeParams = lazyZodSchema(() =>
  z
    .object({
      id: EntryRef.optional(),
      signalId: words('--signal', 40).optional(),
      because: words('--because', CONSENSUS_LIMITS.because),
      propose: words('--propose', CONSENSUS_LIMITS.claim).optional()
    })
    .refine(
      (params) => (params.id === undefined) !== (params.signalId === undefined),
      'Name one consensus id, or one signal with --signal.'
    )
)
