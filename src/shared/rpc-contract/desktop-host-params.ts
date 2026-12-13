import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  DESKTOP_HOST_MAX_REQUEST_PARAMS_BYTES,
  DESKTOP_HOST_MAX_STAGED_ARGS_CHARS
} from '../desktop-host/desktop-host-staged-args'

export const LOCAL_RUNTIME_OWNER_NONCE = /^[0-9a-f]{64}$/

export const DesktopHostLocalOwnerProofParams = lazyZodSchema(() =>
  z.object({ nonce: z.string().regex(LOCAL_RUNTIME_OWNER_NONCE) })
)

export const DesktopHostLocalInvokeParams = lazyZodSchema(() =>
  z.object({
    channel: z.string().min(1).max(160),
    args: z.array(z.unknown()).max(16).default([]),
    accountId: z.string().min(1).max(128).optional()
  })
)

export const DesktopHostLocalWatchParams = lazyZodSchema(() =>
  z.object({ after: z.number().int().min(-1), accountId: z.string().min(1).max(128) })
)

/** One `window.api` channel the local desktop window invokes on its knotportd, with its arguments. */
export const DesktopHostInvokeParams = lazyZodSchema(() =>
  z.object({
    channel: z.string().min(1).max(160),
    args: z.array(z.unknown()).max(16).default([]),
    /** Arguments staged through desktopHost.stageArgs.*, used instead of `args`. */
    stagedArgsId: z.string().uuid().optional()
  })
)

export const DesktopHostUnsubscribeParams = lazyZodSchema(() =>
  z.object({ subscriptionId: z.string().min(1).max(160) })
)

export const DesktopHostStageArgsStartParams = lazyZodSchema(() =>
  z.object({ length: z.number().int().positive().max(DESKTOP_HOST_MAX_STAGED_ARGS_CHARS) })
)

export const DesktopHostStageArgsAppendParams = lazyZodSchema(() =>
  z.object({
    uploadId: z.string().uuid(),
    offset: z.number().int().nonnegative(),
    chunk: z.string().min(1).max(DESKTOP_HOST_MAX_REQUEST_PARAMS_BYTES)
  })
)

export const DesktopHostStageArgsIdParams = lazyZodSchema(() =>
  z.object({ uploadId: z.string().uuid() })
)
