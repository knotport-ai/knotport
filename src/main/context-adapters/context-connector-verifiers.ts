import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { GITHUB_API_BASE } from './adapters/github-write-actions'
import { GMAIL_API_BASE } from './adapters/gmail-write-actions'
import { LINEAR_GRAPHQL_ENDPOINT } from './adapters/linear-context-adapter'
import { SLACK_API_BASE } from './adapters/slack-context-adapter'

export type VerifiedAccountIdentity = {
  accountId: string
  accountLabel: string
}

export type FetchLike = (
  url: string,
  init: {
    method: 'GET' | 'POST'
    headers: Record<string, string>
    body?: string
  }
) => Promise<{
  status: number
  json(): Promise<unknown>
}>

const defaultFetchLike: FetchLike = async (url, init) => {
  const response = await fetch(url, init)
  return {
    status: response.status,
    json: () => response.json()
  }
}

const GitHubUserSchema = lazyZodSchema(() =>
  z.object({
    login: z.string().min(1),
    name: z.string().nullable().optional()
  })
)

const LinearViewerSchema = lazyZodSchema(() =>
  z.object({
    data: z
      .object({
        viewer: z
          .object({
            id: z.string().min(1),
            name: z.string().nullable().optional(),
            email: z.string().nullable().optional()
          })
          .optional(),
        organization: z
          .object({
            id: z.string().min(1),
            name: z.string().nullable().optional(),
            urlKey: z.string().nullable().optional()
          })
          .optional()
      })
      .optional(),
    errors: z.array(z.object({ message: z.string() })).optional()
  })
)

const GmailProfileSchema = lazyZodSchema(() =>
  z.object({
    emailAddress: z.string().min(1)
  })
)

const SlackAuthTestSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    team: z.string().optional(),
    team_id: z.string().optional(),
    user: z.string().optional(),
    user_id: z.string().optional()
  })
)

const LINEAR_VIEWER_QUERY = `
  query ContextConnectorViewer {
    viewer { id name email }
    organization { id name urlKey }
  }
`

export async function verifyGitHubToken(
  accessToken: string,
  httpFetch: FetchLike = defaultFetchLike
): Promise<VerifiedAccountIdentity> {
  const response = await httpFetch(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `GitHub token verification failed (HTTP ${response.status}). Check that the token is valid and not expired.`
    )
  }
  const parsed = GitHubUserSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('GitHub token verification returned an unexpected profile response.')
  }
  const { login, name } = parsed.data
  const trimmedName = name?.trim()
  return {
    accountId: login,
    accountLabel: trimmedName ? `${trimmedName} (@${login})` : `@${login}`
  }
}

export async function verifyLinearToken(
  accessToken: string,
  httpFetch: FetchLike = defaultFetchLike
): Promise<VerifiedAccountIdentity> {
  const authHeader = accessToken.startsWith('lin_api_') ? accessToken : `Bearer ${accessToken}`
  const response = await httpFetch(LINEAR_GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query: LINEAR_VIEWER_QUERY, variables: {} })
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `Linear API key verification failed (HTTP ${response.status}). Check that the key is valid.`
    )
  }
  const parsed = LinearViewerSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('Linear API key verification returned an unexpected response.')
  }
  if (parsed.data.errors && parsed.data.errors.length > 0) {
    throw new Error(`Linear API key verification failed: ${parsed.data.errors[0].message}`)
  }
  const viewer = parsed.data.data?.viewer
  const org = parsed.data.data?.organization
  if (!viewer) {
    throw new Error('Linear API key verification did not return a viewer account.')
  }
  const accountId = org?.urlKey?.trim() || viewer.email?.trim() || viewer.id
  const accountLabel = org?.name?.trim() || viewer.name?.trim() || viewer.email?.trim() || accountId
  return { accountId, accountLabel }
}

export async function verifyGmailToken(
  accessToken: string,
  httpFetch: FetchLike = defaultFetchLike
): Promise<VerifiedAccountIdentity> {
  const response = await httpFetch(`${GMAIL_API_BASE}/profile`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `Gmail token verification failed (HTTP ${response.status}). Check that the OAuth access token has Gmail scope and has not expired.`
    )
  }
  const parsed = GmailProfileSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('Gmail token verification returned an unexpected profile response.')
  }
  return {
    accountId: parsed.data.emailAddress,
    accountLabel: parsed.data.emailAddress
  }
}

export async function verifySlackToken(
  accessToken: string,
  httpFetch: FetchLike = defaultFetchLike
): Promise<VerifiedAccountIdentity> {
  const response = await httpFetch(`${SLACK_API_BASE}/auth.test`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({})
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `Slack token verification failed (HTTP ${response.status}). Check that the token is valid.`
    )
  }
  const parsed = SlackAuthTestSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('Slack token verification returned an unexpected response.')
  }
  if (!parsed.data.ok) {
    throw new Error(`Slack token verification failed: ${parsed.data.error ?? 'invalid_auth'}`)
  }
  const accountId = parsed.data.team_id || parsed.data.user_id || 'slack'
  const team = parsed.data.team?.trim()
  const user = parsed.data.user?.trim()
  const accountLabel = team && user ? `${team} (@${user})` : team || user || accountId
  return { accountId, accountLabel }
}
