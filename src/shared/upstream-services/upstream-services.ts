/**
 * Knotport began as a copy of Orca, whose desktop app talks to services that the Orca project runs:
 * cloud sign-in, relay, push, connectors, sharing, feedback, telemetry, update and release feeds,
 * the plugin catalog and docs fetches. Knotport does not use any of them.
 *
 * Their hosts were moved to the reserved `.invalid` top-level domain, which never resolves, and the
 * calls that would otherwise start on their own check this switch. Search for
 * `UPSTREAM_SERVICES_ENABLED` and `.invalid` to find every touchpoint; docs/knotport/upstream-services.md
 * lists them with their original endpoints. Turn a service back on only after pointing it at a
 * service that Knotport runs.
 */
export const UPSTREAM_SERVICES_ENABLED = false

export const UPSTREAM_SERVICE_DISABLED_MESSAGE =
  'This feature relies on a service that Knotport does not run yet.'
