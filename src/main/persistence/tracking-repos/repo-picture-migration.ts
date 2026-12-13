import type { Repo } from '../../../shared/repository/repo-types'
import {
  newRepoPicture,
  sanitizeRepoPicture
} from '../../../shared/repository/appearance/repo-picture'

/** Projects saved before pictures each get a random seed once; it is saved, so it never changes. */
export function giveReposPictures(repos: Repo[], markNeedsSave: () => void): Repo[] {
  if (repos.every((repo) => sanitizeRepoPicture(repo.picture))) {
    return repos
  }
  markNeedsSave()
  return repos.map((repo) =>
    sanitizeRepoPicture(repo.picture) ? repo : { ...repo, picture: newRepoPicture() }
  )
}
