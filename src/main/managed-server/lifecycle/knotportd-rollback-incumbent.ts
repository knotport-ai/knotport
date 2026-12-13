import type { KnotportdRollbackOptions } from '../install/knotportd-remote-rollback'
import type { KnotportdActivationLockControl } from '../activation/knotportd-activation-lock'
import type { KnotportdRollbackTransaction } from '../activation/knotportd-activation-transaction'
import type { KnotportdSlotIdentity } from '../activation/knotportd-recovery-slot'
import { putTransactionIncumbentBack } from '../activation/knotportd-transaction-incumbent'

export type RestoreState = Parameters<typeof putTransactionIncumbentBack>[2]['restoreState']

export function rescueVerdict(transaction: KnotportdRollbackTransaction): RestoreState {
  return transaction.rescue.state === 'pending' ? null : transaction.rescue
}

export async function putIncumbentBack(
  options: KnotportdRollbackOptions,
  lock: KnotportdActivationLockControl,
  transaction: KnotportdRollbackTransaction,
  incumbent: KnotportdSlotIdentity
): Promise<string> {
  const failure = await putTransactionIncumbentBack(options, lock, {
    transactionStartedAt: transaction.startedAt,
    launchedVersion: null,
    incumbent,
    restoreState: rescueVerdict(transaction)
  })
  return failure ?? `knotportd ${incumbent.version} was restored and is serving again.`
}
