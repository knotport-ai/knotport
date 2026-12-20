// Verification evidence carried by `worker_done` and `merge_ready` settlement paths.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { HarnessVerificationMode } from '../harness/harness-profile'
import {
  EndStateVerdictReferenceSchema,
  parseEndStateVerdictReference,
  verdictBacksMergeReady,
  type EndStateVerdictReference
} from './end-state-verdict-reference'

export const WORKER_VERIFICATION_METHODS = ['end-state', 'check', 'manual', 'none'] as const
export type WorkerVerificationMethod = (typeof WORKER_VERIFICATION_METHODS)[number]

export const WorkerVerificationEvidenceSchema = lazyZodSchema(() =>
  z.object({
    method: z.enum(WORKER_VERIFICATION_METHODS),
    evidence: z.string(),
    verdictPath: z.string().min(1).nullable().optional(),
    verdict: EndStateVerdictReferenceSchema.nullable().optional()
  })
)

export type WorkerVerificationEvidence = {
  method: WorkerVerificationMethod
  evidence: string
  verdictPath?: string | null
  verdict?: EndStateVerdictReference | null
}

export type ValidatedWorkerVerification = {
  method: WorkerVerificationMethod
  evidence: string
  verdictPath: string | null
  verified: boolean
  verificationMode: HarnessVerificationMode
  verdict?: EndStateVerdictReference
}

export type WorkerVerificationValidationResult =
  | { ok: true; record: ValidatedWorkerVerification }
  | { ok: false; code: 'unverified_merge_ready' | 'invalid_verification'; reason: string }

const CHECK_EXIT_CODE_PATTERN = /\b(?:exit(?:\s+code)?|code)\s*[:=]?\s*\d+\b/i

function checkEvidenceHasCommandAndExitCode(evidence: string): boolean {
  const trimmed = evidence.trim()
  if (!trimmed) {
    return false
  }
  const match = CHECK_EXIT_CODE_PATTERN.exec(trimmed)
  if (!match) {
    return false
  }
  const before = trimmed.slice(0, match.index).trim()
  const after = trimmed.slice(match.index + match[0].length).trim()
  return before.length > 0 || after.length > 0
}

/** Validates worker_done / merge_ready verification evidence against the host contract.
 *  - merge_ready claims must cite a persisted passing EndStateVerdictReference.
 *  - `check` must name commands and exit codes.
 *  - `none` is explicitly allowed and recorded as unverified. */
export function validateWorkerVerification(input: {
  verification?: unknown
  verdict?: unknown
  mergeReady?: boolean
  outcome: 'succeeded' | 'failed'
  verificationMode: HarnessVerificationMode
}): WorkerVerificationValidationResult {
  const rawVerdict =
    input.verdict ??
    (input.verification && typeof input.verification === 'object' && 'verdict' in input.verification
      ? Reflect.get(input.verification, 'verdict')
      : undefined)

  if (input.mergeReady) {
    const parsedVerdict = parseEndStateVerdictReference(rawVerdict)
    if (!parsedVerdict || !verdictBacksMergeReady(parsedVerdict)) {
      return {
        ok: false,
        code: 'unverified_merge_ready',
        reason:
          'merge_ready requires a persisted passing end-state verdict (verdictPath non-null and pass=true).'
      }
    }
    const evidenceObj =
      input.verification !== undefined
        ? WorkerVerificationEvidenceSchema.safeParse(input.verification)
        : null
    if (evidenceObj && !evidenceObj.success) {
      return {
        ok: false,
        code: 'invalid_verification',
        reason: 'verification must include method (end-state|check|manual|none) and evidence.'
      }
    }
    const verdictPath = evidenceObj?.data.verdictPath ?? parsedVerdict.verdictPath
    if (verdictPath !== parsedVerdict.verdictPath) {
      return {
        ok: false,
        code: 'unverified_merge_ready',
        reason: 'verification.verdictPath must match the cited end-state verdict path.'
      }
    }
    return {
      ok: true,
      record: {
        method: evidenceObj?.data.method ?? 'end-state',
        evidence:
          evidenceObj?.data.evidence.trim() || parsedVerdict.verdictPath || 'end-state pass',
        verdictPath: parsedVerdict.verdictPath,
        verified: true,
        verificationMode: input.verificationMode,
        verdict: parsedVerdict
      }
    }
  }

  if (input.verification === undefined || input.verification === null) {
    return {
      ok: true,
      record: {
        method: 'none',
        evidence: 'unverified',
        verdictPath: null,
        verified: false,
        verificationMode: input.verificationMode
      }
    }
  }

  const parsed = WorkerVerificationEvidenceSchema.safeParse(input.verification)
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid_verification',
      reason:
        'verification must be { method: "end-state" | "check" | "manual" | "none", evidence: string, verdictPath?: string | null }.'
    }
  }

  const { method, evidence, verdictPath = null } = parsed.data
  if (method === 'none') {
    return {
      ok: true,
      record: {
        method: 'none',
        evidence: evidence.trim() || 'unverified',
        verdictPath: null,
        verified: false,
        verificationMode: input.verificationMode
      }
    }
  }

  if (method === 'check') {
    if (!checkEvidenceHasCommandAndExitCode(evidence)) {
      return {
        ok: false,
        code: 'invalid_verification',
        reason:
          'check verification must name the commands run and their exit codes (for example: "pnpm test exit 0").'
      }
    }
    return {
      ok: true,
      record: {
        method: 'check',
        evidence: evidence.trim(),
        verdictPath,
        verified: input.outcome === 'succeeded',
        verificationMode: input.verificationMode
      }
    }
  }

  if (method === 'manual') {
    if (!evidence.trim()) {
      return {
        ok: false,
        code: 'invalid_verification',
        reason: 'manual verification requires a non-empty evidence summary.'
      }
    }
    return {
      ok: true,
      record: {
        method: 'manual',
        evidence: evidence.trim(),
        verdictPath,
        verified: input.outcome === 'succeeded',
        verificationMode: input.verificationMode
      }
    }
  }

  // method === 'end-state'
  if (rawVerdict !== undefined && rawVerdict !== null) {
    const parsedVerdict = parseEndStateVerdictReference(rawVerdict)
    if (!parsedVerdict) {
      return {
        ok: false,
        code: 'invalid_verification',
        reason: 'end-state verification cited a malformed verdict reference.'
      }
    }
    if (input.outcome === 'succeeded' && !verdictBacksMergeReady(parsedVerdict)) {
      return {
        ok: false,
        code: 'invalid_verification',
        reason:
          'end-state verification for a succeeded report requires a persisted passing verdict.'
      }
    }
    return {
      ok: true,
      record: {
        method: 'end-state',
        evidence: evidence.trim() || parsedVerdict.verdictPath || 'end-state verdict',
        verdictPath: parsedVerdict.verdictPath,
        verified: verdictBacksMergeReady(parsedVerdict),
        verificationMode: input.verificationMode,
        verdict: parsedVerdict
      }
    }
  }

  if (input.outcome === 'succeeded' && !verdictPath) {
    return {
      ok: false,
      code: 'invalid_verification',
      reason: 'end-state verification requires a persisted verdictPath.'
    }
  }
  return {
    ok: true,
    record: {
      method: 'end-state',
      evidence: evidence.trim() || verdictPath || 'end-state verdict',
      verdictPath,
      verified: Boolean(verdictPath) && input.outcome === 'succeeded',
      verificationMode: input.verificationMode
    }
  }
}
