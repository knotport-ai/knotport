import type { LinearWorkspace } from '../../shared/linear/workspace-types'
import { clearToken, loadCredential } from '../linear/accounts/linear-token-store'
import { getWorkspaceState } from '../linear/accounts/linear-workspace-registry'
import { sameAccount, type HostCredentialResolver } from './host-credential-resolver'

export type LinearHostDeps = {
  readWorkspaces: () => Promise<{
    activeWorkspaceId: string | null
    workspaces: readonly LinearWorkspace[]
  }>
  credential: typeof loadCredential
  saveKey: (apiKey: string) => Promise<LinearWorkspace>
  forget: (workspaceId: string) => Promise<void>
}

const defaultDeps: LinearHostDeps = {
  readWorkspaces: getWorkspaceState,
  credential: loadCredential,
  saveKey: async (apiKey) => {
    // The account client loads Linear's SDK, which only this path needs.
    const { connect } = await import('../linear/accounts/linear-account-client.js')
    const saved = await connect(apiKey)
    if (!saved.ok) {
      throw new Error(saved.error)
    }
    return saved.workspace
  },
  forget: clearToken
}

/** The id the vault gave a Linear account, kept so indexed items and grants still match. */
function accountIdOf(workspace: LinearWorkspace): string {
  return workspace.organizationUrlKey?.trim() || workspace.email?.trim() || workspace.id
}

/** Each connected workspace by the id grants name and the one Linear's methods take, active first. */
export async function linearHostAccounts(): Promise<{ id: string; argument: string }[]> {
  const { activeWorkspaceId, workspaces } = await getWorkspaceState()
  return workspaces
    .map((workspace) => ({ id: accountIdOf(workspace), argument: workspace.id }))
    .sort(
      (a, b) => Number(b.argument === activeWorkspaceId) - Number(a.argument === activeWorkspaceId)
    )
}

/** The account ids a Linear sign-out ends: one workspace's, or every one's. */
export async function linearAccountIds(workspaceId?: string): Promise<string[]> {
  return (await getWorkspaceState()).workspaces
    .filter((workspace) => workspaceId === undefined || workspace.id === workspaceId)
    .map(accountIdOf)
}

export function linearHostCredentials(
  overrides: Partial<LinearHostDeps> = {}
): HostCredentialResolver {
  const deps = { ...defaultDeps, ...overrides }
  const workspaces = async (): Promise<readonly LinearWorkspace[]> => {
    const state = await deps.readWorkspaces()
    const isActive = (workspace: LinearWorkspace) => workspace.id === state.activeWorkspaceId
    return [...state.workspaces].sort((a, b) => Number(isActive(b)) - Number(isActive(a)))
  }
  const workspaceOf = async (accountId: string): Promise<LinearWorkspace> => {
    const found = (await workspaces()).find((entry) => sameAccount(accountIdOf(entry), accountId))
    if (!found) {
      throw new Error(`Linear workspace "${accountId}" is not connected on this computer.`)
    }
    return found
  }
  const resolve: HostCredentialResolver['resolve'] = async (accountId, options) => {
    const credential = await deps.credential((await workspaceOf(accountId)).id)
    if (!credential) {
      throw new Error(
        `Linear's sign-in for "${accountId}" can't be read. Reconnect it in Knotport.`
      )
    }
    if ('apiKey' in credential) {
      return credential.apiKey
    }
    const renewed = options?.force ? await credential.reauthorize() : null
    return renewed?.replace(/^Bearer /, '') ?? credential.accessToken
  }
  return {
    listAccounts: async () =>
      (await workspaces()).map((workspace) => ({
        accountId: accountIdOf(workspace),
        accountLabel: workspace.organizationName,
        status: 'connected' as const
      })),
    resolve,
    disconnect: async (accountId, { revoke }) => {
      if (revoke) {
        throw new Error("Revoke Knotport's access in Linear, under Settings > Security & access.")
      }
      await deps.forget((await workspaceOf(accountId)).id)
    },
    // Only a `lin_api_` key can be typed; anything else came from Connect Linear's login.
    isCopy: async (accountId, record) =>
      !record.accessToken?.startsWith('lin_api_') ||
      (await resolve(accountId).catch(() => null)) === record.accessToken,
    connect: async (token) => accountIdOf(await deps.saveKey(token))
  }
}
