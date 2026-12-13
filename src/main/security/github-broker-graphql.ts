import { Kind, parse, valueFromASTUntyped, visit, type DocumentNode, type FieldNode } from 'graphql'
import { githubBrokerRepository } from '../../shared/security/github-broker-contract'
import { refuse } from './github-broker-error'
import { planGithubMerge, type GithubMergePlan } from './github-broker-merge-plan'

type Variables = Record<string, unknown>
type MutationTarget = { id: string; kind: 'discussion' | 'pull' | 'review' }

// Limit traversals as well as the root. Some GitHub relations lead from one repository to others.
const readableFields = new Set(
  `
  __typename actor additions assignees author baseRefName body branchProtectionRule bucket
  checkRuns checkSuites clientMutationId closed closedAt commentEdge comments commit commits conclusion createdAt cursor
  defaultBranchRef deletions description displayTitle dueDate edges email endCursor fullDatabaseId
  hasNextPage hasPreviousPage headRefName headRefOid id isDraft isInOrganization isPrivate
  isReadByViewer isResolved isRequired issue issues labels latestReviews login mergeCommit
  mergeStateStatus mergeable merged mergedAt message messageHeadline milestone name nameWithOwner
  node nodes number oid owner pageInfo path permalink pullRequest pullRequestReview pullRequests reactionGroups
  repository requestedReviewer review reviewDecision reviewRequests reviewThreads reviews rollup startedAt startCursor subject
  state status statusCheckRollup submittedAt text title totalCount updatedAt url viewerCanMerge
  viewerCanReact viewerCanSubscribe viewerSubscription workflowRun workflowName
`
    .trim()
    .split(/\s+/)
)

const identities = new Set(['actor', 'assignees', 'author', 'owner', 'requestedReviewer', 'viewer'])
const identityFields = new Set([
  '__typename',
  'cursor',
  'edges',
  'email',
  'endCursor',
  'hasNextPage',
  'hasPreviousPage',
  'id',
  'login',
  'name',
  'node',
  'nodes',
  'pageInfo',
  'startCursor',
  'totalCount',
  'url'
])
const mutations: ReadonlyMap<string, readonly [string, MutationTarget['kind']]> = new Map([
  ['addComment', ['subjectId', 'discussion']],
  ['addPullRequestReview', ['pullRequestId', 'pull']],
  ['submitPullRequestReview', ['pullRequestReviewId', 'review']]
] as const)

export type GitHubGraphqlPlan = {
  query: string
  variables: Variables
  targets: MutationTarget[]
  writable: boolean
  merge?: GithubMergePlan
}

function argument(field: FieldNode, name: string, variables: Variables): unknown {
  const value = field.arguments?.find((entry) => entry.name.value === name)?.value
  return value ? valueFromASTUntyped(value, variables) : undefined
}

export function planGithubGraphql(
  query: string,
  variables: Variables,
  repository: string
): GitHubGraphqlPlan {
  let document: DocumentNode
  try {
    document = parse(query, { maxTokens: 2000 })
  } catch {
    refuse('Invalid or oversized GitHub GraphQL document')
  }
  const operations = document.definitions.filter(
    (entry) => entry.kind === Kind.OPERATION_DEFINITION
  )
  const operation = operations[0]
  if (!operation || operations.length !== 1 || operation.operation === 'subscription') {
    refuse('Submit one GitHub GraphQL query or mutation')
  }
  const roots = new Set(operation.selectionSet.selections)
  const writable = operation.operation === 'mutation'
  const targets: MutationTarget[] = []
  let merge: GithubMergePlan | undefined
  for (const root of roots) {
    if (root.kind !== Kind.FIELD) {
      refuse('Use an explicit GraphQL repository or mutation at the root')
    }
    const name = root.name.value
    if (!writable) {
      if (name === 'viewer') {
        continue
      }
      const owner = argument(root, 'owner', variables)
      const repo = argument(root, 'name', variables)
      if (
        name !== 'repository' ||
        typeof owner !== 'string' ||
        typeof repo !== 'string' ||
        githubBrokerRepository(`${owner}/${repo}`) !== repository
      ) {
        refuse('The GitHub GraphQL query is outside the enrolled repository')
      }
      continue
    }
    if (name === 'mergePullRequest') {
      const input = argument(root, 'input', variables)
      if (roots.size !== 1 || !input || typeof input !== 'object') {
        refuse('Submit the pull request merge as a separate GitHub GraphQL request')
      }
      const field = (name: string): unknown => Object.getOwnPropertyDescriptor(input, name)?.value
      const id = field('pullRequestId')
      const method = field('mergeMethod')
      if (typeof id !== 'string' || !/^[\w+/=-]{1,160}$/.test(id) || field('authorEmail')) {
        refuse('The GitHub merge requires a pull request ID and the enrolled account')
      }
      merge = planGithubMerge({
        method: typeof method === 'string' ? method.toLowerCase() : method,
        expectedHead: field('expectedHeadOid'),
        title: field('commitHeadline'),
        message: field('commitBody')
      })
      targets.push({ id, kind: 'pull' })
      continue
    }
    const action = mutations.get(name)
    const input = argument(root, 'input', variables)
    const id: unknown =
      action && input && typeof input === 'object'
        ? Object.getOwnPropertyDescriptor(input, action[0])?.value
        : null
    if (!action || typeof id !== 'string' || !/^[\w+/=-]{1,160}$/.test(id)) {
      refuse('The GitHub GraphQL mutation has no supported repository target')
    }
    targets.push({ id, kind: action[1] })
  }
  visit(document, {
    Field(field) {
      const name = field.name.value
      if (
        !roots.has(field) &&
        (!readableFields.has(name) || (name === 'repository' && field.arguments?.length))
      ) {
        refuse(`The GitHub GraphQL field ${name} is outside the repository data scope`)
      }
      if (identities.has(name) && field.selectionSet) {
        visit(field.selectionSet, {
          Field(identity) {
            if (!identityFields.has(identity.name.value)) {
              refuse('The GitHub GraphQL identity selection is outside the repository data scope')
            }
          },
          FragmentSpread() {
            refuse('Use inline fragments for GitHub GraphQL identities')
          }
        })
      }
    }
  })
  return { query, variables, targets, writable, merge }
}

export const GITHUB_GRAPHQL_TARGET_QUERY = `query($id: ID!) {
  node(id: $id) {
    __typename
    ... on Issue { repository { nameWithOwner } }
    ... on PullRequest { number headRefOid repository { nameWithOwner } }
    ... on PullRequestReview { pullRequest { repository { nameWithOwner } } }
  }
}`

function property(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : null
}

export function isGithubGraphqlTarget(
  result: unknown,
  target: MutationTarget,
  repository: string
): boolean {
  const node = property(property(result, 'data'), 'node')
  const type = property(node, '__typename')
  let item: unknown
  if (target.kind === 'review' && type === 'PullRequestReview') {
    item = property(node, 'pullRequest')
  } else if (type === 'PullRequest' || (type === 'Issue' && target.kind === 'discussion')) {
    if (target.kind !== 'review') {
      item = node
    }
  }
  return (
    githubBrokerRepository(property(property(item, 'repository'), 'nameWithOwner')) === repository
  )
}
