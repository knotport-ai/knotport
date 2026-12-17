import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'

export async function prepareGatewayShadowPaths() {
  const userData = getAppEnvironment().getPath('userData')
  const profile = getProfileUserDataPath()
  const directory = join(userData, 'gateway-shadow')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'projection.sqlite')
  const file = await open(path, 'a', 0o600)
  await file.close()
  return { userData, profile, path }
}
