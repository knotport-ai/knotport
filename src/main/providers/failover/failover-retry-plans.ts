// When a failed chat tries its own agent again, and what it tells the person meanwhile.
import { botProviderDisplayName } from '../../../shared/bots/provider-failover'
import { TRANSIENT_RETRY_DELAY_MS } from './bot-turn-failure-classification'
import { OFFLINE_RECHECK_DELAYS_MS, retryWhenHostOnline } from './host-offline-retry'
import { throttleBackoffMs } from './provider-limit-classification'

/** Starts a wait that runs `retry` once; the result cancels it. */
export type RetryWait = (retry: () => void) => () => void

export type RetryPlan = { delayMs: number; attempt: number; notice: string; wait: RetryWait }

function afterDelay(delayMs: number): RetryWait {
  return (retry) => {
    const timer = setTimeout(retry, delayMs)
    timer.unref?.()
    return () => clearTimeout(timer)
  }
}

export function throttleRetry(agent: string, attempt: number): RetryPlan {
  const delayMs = throttleBackoffMs(attempt)
  const name = botProviderDisplayName(agent)
  return {
    delayMs,
    attempt,
    wait: afterDelay(delayMs),
    notice: `${name} is rate limiting requests. Knotport tries again in ${Math.round(delayMs / 1000)} s, and moves this chat to another agent if it keeps happening.`
  }
}

export function transientRetry(agent: string, attempt: number): RetryPlan {
  const name = botProviderDisplayName(agent)
  return {
    delayMs: TRANSIENT_RETRY_DELAY_MS,
    attempt,
    wait: afterDelay(TRANSIENT_RETRY_DELAY_MS),
    notice: `${name} was unavailable. Knotport tries again in ${Math.round(TRANSIENT_RETRY_DELAY_MS / 1000)} s, and moves this chat to another agent if it keeps happening.`
  }
}

/** The host itself is offline: the chat stays on its agent until the network is back. */
export function offlineRetry(agent: string, attempt: number): RetryPlan {
  const name = botProviderDisplayName(agent)
  return {
    delayMs: OFFLINE_RECHECK_DELAYS_MS[0],
    attempt,
    wait: (retry) => retryWhenHostOnline(retry),
    notice: `The network is down, so ${name} couldn't respond. Knotport tries again on ${name} when the connection is back.`
  }
}
