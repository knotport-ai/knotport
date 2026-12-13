const PR_FIELDS: Record<string, readonly string[]> = {
  author: ['user'],
  baseRefName: ['base', 'ref'],
  headRefName: ['head', 'ref'],
  mergeCommit: ['merge_commit_sha'],
  url: ['html_url'],
  isDraft: ['draft'],
  isCrossRepository: ['head', 'repo', 'fork'],
  createdAt: ['created_at'],
  updatedAt: ['updated_at'],
  mergedAt: ['merged_at'],
  closedAt: ['closed_at'],
  completedAt: ['completed_at'],
  startedAt: ['started_at'],
  description: ['output', 'summary'],
  detailsUrl: ['details_url'],
  link: ['details_url'],
  workflowName: ['name'],
  databaseId: ['id'],
  displayTitle: ['display_title'],
  headBranch: ['head_branch'],
  headSha: ['head_sha'],
  number: ['number'],
  name: ['name'],
  nameWithOwner: ['full_name'],
  isPrivate: ['private'],
  defaultBranchRef: ['default_branch']
}

export function githubOutputField(data: unknown, field: string): unknown {
  const path = Object.hasOwn(PR_FIELDS, field) ? PR_FIELDS[field]! : [field]
  const value = path.reduce<unknown>((current, key) => {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) {
      return undefined
    }
    return Object.getOwnPropertyDescriptor(current, key)?.value
  }, data)
  if (field === 'defaultBranchRef' && typeof value === 'string') {
    return { name: value }
  }
  if (field === 'state' && typeof value === 'string') {
    return value.toUpperCase()
  }
  if (field === 'bucket') {
    return checkBucket(data)
  }
  return value
}

function checkBucket(data: unknown): string {
  const conclusion = githubOutputField(data, 'conclusion')
  if (githubOutputField(data, 'status') !== 'completed') {
    return 'pending'
  }
  switch (conclusion) {
    case 'success':
      return 'pass'
    case 'skipped':
    case 'neutral':
      return 'skipping'
    case 'cancelled':
      return 'cancel'
    default:
      return 'fail'
  }
}

export function selectGithubOutput(data: unknown, fields: string): unknown {
  if (Array.isArray(data)) {
    return data.map((entry) => selectGithubOutput(entry, fields))
  }
  return Object.fromEntries(
    fields.split(',').map((field) => [field, githubOutputField(data, field)])
  )
}

export function githubChecksExitCode(data: unknown): number {
  if (!Array.isArray(data)) {
    return 0
  }
  const buckets = data.map((entry: unknown) => checkBucket(entry))
  if (buckets.includes('fail') || buckets.includes('cancel')) {
    return 1
  }
  return buckets.includes('pending') ? 8 : 0
}
