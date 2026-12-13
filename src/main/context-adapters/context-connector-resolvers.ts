import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import { googleAccessToken } from '../google/google-account-tokens'
import { resolveGoogleConnect } from '../google/google-connect-slot'
import {
  listGoogleAccounts,
  resolveGoogleClient,
  type GoogleAccountRecord
} from '../google/google-credential-store'
import { loadCredential as loadLinearCredential } from '../linear/accounts/linear-token-store'
import { getWorkspaceState as getLinearWorkspaceState } from '../linear/accounts/linear-workspace-registry'

export async function defaultResolveGitHubCliToken(): Promise<string | null> {
  const envToken = (process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '').trim()
  if (envToken) {
    return envToken
  }
  try {
    const { stdout } = await ghExecFileAsync(['auth', 'token'], {
      timeout: 8_000,
      idempotent: true
    })
    const token = stdout.trim()
    return token.length > 0 ? token : null
  } catch {
    return null
  }
}

export async function defaultResolveLinearExistingToken(): Promise<{
  token: string
  label?: string
} | null> {
  try {
    const state = await getLinearWorkspaceState()
    const candidateId = state.activeWorkspaceId ?? state.workspaces[0]?.id
    if (!candidateId) {
      return null
    }
    const credential = await loadLinearCredential(candidateId)
    if (!credential) {
      return null
    }
    const token = 'apiKey' in credential ? credential.apiKey : credential.accessToken
    if (!token.trim()) {
      return null
    }
    const workspace = state.workspaces.find((ws) => ws.id === candidateId)
    return { token: token.trim(), label: workspace?.organizationName }
  } catch {
    return null
  }
}

export async function defaultResolveGoogleExistingToken(): Promise<{
  accessToken: string
  refreshToken: string | null
  email: string
} | null> {
  try {
    const accounts = await listGoogleAccounts()
    const connected = accounts.find(
      (entry): entry is { email: string; record: GoogleAccountRecord } =>
        'record' in entry && entry.record.status === 'connected'
    )
    if (!connected) {
      return null
    }
    const accessToken = await googleAccessToken(connected.email)
    return {
      accessToken,
      refreshToken: connected.record.refreshToken ?? null,
      email: connected.email
    }
  } catch {
    return null
  }
}

export async function defaultIsGoogleOAuthConfigured(): Promise<boolean> {
  try {
    return Boolean(await resolveGoogleClient())
  } catch {
    return false
  }
}

export async function defaultStartGoogleOAuth(): Promise<{
  flowId: string
  authorizeUrl?: string
} | null> {
  const connect = await resolveGoogleConnect()
  if (!connect || !(await connect.client())) {
    return null
  }
  const signIn = await connect.startSignIn('context-adapters:gmail', {
    services: ['gmail'],
    openBrowser: true
  })
  return {
    flowId: signIn.flowId,
    ...(signIn.prompt?.authorizeUrl ? { authorizeUrl: signIn.prompt.authorizeUrl } : {})
  }
}
