// The reference a merge_ready payload cites for an immutable end-state verdict: where the
// verdict.json lives, which pinned verifier produced it, and whether the candidate passed.

import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const VERIFIER_SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export const EndStateVerdictReferenceSchema = lazyZodSchema(() =>
  z
    .object({
      /** Absolute path of the written verdict.json, or null when it was not persisted. */
      verdictPath: z.string().min(1).nullable(),
      verifierSha: z.string().regex(VERIFIER_SHA_PATTERN),
      pass: z.boolean(),
      taskId: z.string().min(1),
      /** The resolved base commit whose verifier graded the candidate. */
      baseRef: z.string().min(1)
    })
    .strict()
)

export type EndStateVerdictReference = z.infer<typeof EndStateVerdictReferenceSchema>

/** Returns the reference when the value is well formed, otherwise null. */
export function parseEndStateVerdictReference(value: unknown): EndStateVerdictReference | null {
  const parsed = EndStateVerdictReferenceSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Only a persisted, passing verdict can back a merge_ready claim. */
export function supportsMergeReady(reference: EndStateVerdictReference): boolean {
  return reference.pass && reference.verdictPath !== null
}

/** Alias used by settlement and completion consumers checking merge_ready claims. */
export const verdictBacksMergeReady = supportsMergeReady
