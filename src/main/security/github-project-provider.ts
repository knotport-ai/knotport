type ProjectLaunch = {
  spawnToken: string
  fence: number
  unattended: boolean
  project: boolean
  retired?: true
  native?: true
  githubTokenIds: Set<string>
}

const inputs = new Map<string, { messageId: string; unattended: boolean }>()
const launches = new Map<string, ProjectLaunch>()

export function selectProjectGithubInput(
  sessionId: string,
  messageId: string,
  unattended: boolean
): void {
  inputs.set(sessionId, { messageId, unattended })
}

/** A reservation names a new child. A late selection for another input cannot give it scope. */
export function reserveProjectGithubLaunch(
  sessionId: string,
  messageId: string | undefined,
  spawnToken: string,
  fence: number
): void {
  const previous = launches.get(sessionId)
  if (previous?.spawnToken === spawnToken) {
    return
  }
  const selected = inputs.get(sessionId)
  launches.set(sessionId, {
    spawnToken,
    fence,
    unattended: messageId === undefined || selected?.messageId !== messageId || selected.unattended,
    project: previous?.project === true,
    githubTokenIds: new Set()
  })
}

/** The runtime calls this only for a regular repository chat. */
export function projectGithubLaunchPolicy(
  sessionId: string,
  spawnToken: string | null
): { githubProjectUnattended: true } | { projectGithubSpawnToken: string } {
  const launch = launches.get(sessionId)
  if (!launch || launch.spawnToken !== spawnToken) {
    return { githubProjectUnattended: true }
  }
  launch.project = true
  return launch.unattended || launch.retired
    ? { githubProjectUnattended: true }
    : { projectGithubSpawnToken: launch.spawnToken }
}

export function projectGithubNeedsReplacement(
  sessionId: string,
  fence: number,
  messageId: string
): boolean {
  const launch = launches.get(sessionId)
  const selected = inputs.get(sessionId)
  return Boolean(
    launch?.project &&
    !launch.native &&
    (launch.retired ||
      launch.fence !== fence ||
      selected?.messageId !== messageId ||
      launch.unattended !== selected.unattended)
  )
}

export function activateNativeProjectGithub(sessionId: string, spawnToken: string): void {
  const launch = launches.get(sessionId)
  if (launch?.spawnToken === spawnToken) {
    launch.native = true
    launch.githubTokenIds.clear()
  }
}

export function bindProjectGithubGrant(
  sessionId: string,
  spawnToken: string,
  tokenId: string
): boolean {
  const launch = launches.get(sessionId)
  if (
    !launch?.project ||
    launch.native ||
    launch.retired ||
    launch.unattended ||
    launch.spawnToken !== spawnToken
  ) {
    return false
  }
  launch.githubTokenIds.add(tokenId)
  return true
}

export function retireProjectGithubGrant(sessionId: string, fence: number): void {
  const launch = launches.get(sessionId)
  if (launch?.project && launch.fence === fence) {
    launch.retired = true
    launch.githubTokenIds.clear()
  }
}

export function projectGithubGrantIsCurrent(sessionId: string, tokenId: string): boolean {
  const launch = launches.get(sessionId)
  return (
    !launch ||
    (!launch.native &&
      (!launch.project ||
        (!launch.retired && !launch.unattended && launch.githubTokenIds.has(tokenId))))
  )
}
