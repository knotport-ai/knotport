import type { KnotportdProfileStateAuthoritySelection } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-health-types'

/** Exclude paths, profile IDs and serialized state from fleet telemetry. */
export type { KnotportdProfileStateAuthoritySelection }

type KnotportdProfileStateTelemetrySink = (line: string) => void

export function formatKnotportdProfileStateAuthoritySelected(
  selection: KnotportdProfileStateAuthoritySelection
): string {
  // Select fields explicitly so structural typing cannot leak extra runtime data.
  return `[knotportd-telemetry] ${JSON.stringify({
    event: 'profile_state_authority_selected',
    backend: selection.backend,
    classification: selection.classification,
    authority_mode: selection.authority_mode,
    runtime: selection.runtime,
    migrated: selection.migrated
  })}`
}

/** Use stderr without desktop dependencies; telemetry failures must not block serving. */
export function emitKnotportdProfileStateAuthoritySelected(
  selection: KnotportdProfileStateAuthoritySelection,
  sink: KnotportdProfileStateTelemetrySink = (line) => console.error(line)
): void {
  try {
    sink(formatKnotportdProfileStateAuthoritySelected(selection))
  } catch {}
}
