import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  FRICTION_LIST_MAX_LIMIT,
  FRICTION_NOTE_MAX_LENGTH,
  FRICTION_WHERE_MAX_LENGTH,
  FrictionKindSchema
} from '../harness/friction-report'
import { OptionalString, requiredString } from './rpc-param-primitives'

export const FrictionReportParams = lazyZodSchema(() =>
  z.object({
    kind: FrictionKindSchema,
    where: requiredString('Missing --where').pipe(
      z.string().trim().min(1, 'Missing --where').max(FRICTION_WHERE_MAX_LENGTH)
    ),
    note: requiredString('Missing --note').pipe(
      z.string().trim().min(1, 'Missing --note').max(FRICTION_NOTE_MAX_LENGTH)
    ),
    // Optional metadata must never block or fail a friction report.
    taskId: OptionalString,
    dispatchId: OptionalString,
    agent: OptionalString,
    harnessProfile: OptionalString
  })
)

export const FrictionListParams = lazyZodSchema(() =>
  z
    .object({
      since: OptionalString,
      kind: FrictionKindSchema.optional(),
      limit: z.number().int().min(1).max(FRICTION_LIST_MAX_LIMIT).optional(),
      cursor: OptionalString
    })
    .default({})
)
