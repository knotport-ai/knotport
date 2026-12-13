// Exit 0 means JSON was printed; read its outcome. Exit 64 is invalid input, 1 is failure without exit proof.
import {
  KNOTPORTD_CANCEL_MANAGED_STOP_FLAG,
  KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG,
  KNOTPORTD_MANAGED_STOP_REQUEST_FILE_FLAG,
  KnotportdManagedStopRequestSchema,
  type KnotportdManagedStopCancellation,
  type KnotportdManagedStopCompletion,
  type KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { cancelKnotportdManagedStop } from './knotportd-managed-stop-cancellation'
import { readKnotportdCompletedStopReceipt } from './knotportd-completed-stop-receipt'
import { readKnotportdManagedStopRequest } from './knotportd-managed-stop-request'
import { ZodError } from 'zod'
import {
  completeKnotportdManagedStop,
  type KnotportdManagedStopCompletionOptions
} from './knotportd-managed-stop-completion'

export async function runKnotportdManagedStopCommand(
  argv: readonly string[],
  options: KnotportdManagedStopCompletionOptions = {}
): Promise<KnotportdManagedStopCompletion> {
  const request = parseRequestArgument(argv, KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG)
  const verdict = await completeKnotportdManagedStop(request, options)
  const retirement =
    verdict === 'exited' && request.retireIdleDaemon
      ? readKnotportdCompletedStopReceipt(request)?.retirement
      : undefined
  const completion: KnotportdManagedStopCompletion = {
    ...request,
    kind: 'knotportd_managed_stop_completion',
    verdict,
    receiptPersisted: verdict === 'exited',
    ...(retirement ? { retirement } : {})
  }
  process.stdout.write(`${JSON.stringify(completion)}\n`)
  return completion
}

export function runKnotportdManagedStopCancelCommand(
  argv: readonly string[]
): KnotportdManagedStopCancellation {
  const request = parseRequestArgument(argv, KNOTPORTD_CANCEL_MANAGED_STOP_FLAG)
  const cancellation: KnotportdManagedStopCancellation = {
    ...request,
    kind: 'knotportd_managed_stop_cancellation',
    outcome: cancelKnotportdManagedStop(request)
  }
  process.stdout.write(`${JSON.stringify(cancellation)}\n`)
  return cancellation
}

function parseRequestArgument(argv: readonly string[], flag: string): KnotportdManagedStopRequest {
  if (argv[0] !== flag) {
    throw new Error('knotportd_managed_stop_invalid_arguments')
  }
  if (argv[1] === KNOTPORTD_MANAGED_STOP_REQUEST_FILE_FLAG) {
    if (argv.length !== 3 || !argv[2]) {
      throw new Error('knotportd_managed_stop_invalid_arguments')
    }
    return readKnotportdManagedStopRequest(argv[2])
  }
  if (argv.length !== 2 || !argv[1]) {
    throw new Error('knotportd_managed_stop_invalid_arguments')
  }
  return KnotportdManagedStopRequestSchema.parse(JSON.parse(argv[1]))
}

export const KNOTPORTD_MANAGED_STOP_EXIT_VERDICT = 0
export const KNOTPORTD_MANAGED_STOP_EXIT_FAILED = 1
export const KNOTPORTD_MANAGED_STOP_EXIT_USAGE = 64

export async function runKnotportdManagedStopCommandAndExit(
  argv: readonly string[]
): Promise<void> {
  let code = KNOTPORTD_MANAGED_STOP_EXIT_VERDICT
  try {
    if (argv[0] === KNOTPORTD_CANCEL_MANAGED_STOP_FLAG) {
      runKnotportdManagedStopCancelCommand(argv)
    } else {
      await runKnotportdManagedStopCommand(argv)
    }
  } catch (error) {
    console.error('knotportd: managed stop failed:', error)
    code =
      error instanceof ZodError ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'knotportd_managed_stop_invalid_arguments')
        ? KNOTPORTD_MANAGED_STOP_EXIT_USAGE
        : KNOTPORTD_MANAGED_STOP_EXIT_FAILED
  }
  // Drain stdout before exit: callers read the result to EOF.
  process.stdout.write('', () => process.exit(code))
}
