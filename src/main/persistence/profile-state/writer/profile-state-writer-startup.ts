import { existsSync, readFileSync } from 'node:fs'
import { ensureProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import type { ProfileStateSqliteAuthority } from '../profile-state-sqlite-authority'
import type { ProfileStateWriterStartupSnapshot } from './profile-state-writer-protocol'

export function admitExistingProfileState(
  authority: ProfileStateSqliteAuthority,
  databasePath: string,
  dataFile: string
): ProfileStateWriterStartupSnapshot {
  if (!existsSync(databasePath)) {
    throw new Error('Existing profile database disappeared before writer admission')
  }
  const admitted = existsSync(dataFile)
    ? authority.readAcceptedState(readFileSync(dataFile, 'utf8'))
    : authority.readInitialState()
  if (!admitted?.takeParsedState) {
    throw new Error('Profile state startup snapshot could not be admitted')
  }
  const state = admitted.takeParsedState()
  authority.activateAdmittedWriter()
  ensureProfileStateAuthorityMarker(databasePath)
  return { state, unboundPaneAliases: admitted.unboundPaneAliases }
}
