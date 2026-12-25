// Text published with `knotport network publish --content` is kept in the app's own data folder,
// never in the folder the command ran from, so a publish cannot leave files in someone's repository.
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'

const STAGING_DIR_NAME = 'ucp-network-staging'
const SAFE_SLUG = /^[a-z0-9-]{1,63}$/

export function networkStagingDir(userDataPath: string = getProfileUserDataPath()): string {
  return join(userDataPath, STAGING_DIR_NAME)
}

/** Writes `content` to a fresh file under `dir` readable only by this user, and returns its path. */
export async function stageInlineNetworkContent(
  dir: string,
  slug: string,
  content: string
): Promise<string> {
  const base = SAFE_SLUG.test(slug) ? slug : 'resource'
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, `${base}-${randomBytes(4).toString('hex')}.md`)
  await writeFile(path, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  return path
}
