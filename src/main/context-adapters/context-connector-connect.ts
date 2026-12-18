import type {
  ContextConnectConnectorResult,
  ContextConnectionSummary,
  ContextConnectMode,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import type { ContextAdapterRuntime } from './context-adapter-runtime'
import {
  defaultIsGoogleOAuthConfigured,
  defaultResolveGitHubCliToken,
  defaultResolveGoogleExistingToken,
  defaultResolveLinearExistingToken,
  defaultStartGoogleOAuth
} from './context-connector-resolvers'
import {
  verifyGitHubToken,
  verifyGmailToken,
  verifyLinearToken,
  verifySlackToken,
  type FetchLike
} from './context-connector-verifiers'

export type ConnectConnectorInput = {
  connectorId: ContextConnectorId
  mode?: ContextConnectMode
  accessToken?: string
  refreshToken?: string
  accountId?: string
  accountLabel?: string
  nodePath?: string
  profileId?: string
  skipInitialSync?: boolean
}

export type ConnectConnectorDeps = {
  httpFetch?: FetchLike
  resolveGitHubCliToken?: () => Promise<string | null>
  resolveLinearExistingToken?: () => Promise<{ token: string; label?: string } | null>
  resolveGoogleExistingToken?: () => Promise<{
    accessToken: string
    refreshToken: string | null
    email: string
  } | null>
  isGoogleOAuthConfigured?: () => Promise<boolean>
  startGoogleOAuth?: () => Promise<{ flowId: string; authorizeUrl?: string } | null>
}

async function finalizeConnection(
  runtime: ContextAdapterRuntime,
  connectorId: ContextConnectorId,
  accountId: string,
  skipInitialSync: boolean
): Promise<ContextConnectConnectorResult> {
  let indexedCount: number | undefined
  let syncWarning: string | undefined

  if (!skipInitialSync) {
    try {
      const syncResult = await runtime.registry.syncAccount(connectorId, accountId)
      indexedCount = syncResult.indexedCount
    } catch (error) {
      syncWarning = error instanceof Error ? error.message : String(error)
    }
  }

  const connections = await runtime.registry.listConnections()
  const connection = connections.find(
    (entry) => entry.connectorId === connectorId && entry.accountId === accountId
  )
  if (!connection) {
    throw new Error(`Connected ${String(connectorId)} account "${accountId}" could not be loaded.`)
  }
  return {
    status: 'connected',
    connection: sanitizeConnectionSummary(connection),
    ...(indexedCount !== undefined ? { indexedCount } : {}),
    ...(syncWarning ? { syncWarning } : {})
  }
}

function sanitizeConnectionSummary(summary: ContextConnectionSummary): ContextConnectionSummary {
  return {
    connectorId: summary.connectorId,
    displayName: summary.displayName,
    accountId: summary.accountId,
    accountLabel: summary.accountLabel,
    status: summary.status,
    capabilities: { ...summary.capabilities },
    ...(summary.indexedItemCount !== undefined
      ? { indexedItemCount: summary.indexedItemCount }
      : {}),
    ...(summary.lastSyncedAt !== undefined ? { lastSyncedAt: summary.lastSyncedAt } : {}),
    ...(summary.lastError !== undefined ? { lastError: summary.lastError } : {})
  }
}

export async function connectContextConnector(
  runtime: ContextAdapterRuntime,
  input: ConnectConnectorInput,
  deps: ConnectConnectorDeps = {}
): Promise<ContextConnectConnectorResult> {
  const mode: ContextConnectMode = input.mode ?? 'auto'
  const skipInitialSync = input.skipInitialSync === true
  const explicitToken = input.accessToken?.trim() ?? ''
  const explicitRefreshToken = input.refreshToken?.trim() || null
  const explicitAccountId = input.accountId?.trim() || undefined
  const explicitAccountLabel = input.accountLabel?.trim() || undefined

  switch (input.connectorId) {
    case 'timneh': {
      const status = await runtime.timnehAdapter.connect({
        profileId: input.profileId ?? explicitAccountId ?? 'default',
        ...(input.nodePath ? { nodePath: input.nodePath } : {}),
        ...(explicitAccountLabel ? { accountLabel: explicitAccountLabel } : {})
      })
      if (status.status !== 'connected') {
        if (mode === 'auto' && !input.nodePath) {
          return {
            status: 'needs_credentials',
            connectorId: 'timneh',
            oauthAvailable: false,
            reason:
              'Local Timneh CLI or ~/.timneh directory was not found. Enter a custom node path or endpoint.'
          }
        }
        throw new Error(
          status.lastError ?? 'Timneh node path or endpoint is invalid or not reachable.'
        )
      }
      return finalizeConnection(runtime, 'timneh', status.accountId, skipInitialSync)
    }

    case 'github': {
      const resolveCli = deps.resolveGitHubCliToken ?? defaultResolveGitHubCliToken
      const token = explicitToken || (mode === 'auto' ? ((await resolveCli()) ?? '') : '')
      if (!token) {
        if (mode === 'auto') {
          return {
            status: 'needs_credentials',
            connectorId: 'github',
            oauthAvailable: false,
            reason:
              'No authenticated GitHub CLI session found. Enter a GitHub personal access token.'
          }
        }
        throw new Error('GitHub personal access token is required.')
      }
      const identity = await verifyGitHubToken(token, deps.httpFetch)
      const accountId = explicitAccountId ?? identity.accountId
      const accountLabel = explicitAccountLabel ?? identity.accountLabel
      await runtime.githubAdapter.connect({ accountId, accountLabel, accessToken: token })
      return finalizeConnection(runtime, 'github', accountId, skipInitialSync)
    }

    case 'linear': {
      const resolveExisting = deps.resolveLinearExistingToken ?? defaultResolveLinearExistingToken
      const existing = !explicitToken && mode === 'auto' ? await resolveExisting() : null
      const token = explicitToken || existing?.token || ''
      if (!token) {
        if (mode === 'auto') {
          return {
            status: 'needs_credentials',
            connectorId: 'linear',
            oauthAvailable: false,
            reason: 'No existing Linear connection found. Enter a Linear API key.'
          }
        }
        throw new Error('Linear API key is required.')
      }
      const identity = await verifyLinearToken(token, deps.httpFetch)
      const accountId = explicitAccountId ?? identity.accountId
      const accountLabel = explicitAccountLabel ?? existing?.label ?? identity.accountLabel
      await runtime.linearAdapter.connect({ accountId, accountLabel, accessToken: token })
      return finalizeConnection(runtime, 'linear', accountId, skipInitialSync)
    }

    case 'gmail': {
      const resolveExisting = deps.resolveGoogleExistingToken ?? defaultResolveGoogleExistingToken
      const checkOAuth = deps.isGoogleOAuthConfigured ?? defaultIsGoogleOAuthConfigured
      const startOAuth = deps.startGoogleOAuth ?? defaultStartGoogleOAuth

      if (mode === 'oauth' && !explicitToken) {
        const started = await startOAuth()
        if (!started) {
          throw new Error(
            'Google OAuth client is not configured on this host. Enter a Gmail OAuth access token instead.'
          )
        }
        return {
          status: 'oauth_started',
          connectorId: 'gmail',
          flowId: started.flowId,
          ...(started.authorizeUrl ? { authorizeUrl: started.authorizeUrl } : {}),
          reason:
            'Complete Google sign-in in your browser, then click Connect again to finish linking Gmail.'
        }
      }

      const existing = !explicitToken && mode === 'auto' ? await resolveExisting() : null
      const token = explicitToken || existing?.accessToken || ''
      const refreshToken = explicitRefreshToken ?? existing?.refreshToken ?? null
      if (!token) {
        if (mode === 'auto') {
          const oauthAvailable = await checkOAuth()
          return {
            status: 'needs_credentials',
            connectorId: 'gmail',
            oauthAvailable,
            reason: oauthAvailable
              ? 'Sign in with Google or enter a Gmail OAuth access token.'
              : 'Enter a Gmail OAuth access token to connect.'
          }
        }
        throw new Error('Gmail OAuth access token is required.')
      }
      const identity = await verifyGmailToken(token, deps.httpFetch)
      const accountId = explicitAccountId ?? existing?.email ?? identity.accountId
      const accountLabel = explicitAccountLabel ?? existing?.email ?? identity.accountLabel
      await runtime.gmailAdapter.connect({
        accountId,
        accountLabel,
        accessToken: token,
        refreshToken
      })
      return finalizeConnection(runtime, 'gmail', accountId, skipInitialSync)
    }

    case 'slack': {
      if (!explicitToken) {
        if (mode === 'auto') {
          return {
            status: 'needs_credentials',
            connectorId: 'slack',
            oauthAvailable: false,
            reason: 'Enter a Slack user or bot OAuth token (xoxp-... or xoxb-...).'
          }
        }
        throw new Error('Slack OAuth token is required.')
      }
      const identity = await verifySlackToken(explicitToken, deps.httpFetch)
      const accountId = explicitAccountId ?? identity.accountId
      const accountLabel = explicitAccountLabel ?? identity.accountLabel
      await runtime.slackAdapter.connect({ accountId, accountLabel, accessToken: explicitToken })
      return finalizeConnection(runtime, 'slack', accountId, skipInitialSync)
    }

    // Calendar and Drive do not support manual credential enrollment.
    case 'google_calendar':
    case 'google_drive':
      break
  }
  throw new Error(`Unsupported context connector: ${String(input.connectorId)}`)
}
