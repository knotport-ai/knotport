// What a dispatched worker is told about its mailbox and completion, by harness profile.
import {
  harnessProfileKnobs,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'

/** Constant instructions only. Never interpolate a task, name, address or external content here.
 *  The mailbox and completion contract every worker gets; guided agents also get the cadence. */
const WORKER_PROTOCOL_CONTRACT = `This dispatch only; coordinator cannot see here. Use CLI and --from below.
Ask: ask --from <self> --question '...' (replies arrive as mail). Blocked? --type escalation, no --outcome.
Send worker_done once (did/found/left) with verification {method:'end-state'|'check'|'manual'|'none',evidence,verdictPath?}. Failed only if unfinished; succeeded even on bad results; follow printed recovery.
Honor new user requests without settled IDs; redispatch has fresh IDs.
Respect permissions and human approvals (host-enforced). Created terminals close unless --keep-open.
Friction: friction report --where <cmd> --note '...'.`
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
