// Why a source or subscription stopped, in the terms the inbox acts on. Free of the MCP SDK.

export type McpEventFailure =
  /** Worth trying again later; `retryAfterMs` is the server's own wait. */
  | { kind: 'transient'; message: string; retryAfterMs?: number }
  /** The connection ended; a new one resumes from the saved cursor. */
  | { kind: 'closed'; message: string }
  /** A refused credential could not be fetched again just now, which is tried only so many times. */
  | { kind: 'refresh_failed'; message: string }
  /** The server does not know this cursor: start again from now, once. */
  | { kind: 'cursor_invalid'; message: string }
  /** The server offers no events. */
  | { kind: 'unsupported'; message: string }
  /** Trying again cannot help until something about the subscription or its credential changes. */
  | { kind: 'paused' | 'forbidden' | 'not_found' | 'needs_sign_in'; message: string }

export type McpEventPassingFailure = Extract<
  McpEventFailure,
  { kind: 'transient' | 'closed' | 'refresh_failed' }
>

export type McpEventLastingFailure = Exclude<McpEventFailure, McpEventPassingFailure>

export class McpEventError extends Error {
  constructor(readonly failure: McpEventFailure) {
    super(failure.message)
    this.name = 'McpEventError'
  }
}

export const LET_GO: McpEventFailure = { kind: 'closed', message: 'The connection was closed.' }

export const OFFERS_NO_EVENTS: McpEventFailure = {
  kind: 'unsupported',
  message: 'This server offers no events.'
}

/** What an address answers that has no MCP server, or no longer: it offers no events, and is not one
 *  that is down for a while. */
export function isNoMcpServerStatus(status: number | undefined): boolean {
  return status === 404 || status === 405 || status === 501
}

/** Whether waiting may be enough. */
export function mcpEventFailurePasses(failure: McpEventFailure): failure is McpEventPassingFailure {
  return (
    failure.kind === 'transient' || failure.kind === 'closed' || failure.kind === 'refresh_failed'
  )
}

/** Anything unexpected is worth another try: it says nothing about the subscription itself. */
export function mcpEventFailureOf(error: unknown): McpEventFailure {
  return error instanceof McpEventError
    ? error.failure
    : { kind: 'transient', message: error instanceof Error ? error.message : String(error) }
}

/** What a log may say about an error. Its message can quote an event, a server or a credential. */
export function mcpEventErrorCategory(error: unknown): string {
  if (error instanceof McpEventError) {
    return error.failure.kind
  }
  if (!(error instanceof Error)) {
    return 'unknown'
  }
  const code = 'code' in error ? error.code : undefined
  const named = [code, error.name].find(
    (name) => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name)
  )
  return typeof named === 'string' ? named : 'Error'
}
