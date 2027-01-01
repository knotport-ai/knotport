// Every place the other profiles' saved workspaces use, for what must never be deleted from under one of
// them. Nothing is guessed: a list, a profile or an entry that can't be read leaves all of it unknown.
import { lstat, readdir, readFile } from 'node:fs/promises'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { normalizeProfileIndex } from '../profile-index-schema'
import { getKnotportProfileIndexPath, getKnotportProfilesDirectory } from '../profile-storage-paths'
import { LISTED_KINDS, listedPlaces, type ListedPlace } from './listed-places'
import { readSavedProfileDomains } from './other-profile-workspace-catalog'

/** The places every profile but this one lists. Null when any of them can't be told. */
export async function readOtherProfilePlaces(
  ownProfileId: string,
  userDataPath: string
): Promise<readonly ListedPlace[] | null> {
  const profileIds = await everyProfileId(userDataPath)
  const places: ListedPlace[] = []
  for (const profileId of profileIds ?? []) {
    if (profileId === ownProfileId) {
      continue
    }
    const saved = readSavedProfileDomains(profileId, userDataPath, LISTED_KINDS)
    const listed = saved && listedPlaces(saved)
    if (!listed) {
      return null
    }
    places.push(...listed)
  }
  return profileIds && places
}

/** The list itself and never its backup, which may be from before a profile was added. */
async function everyProfileId(userDataPath: string): Promise<string[] | null> {
  const indexPath = getKnotportProfileIndexPath(userDataPath)
  try {
    const listed: unknown = JSON.parse(await readFile(indexPath, 'utf8'))
    const index = normalizeProfileIndex(listed)
    // A damaged entry is left out of the index, but it is a profile all the same.
    return index && listedProfiles(listed) === index.profiles.length
      ? index.profiles.map(({ id }) => id)
      : null
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'ENOENT' || (await isThere(`${indexPath}.bak`))) {
      return null
    }
  }
  // There never was a list, so whoever has a folder there counts.
  const profiles = getKnotportProfilesDirectory(userDataPath)
  return (await isThere(profiles)) ? readdir(profiles).catch(() => null) : []
}

const listedProfiles = (listed: unknown): number =>
  typeof listed === 'object' && listed && 'profiles' in listed && Array.isArray(listed.profiles)
    ? listed.profiles.length
    : -1

/** Also for one that can't be looked at. */
const isThere = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    (error: unknown) => errnoCodeOrUnknown(error) !== 'ENOENT'
  )
