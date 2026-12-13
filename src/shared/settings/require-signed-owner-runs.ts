export type RequireSignedOwnerRunsSettings = {
  /** Off by default during rollout: when true, rejects unsigned remote owner agent runs. */
  requireSignedOwnerRuns?: boolean
}

/** Whether strict Tailnet-Lock signed owner run enforcement is enabled (defaults to OFF). */
export function isRequireSignedOwnerRunsEnabled(
  settings: Pick<RequireSignedOwnerRunsSettings, 'requireSignedOwnerRuns'> | null | undefined
): boolean {
  return settings?.requireSignedOwnerRuns === true
}
