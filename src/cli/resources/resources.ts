import { setTimeout as sleep } from 'node:timers/promises'
import type { ResourcesSnapshot } from '../../shared/orchestration/resources-snapshot'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalPositiveIntegerFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { formatResourcesSnapshot } from './resources-format'

export const RESOURCES_METHOD = 'orchestration.resourcesSnapshot'
export const RESOURCES_WATCH_INTERVAL_MS = { default: 2000, min: 500, max: 60_000 } as const

type WatchOptions = { intervalMs: number; count: number | undefined }

/** --interval and --count shape only a --watch run, and the interval stays within bounds. */
export function resourcesWatchOptions(flags: HandlerContext['flags']): WatchOptions | null {
  const intervalMs = getOptionalPositiveIntegerFlag(flags, 'interval')
  const count = getOptionalPositiveIntegerFlag(flags, 'count')
  if (flags.get('watch') !== true) {
    if (intervalMs !== undefined || count !== undefined) {
      throw new RuntimeClientError('invalid_argument', '--interval and --count need --watch.')
    }
    return null
  }
  const { min, max } = RESOURCES_WATCH_INTERVAL_MS
  if (intervalMs !== undefined && (intervalMs < min || intervalMs > max)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--interval must be between ${min} and ${max} milliseconds.`
    )
  }
  return { intervalMs: intervalMs ?? RESOURCES_WATCH_INTERVAL_MS.default, count }
}

export type ResourcesWatchIo = {
  write: (text: string) => void
  /** Redraw in place on a terminal; a pipe gets one frame after another. */
  tty: boolean
  signal: AbortSignal
}

/** Samples until --count is reached or the signal aborts; an abort is a clean stop, not an error. */
export async function watchResources(
  client: HandlerContext['client'],
  json: boolean,
  { intervalMs, count }: WatchOptions,
  { write, tty, signal }: ResourcesWatchIo
): Promise<void> {
  for (let sample = 1; !signal.aborted; sample++) {
    let response: RuntimeRpcSuccess<ResourcesSnapshot>
    try {
      response = await client.call<ResourcesSnapshot>(RESOURCES_METHOD, undefined, { signal })
    } catch (error) {
      if (signal.aborted) {
        return
      }
      throw error
    }
    if (json) {
      write(`${JSON.stringify(response)}\n`)
    } else {
      write(
        `${tty ? '\u001b[H\u001b[2J' : sample > 1 ? '\n' : ''}${formatResourcesSnapshot(response.result)}\n`
      )
    }
    if (count !== undefined && sample >= count) {
      return
    }
    try {
      await sleep(intervalMs, undefined, { signal })
    } catch {
      return
    }
  }
}

export const RESOURCES_HANDLERS: Record<string, CommandHandler> = {
  resources: async ({ client, json, flags }) => {
    const watch = resourcesWatchOptions(flags)
    if (!watch) {
      printResult(
        await client.call<ResourcesSnapshot>(RESOURCES_METHOD),
        json,
        formatResourcesSnapshot
      )
      return
    }
    const controller = new AbortController()
    const stop = () => controller.abort()
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    try {
      await watchResources(client, json, watch, {
        write: (text) => process.stdout.write(text),
        tty: !json && process.stdout.isTTY === true,
        signal: controller.signal
      })
    } finally {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
  }
}
