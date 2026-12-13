import { errorMessage } from '../../../shared/errors/error-message'
import {
  KnotportdPreflightUnansweredError,
  preflightInstalledKnotportd
} from '../install/knotportd-remote-preflight'

type KnotportdCandidatePreflightFailure = {
  // A failed preflight is remembered as host incompatibility; an unanswered one is retried next connect.
  code: 'knotportd_candidate_preflight_failed' | 'knotportd_candidate_preflight_unanswered'
  failure: string
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightKnotportdCandidate(
  options: Omit<Parameters<typeof preflightInstalledKnotportd>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | KnotportdCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledKnotportd({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof KnotportdPreflightUnansweredError
          ? 'knotportd_candidate_preflight_unanswered'
          : 'knotportd_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`
    }
  }
}
