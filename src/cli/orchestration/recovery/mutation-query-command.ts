import { resolveOrchestrationCliExecutable } from './orchestration-recovery-command'

export function mutationQueryCommand({
  executable = resolveOrchestrationCliExecutable(),
  requestId,
  dispatchId,
  flags,
  server,
  environment
}: {
  executable?: string
  requestId: string
  dispatchId?: string
  flags?: ReadonlyMap<string, string | boolean>
  server?: string
  environment?: string | null
}): string[] {
  const target = recoveryTargetArgs(flags, environment)
  return dispatchId
    ? [executable, 'orchestration', 'worker-show', '--dispatch', dispatchId, ...target, '--json']
    : [
        executable,
        'orchestration',
        'request-show',
        '--request',
        requestId,
        ...target,
        ...(server ? ['--on', server] : []),
        '--json'
      ]
}

function recoveryTargetArgs(
  flags?: ReadonlyMap<string, string | boolean>,
  inherited?: string | null
): string[] {
  // An outer --on send goes through the caller's Knotport, suppressing any ambient pairing.
  if (flags?.has('on')) {
    return ['--environment', 'local']
  }
  const environment = flags?.get('environment') ?? inherited
  return typeof environment === 'string' ? ['--environment', environment] : []
}
