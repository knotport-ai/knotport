/** Saved by the profile loader before the Workspace board was removed; kept so older versions still read it. */
export type WorkspaceBoardRolloutSettings = {
  workspaceBoardAvailable?: boolean
}

/** The Workspace board is gone for every profile, whatever an older version saved; Tasks has the board view now. */
export function isWorkspaceBoardAvailable(
  _settings?: WorkspaceBoardRolloutSettings | null
): boolean {
  return false
}
