const PR_FILES_PAGE_LIMIT = 3000
// Deadline for retries and their waits across pages of one listing.
const RETRY_WINDOW_MS = 60_000
// GitHub asks for at least a minute before retrying a secondary limit that gives no hint.
const UNHINTED_RATE_LIMIT_WAIT_MS = 60_000
// Room each retry needs for its own request and error-body read inside the shared window.
const ATTEMPT_RESERVE_MS = 10_000
const DIAGNOSTIC_READ_MS = 5_000
const MAX_ERROR_BODY_BYTES = 16 * 1024
// A stream whose cancel() never settles must not hold the run.
const CANCEL_GRACE_MS = 1_000
// Recognized primary and secondary rate-limit messages in API responses.
const GITHUB_RATE_LIMIT_MESSAGE =
  /^(?:API rate limit exceeded|You have exceeded a secondary rate limit)/i
const RETRYABLE_SERVER_STATUSES = new Set([500, 502, 503, 504])
const MAX_ATTEMPTS = 3
const MAX_LOGGED_TEXT = 200

function nextLink(linkHeader) {
  if (linkHeader == null || linkHeader.length === 0) {
    return undefined
  }

  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/)
    if (match != null) {
      return match[1]
    }
  }

  return undefined
}

// A 403 without a recognizable API message stays unclassified.
export class GitHubApiError extends Error {
  constructor(message, { status, rateLimited = false, unclassified = false }) {
    super(message)
    this.name = 'GitHubApiError'
    this.status = status
    this.rateLimited = rateLimited
    this.writeUncertain = false
    this.unclassified = unclassified
  }
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

// Monotonic clock for the window; wall clock only to compare against GitHub's epoch reset hint.
export function createRetryBudget({
  windowMs = RETRY_WINDOW_MS,
  attemptReserveMs = ATTEMPT_RESERVE_MS,
  diagnosticReadMs = DIAGNOSTIC_READ_MS,
  nowImpl = () => performance.now(),
  wallNowImpl = Date.now,
  sleepImpl = defaultSleep
} = {}) {
  const deadline = nowImpl() + windowMs
  const remaining = () => Math.max(0, deadline - nowImpl())
  return {
    now: nowImpl,
    wallNow: wallNowImpl,
    sleep: sleepImpl,
    remaining,
    diagnosticReadMs,
    // A retry must leave room for its own request and error-body read, not just the wait.
    fits: (waitMs) => waitMs + attemptReserveMs <= remaining(),
    // Rechecked after waking: a late wake must not start a retry it cannot finish.
    canStart: () => attemptReserveMs <= remaining()
  }
}

// Keep response diagnostics bounded and on one line.
function boundedLogText(text, max = MAX_LOGGED_TEXT) {
  const flat = String(text)
    .replace(/\p{Cc}+/gu, ' ')
    .replaceAll('::', ': :')
    .replaceAll('`', "'")
    .trim()
  return flat.length > max ? `${flat.slice(0, max)}...` : flat
}

function parseSeconds(value) {
  const trimmed = value?.trim()
  return trimmed != null && /^\d{1,10}$/.test(trimmed) ? Number(trimmed) : undefined
}

function settleWithin(promise, milliseconds, timeoutValue) {
  let timer
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(timeoutValue), milliseconds)
    })
  ]).finally(() => clearTimeout(timer))
}

const READ_TIMED_OUT = Symbol('read timed out')

// Own the reader so a slow or huge error body is capped, cancelled and released instead of buffered.
// Bytes are copied into one bounded buffer; upstream chunks are never retained.
// state: 'complete' | 'truncated' | 'timed-out' | 'failed'.
export async function readErrorBody(
  response,
  timeoutMs,
  { maxBytes = MAX_ERROR_BODY_BYTES, now = () => performance.now() } = {}
) {
  const reader = response.body?.getReader()
  if (reader == null) {
    return { text: '', state: 'complete' }
  }
  const deadline = now() + timeoutMs
  const storage = new Uint8Array(maxBytes)
  let bytes = 0
  let state = 'complete'
  try {
    for (;;) {
      // Checked every chunk too: a stream that always has data ready would otherwise starve the timer.
      if (now() >= deadline) {
        state = 'timed-out'
        break
      }
      const read = reader.read()
      read.catch(() => {})
      const result = await settleWithin(read, Math.max(0, deadline - now()), READ_TIMED_OUT)
      // A read that settles after the deadline counts as late, whether it carries bytes or EOF.
      if (result === READ_TIMED_OUT || now() >= deadline) {
        state = 'timed-out'
        break
      }
      if (result.done) {
        break
      }
      const chunk = result.value
      if (chunk.byteLength === 0) {
        continue
      }
      const room = maxBytes - bytes
      storage.set(chunk.subarray(0, Math.min(room, chunk.byteLength)), bytes)
      if (chunk.byteLength > room) {
        bytes = maxBytes
        state = 'truncated'
        break
      }
      bytes += chunk.byteLength
    }
  } catch {
    state = 'failed'
  }
  if (state !== 'complete') {
    await settleWithin(
      reader.cancel().catch(() => {}),
      CANCEL_GRACE_MS,
      undefined
    )
  }
  try {
    reader.releaseLock()
  } catch {}
  return { text: new TextDecoder().decode(storage.subarray(0, bytes)), state }
}

const BODY_STATE_NOTES = {
  truncated: `<error body truncated at ${MAX_ERROR_BODY_BYTES} bytes>`,
  'timed-out': '<error body read timed out>',
  failed: '<error body unreadable>'
}

// Only a complete JSON body yields a message; partial or non-JSON text never counts as evidence.
function parseGitHubMessage({ text, state }) {
  if (state !== 'complete') {
    return undefined
  }
  try {
    const message = JSON.parse(text)?.message
    return typeof message === 'string' ? message : undefined
  } catch {
    return undefined
  }
}

async function describeFailure(response, { wallNow, readTimeoutMs, now }) {
  const header = (name) => response.headers.get(name)
  const arrivedWallMs = wallNow()
  const body = await readErrorBody(response, readTimeoutMs, { now })
  const wallNowMs = wallNow()
  const githubMessage = parseGitHubMessage(body)
  const retryAfterSeconds = parseSeconds(header('retry-after'))
  const resetSeconds = parseSeconds(header('x-ratelimit-reset'))
  const exhausted = header('x-ratelimit-remaining')?.trim() === '0'
  const rateLimited =
    response.status === 429 ||
    (response.status === 403 &&
      (exhausted ||
        retryAfterSeconds != null ||
        GITHUB_RATE_LIMIT_MESSAGE.test(githubMessage ?? '')))

  // Honor whichever valid hint asks for the longer wait; fall back to GitHub's one-minute guidance.
  const hintedWaits = []
  if (retryAfterSeconds != null) {
    hintedWaits.push(retryAfterSeconds * 1000)
  }
  // A reset already past on arrival is stale; one that passes during the body read means retry now.
  if (exhausted && resetSeconds != null && resetSeconds * 1000 > arrivedWallMs) {
    hintedWaits.push(Math.max(0, resetSeconds * 1000 - wallNowMs))
  }
  const waitMs = hintedWaits.length > 0 ? Math.max(...hintedWaits) : UNHINTED_RATE_LIMIT_WAIT_MS

  const detail = [
    boundedLogText(`${response.status} ${response.statusText}`),
    body.state === 'complete' ? undefined : `body=${BODY_STATE_NOTES[body.state]}`,
    githubMessage != null
      ? `message="${boundedLogText(githubMessage)}"`
      : body.text
        ? `body="${boundedLogText(body.text)}" (not a GitHub JSON message)`
        : undefined,
    `ratelimit-resource=${boundedLogText(header('x-ratelimit-resource') ?? 'n/a', 40)}`,
    `remaining=${boundedLogText(header('x-ratelimit-remaining') ?? 'n/a', 20)}/${boundedLogText(header('x-ratelimit-limit') ?? 'n/a', 20)}`,
    `reset=${resetSeconds == null ? 'n/a' : new Date(resetSeconds * 1000).toISOString()}`,
    retryAfterSeconds == null ? undefined : `retry-after=${retryAfterSeconds}s`,
    `request-id=${boundedLogText(header('x-github-request-id') ?? 'n/a', 80)}`
  ]
    .filter(Boolean)
    .join(' ')
  return {
    rateLimited,
    unclassified: response.status === 403 && !rateLimited && githubMessage == null,
    waitMs,
    detail
  }
}

function isOurTimeout(error, signal) {
  return signal.aborted && (error?.name === 'TimeoutError' || error?.name === 'AbortError')
}

async function requestFilePage(page, requestPage, budget) {
  const action = 'Failed to list changed files'
  let previous
  for (let attempt = 1; ; attempt += 1) {
    const isRetry = attempt > 1
    let signal
    if (isRetry) {
      if (!budget.canStart()) {
        previous.message += ' (retry not started: the shared retry window ran out while waiting)'
        throw previous
      }
      signal = AbortSignal.timeout(Math.floor(budget.remaining()))
    }
    let response
    try {
      response = await requestPage(page, { signal })
    } catch (error) {
      if (!isRetry) {
        throw error
      }
      const reason = isOurTimeout(error, signal)
        ? 'retry did not finish inside the shared retry window'
        : `retry request failed (${boundedLogText(error?.message ?? error)})`
      throw new GitHubApiError(`${action}: ${reason}`, { status: undefined })
    }
    if (response.ok) {
      return response
    }
    const failure = await describeFailure(response, {
      now: budget.now,
      wallNow: budget.wallNow,
      readTimeoutMs: isRetry
        ? Math.min(budget.diagnosticReadMs, budget.remaining())
        : budget.diagnosticReadMs
    })
    const serverError = RETRYABLE_SERVER_STATUSES.has(response.status)
    previous = new GitHubApiError(`${action}: ${failure.detail}`, {
      status: response.status,
      rateLimited: failure.rateLimited,
      unclassified: failure.unclassified
    })
    let waitMs
    if (failure.rateLimited) {
      waitMs = failure.waitMs
    } else if (serverError) {
      waitMs = 1000 * 2 ** (attempt - 1)
    }
    if (waitMs == null || attempt >= MAX_ATTEMPTS || !budget.fits(waitMs)) {
      throw previous
    }
    console.error(`${action}: ${failure.detail}; retrying in ${Math.ceil(waitMs / 1000)}s.`)
    await budget.sleep(waitMs)
  }
}

/** Read changed-file pages through a caller-supplied response function. */
export async function readChangedFilePages(requestPage, { budget = createRetryBudget() } = {}) {
  const files = []
  let page
  do {
    const response = await requestFilePage(page, requestPage, budget)
    const items = await response.json()
    if (!Array.isArray(items)) {
      throw new Error('Unexpected changed-files payload')
    }
    files.push(...items)
    if (files.length >= PR_FILES_PAGE_LIMIT) {
      return files.slice(0, PR_FILES_PAGE_LIMIT)
    }
    page = nextLink(response.headers.get('link'))
  } while (page !== undefined)
  return files
}
