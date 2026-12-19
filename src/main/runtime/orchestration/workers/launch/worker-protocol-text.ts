// What a dispatched worker is told about its mailbox and completion, by harness profile.
import {
  harnessProfileKnobs,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'

/** Constant instructions only. Never interpolate a task, name, address or external content here.
 *  The mailbox and completion contract every worker gets; guided agents also get the cadence. */
const WORKER_PROTOCOL_CONTRACT = `This dispatch only. The coordinator cannot see this session. Use the CLI prefix and --from below.
Ask your coordinator: ask --from <self> --question '...'; answers come as mail. Blocked on it? Send --type escalation, no --outcome.
Send worker_done once (3-sentence body: did, found, left) with verification {method:'end-state'|'check'|'manual'|'none',evidence,verdictPath?}. Failed only if unfinished; succeeded even for bad results. Follow printed recovery on failure.
Then honor new user requests without settled IDs; a redispatch has fresh IDs.
Respect permission limits and human approvals (host-enforced). Terminals you create close with you unless --keep-open.
Knotport friction: friction report --kind <kind> --where <cmd> --note '...'.`
const WORKER_PROTOCOL_CADENCE = `Ask, then end your turn; never ask locally. Escalated? Stop.
Use task-update --note for progress; an unthreaded status to your coordinator without --item does not wake it. Answer mail once, as asked.
After worker_done confirms: no other work, sleep or polling.`

/** The worker protocol for `profile`; a Dispatch with none recorded keeps guided. */
export function workerProtocol(profile?: HarnessProfile | null): string {
  return harnessProfileKnobs(profile).inlineProcessGuidance
    ? `${WORKER_PROTOCOL_CONTRACT}\n${WORKER_PROTOCOL_CADENCE}`
    : WORKER_PROTOCOL_CONTRACT
}

export const WORKER_PROTOCOL = workerProtocol('guided')
