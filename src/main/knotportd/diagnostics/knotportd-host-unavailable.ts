// Remember repeatable deployment refusals per app version; host-fixable settings must be reprobed.

export class KnotportdHostUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KnotportdHostUnsupportedError'
  }
}

export class KnotportdArtifactsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KnotportdArtifactsUnavailableError'
  }
}

export class KnotportdStdioBridgeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KnotportdStdioBridgeUnavailableError'
  }
}

export const KNOTPORTD_TUNNEL_UNAVAILABLE_REASON = 'ssh_tunnel_unavailable'
export const KNOTPORTD_WINDOWS_LAUNCH_REFUSED_CODE = 'knotportd_windows_launch_refused'
export const KNOTPORTD_WINDOWS_COMMAND_LINE_UNSAFE_CODE = 'knotportd_windows_command_line_unsafe'

export type KnotportdHostUnavailableReason =
  | 'unsupported_host'
  | 'artifacts_unavailable'
  | 'libc_unidentified'
  | 'runtime_self_test'
  | 'runtime_noexec'
  | 'windows_build_unsupported'
  | 'windows_no_extractor'
  | 'security_software'
  | 'native_preflight'
  | typeof KNOTPORTD_TUNNEL_UNAVAILABLE_REASON

const UNAVAILABLE_BY_ERROR_NAME: Record<string, KnotportdHostUnavailableReason> = {
  KnotportdHostUnsupportedError: 'unsupported_host',
  KnotportdArtifactsUnavailableError: 'artifacts_unavailable',
  KnotportdRemoteLaunchUnsupportedError: 'unsupported_host',
  UnidentifiedHostLibcError: 'libc_unidentified',
  RemoteNodeRuntimeSelfTestError: 'runtime_self_test',
  RemoteNodeRuntimeNoexecError: 'runtime_noexec',
  RemoteWindowsBuildUnsupportedError: 'windows_build_unsupported',
  RemoteNodeRuntimeNoExtractorError: 'windows_no_extractor',
  RemoteNodeRuntimeSecurityModifiedError: 'security_software',
  KnotportdStdioBridgeUnavailableError: KNOTPORTD_TUNNEL_UNAVAILABLE_REASON,
  KnotportdWindowsLaunchRefusedError: 'unsupported_host',
  KnotportdWindowsCommandLineError: 'unsupported_host'
}

// Native preflight, PTY self-test and permanent Windows refusals repeat; transient races do not.
const UNAVAILABLE_BY_DEFERRAL_CODE: Record<string, KnotportdHostUnavailableReason> = {
  knotportd_candidate_preflight_failed: 'native_preflight',
  knotportd_activation_pty_self_test_failed: 'native_preflight',
  [KNOTPORTD_WINDOWS_LAUNCH_REFUSED_CODE]: 'unsupported_host',
  [KNOTPORTD_WINDOWS_COMMAND_LINE_UNSAFE_CODE]: 'unsupported_host'
}

// Reprobed on every connect, so fixing or upgrading the host needs no new Knotport version.
const FIXABLE_ON_HOST: ReadonlySet<string> = new Set<KnotportdHostUnavailableReason>([
  'runtime_noexec',
  'windows_build_unsupported',
  'windows_no_extractor'
])

export function isKnotportdHostUnavailableFixableOnHost(reason: string): boolean {
  return FIXABLE_ON_HOST.has(reason)
}

export function knotportdCandidateLaunchFailureCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === KNOTPORTD_WINDOWS_LAUNCH_REFUSED_CODE ||
    code === KNOTPORTD_WINDOWS_COMMAND_LINE_UNSAFE_CODE
    ? code
    : 'knotportd_candidate_launch_failed'
}

export function classifyKnotportdHostUnavailable(
  failure: unknown
): KnotportdHostUnavailableReason | null {
  if (failure instanceof Error) {
    return UNAVAILABLE_BY_ERROR_NAME[failure.name] ?? null
  }
  if (failure && typeof failure === 'object' && 'code' in failure) {
    const code = failure.code
    return typeof code === 'string' ? (UNAVAILABLE_BY_DEFERRAL_CODE[code] ?? null) : null
  }
  return null
}
