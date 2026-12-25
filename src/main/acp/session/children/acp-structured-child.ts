import {
  agentSessionFailureFact,
  providerDiagnostic,
  type SubmissionRejectionFact
} from '../../../../shared/agent-session/failures/agent-session-failure'
import type { AcpStartupAuthChild } from '../../acp-dialects/acp-dialect'
import type { StructuredAgentSessionProviderOpenResult } from '../../../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { StructuredAgentSessionSetOptionInput } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AcpAgentError } from '../../transport/acp-errors'
import { acpAuthenticationRequired, acpSignInRequiredFailure } from '../../turns/acp-prompt-failure'
import type { AcpStructuredSession } from '../acp-structured-session-contract'

export type AcpStructuredChild = Pick<
  AcpStructuredSession,
  | 'events'
  | 'sessionId'
  | 'fence'
  | 'acquisitionGeneration'
  | 'spec'
  | 'cwd'
  | 'permissionModes'
  | 'permission'
  | 'launchArgsGrantFullAccess'
  | 'confinedPolicy'
  | 'endedBeforeAcquire'
  | 'connection'
  | 'closeRequested'
  | 'failureClose'
  | 'journalClosed'
  | 'historyCatchUp'
  | 'resumeCursor'
  | 'persistedResumeCursor'
  | 'resumeCursorWriteRevision'
  | 'resumeCursorWrite'
  | 'syncResumeCursor'
  | 'ended'
  | 'exitObservedAt'
> & {
  lane: AcpStructuredSession['lane'] | null
  turns: AcpStructuredSession['turns'] | null
  options: AcpStructuredSession['options']
  prompts: AcpStructuredSession['prompts']
  childStops?: AcpStructuredSession['childStops']
  unbindReadingControl?: () => void
  ensureSharedToolsPublished?: () => Promise<void>
  open: (signal: AbortSignal) => Promise<StructuredAgentSessionProviderOpenResult>
  resumed?: boolean
  loginInvalidated?: boolean
  closing?: Promise<boolean>
  releaseSpawnWindow?: () => void
  /** What the dialect reads when the agent refuses to start for sign-in. */
  startupAuth?: AcpStartupAuthChild
  dispose: () => void
}

export function isAcpReadySession(
  session: AcpStructuredChild | null | undefined
): session is AcpStructuredSession & AcpStructuredChild {
  return session != null && session.lane !== null && session.turns !== null
}

export function canSetAcpOptionWhileIdle(
  session: AcpStructuredChild | undefined,
  input: StructuredAgentSessionSetOptionInput
): boolean {
  return !!(
    session &&
    isAcpReadySession(session) &&
    session.fence === input.fence &&
    session.journalClosed === null &&
    !session.closeRequested &&
    !session.turns.running &&
    input.key === 'model' &&
    session.options.write('model', input.value)?.method === 'config'
  )
}

// The acquisition and the open both read a refused start; its evidence is read once.
const startupFailures = new WeakMap<AcpAgentError, Promise<SubmissionRejectionFact>>()

/** A start the agent refused for sign-in: signed out, or, when the dialect reads the refusal as a
 *  passing outage, unavailable for now. Undefined for any other failure. */
export function acpStartupFailure(
  session: AcpStructuredChild,
  error: unknown
): Promise<SubmissionRejectionFact | undefined> {
  const { dialect } = session.spec
  if (!(error instanceof AcpAgentError) || !acpAuthenticationRequired(dialect, error)) {
    return Promise.resolve(undefined)
  }
  let failure = startupFailures.get(error)
  if (!failure) {
    const transient = dialect.startupAuthIsTransient
      ? dialect.startupAuthIsTransient(error, session.startupAuth ?? { env: {} }).catch(() => false)
      : Promise.resolve(false)
    failure = transient.then((outage) => {
      if (!outage) {
        // The agent's sign-in answer, excluding preceding diagnostic output.
        return acpSignInRequiredFailure(dialect, error)
      }
      const detail = providerDiagnostic(dialect.startupAuthTransientDetail ?? '', 'person')
      return agentSessionFailureFact('providerUnavailable', detail ? { detail } : {})
    })
    startupFailures.set(error, failure)
  }
  return failure
}

export function assertAcpStartingSession(
  session: AcpStructuredChild,
  abandoned: () => boolean
): void {
  if (
    session.ended ||
    session.closeRequested ||
    session.journalClosed !== null ||
    session.connection.exited ||
    session.connection.closed ||
    abandoned()
  ) {
    throw new Error(
      session.connection.stderrTail() || `${session.spec.command} closed while starting`
    )
  }
}
