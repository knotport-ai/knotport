// The one way an address gets into a finding, a proposal, a key or an item from here. It comes from a
// message, a connector or a model, and once kept it is shown, opened and handed to other bots.
import { linkCarriesCredential } from '../../../shared/bots/bot-look-around'

const GITHUB_NUMBERED = /^\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/[1-9]\d*(?=\/|$)/
/** One run of a workflow, one attempt of it, or one job in it. */
const GITHUB_RUN =
  /^\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+(?:\/attempts\/\d+)?(?:\/job\/\d+)?(?=\/?$)/

/** Whether an address is a web page's and names no credential, in its text or in a parameter. */
export function isWebLink(link: string): boolean {
  return (
    URL.canParse(link) &&
    ['http:', 'https:'].includes(new URL(link).protocol) &&
    !linkCarriesCredential(link)
  )
}

/** The address as it is kept beside a proposal, or null for one that may not be. A pull request or an
 *  issue is its number and nothing else, and a run or a job in it that one: what a link adds to it is where
 *  it was opened from or at, and by whom. */
export function keptLink(link: string): string | null {
  if (!isWebLink(link)) {
    return null
  }
  const { protocol, host, pathname } = new URL(link)
  const [page] =
    protocol === 'https:' && ['github.com', 'www.github.com'].includes(host)
      ? (GITHUB_NUMBERED.exec(pathname) ?? GITHUB_RUN.exec(pathname) ?? [])
      : []
  return page ? `https://github.com${page}` : link
}
