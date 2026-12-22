// The owner's side of the hub: which agents are attached, what each may do, and taking one away.
import { normalizeAllowedGitHubRepos } from '../../shared/context-adapters/permission-policy'
import type { BotConnectorPermissionMode } from '../../shared/context-adapters/types'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import type {
  HubClientGroupView,
  HubClientView,
  HubDetachAnswer,
  HubDoctorCheck
} from '../../shared/mcp-hub/hub-client-views'
import { hubGroupHasTools } from '../../shared/mcp-hub/hub-tool-catalog'
import {
  HUB_TOOL_GROUPS,
  hubToolGroupName,
  type HubToolGroup
} from '../../shared/mcp-hub/hub-tool-groups'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { putClientDefault } from '../context-adapters/external-client-grants'
import type { ConnectorPolicyStore } from '../context-adapters/connector-policy-store'
import type { ContextApprovalQueue } from '../context-adapters/context-approval-queue'
import type { ExternalClient } from './external-client-store'
import {
  currentHubEntryState,
  HubAttachRefusal,
  removeHubEntry,
  type HubFiles
} from './hub-config-file'
import { withGrantModeAudit } from './hub-grant-audit'
import type { HubAccount } from './hub-tool-call'

export type HubClientsAdminDeps = {
  store: ConnectorPolicyStore & { approvalQueue: ContextApprovalQueue }
  files: HubFiles
  /** Whether this app's CLI, which the entries start, can be found. */
  launcherFound: boolean
  accountsOf: (group: HubToolGroup) => Promise<readonly HubAccount[]>
  /** The groups the agent reaches its own way now, in no folder in particular. */
  yieldsOf: (client: ExternalClient) => Promise<HubYields>
  /** The hub's HTTP address while it listens. */
  httpUrl: () => string | null
}

export type HubGrantChange = {
  mode: BotConnectorPermissionMode
  allowedRepos?: readonly string[]
  accounts?: readonly string[]
  mcpServers?: readonly string[]
}

export class HubClientsAdmin {
  constructor(private readonly deps: HubClientsAdminDeps) {}

  private get clients() {
    return this.deps.store.indexDb.externalClients
  }

  private get grants() {
    return this.deps.store.indexDb.grants
  }

  /** The client an id, or an agent attached once, names. `left`: a removed one whose entry stayed. */
  find(named: string, left = false): ExternalClient {
    const among = (clients: readonly ExternalClient[]): ExternalClient | null => {
      const byId = clients.find((client) => client.id === named)
      const byAgent = clients.filter((client) => client.agent === named)
      if (!byId && byAgent.length > 1) {
        throw new HubAttachRefusal(
          `${named} is attached more than once. Name one of: ${byAgent.map(({ id }) => id).join(', ')}.`
        )
      }
      return byId ?? byAgent[0] ?? null
    }
    const found =
      among(this.clients.list()) ??
      (left ? among(this.clients.listRevoked().filter((client) => client.entryName)) : null)
    if (!found) {
      throw new HubAttachRefusal(`${named} isn't attached to Knotport.`)
    }
    return found
  }

  async view(client: ExternalClient): Promise<HubClientView> {
    const yields = await this.deps.yieldsOf(client)
    const rows = new Map(
      this.grants
        .list(externalClientPrincipalKey(client.id))
        .map((grant) => [String(grant.connectorId), grant])
    )
    const groups = HUB_TOOL_GROUPS.filter(hubGroupHasTools).map((group): HubClientGroupView => {
      const row = rows.get(group)
      const own = yields[group]
      return {
        group,
        mode: row?.mode ?? 'off',
        isDefault: row?.origin === 'baseline',
        ...(row?.allowedRepos ? { allowedRepos: row.allowedRepos } : {}),
        ...(row?.scope.accounts ? { accounts: row.scope.accounts } : {}),
        ...(row?.scope.mcpServers ? { mcpServers: row.scope.mcpServers } : {}),
        ...(own ? { own } : {})
      }
    })
    const { id, agent, label, transport, configPath, entryName, createdAt, lastSeenAt } = client
    return {
      id,
      agent,
      label,
      transport,
      file: configPath,
      entryName,
      createdAt,
      lastSeenAt,
      groups
    }
  }

  list(): Promise<HubClientView[]> {
    return Promise.all(this.clients.list().map((client) => this.view(client)))
  }

  rename(named: string, label: string): Promise<HubClientView> {
    const client = this.find(named)
    this.clients.setLabel(client.id, label)
    return this.view(this.find(client.id))
  }

  async setGrant(
    named: string,
    group: HubToolGroup,
    change: HubGrantChange
  ): Promise<HubClientView> {
    const client = this.find(named)
    const own = (await this.deps.yieldsOf(client))[group]
    if (change.mode !== 'off' && own && !own.managed) {
      throw new HubAttachRefusal(
        `${client.label} uses its own "${own.to.name}" for ${hubToolGroupName(group)}. Run knotport mcp manage ${client.id} ${group} first.`
      )
    }
    if (!hubGroupHasTools(group)) {
      throw new HubAttachRefusal(`Knotport has no ${hubToolGroupName(group)} tools for agents yet.`)
    }
    if (change.allowedRepos) {
      const bad = change.allowedRepos.find(
        (repo) => normalizeAllowedGitHubRepos([repo]).length === 0
      )
      if (bad !== undefined || group !== 'github') {
        throw new HubAttachRefusal(
          bad === undefined
            ? 'Only GitHub takes repositories.'
            : `"${bad.slice(0, 120)}" isn't a repository. Write it as owner/name.`
        )
      }
    }
    await this.assertAccounts(group, change.accounts)
    const { mode, ...options } = change
    withGrantModeAudit(this.deps.store.indexDb, client.id, group, (principalKey) =>
      this.grants.setOwnerMode(principalKey, group, mode, options)
    )
    return this.view(client)
  }

  private async assertAccounts(
    group: HubToolGroup,
    accounts: readonly string[] | undefined
  ): Promise<void> {
    if (!accounts || accounts.length === 0) {
      return
    }
    const known = (await this.deps.accountsOf(group)).map(({ id }) => id)
    const missing = accounts.find((account) => !known.includes(account))
    if (missing !== undefined) {
      throw new HubAttachRefusal(
        `"${missing.slice(0, 120)}" isn't signed in to ${hubToolGroupName(group)} here.${known.length > 0 ? ` Choose from: ${known.join(', ')}.` : ''}`
      )
    }
  }

  /** Serves a group the agent has its own way to, or leaves it to the agent again. */
  async setManaged(named: string, group: HubToolGroup, managed: boolean): Promise<HubClientView> {
    const client = this.find(named)
    const yields = await this.deps.yieldsOf(client)
    const own = yields[group]
    if (!own) {
      throw new HubAttachRefusal(
        `${client.label} has no server of its own for ${hubToolGroupName(group)}.`
      )
    }
    const next = { ...own, managed }
    this.clients.setYields(client.id, { ...yields, [group]: next })
    withGrantModeAudit(this.deps.store.indexDb, client.id, group, () =>
      putClientDefault(this.grants, client.id, group, next)
    )
    return this.view(this.find(client.id))
  }

  /** Ends the client's access first; its entry in the agent's file comes out after. */
  async detach(
    named: string,
    options: { keepGrants?: boolean; force?: boolean }
  ): Promise<HubDetachAnswer> {
    const client = this.find(named, true)
    const principalKey = externalClientPrincipalKey(client.id)
    this.clients.revoke(client.id)
    for (const request of this.deps.store.approvalQueue.listPendingApprovals({
      botId: principalKey
    })) {
      this.deps.store.approvalQueue.rejectWriteRequest({
        requestId: request.id,
        caller: { isOwner: true },
        reason: 'The agent was detached.'
      })
    }
    if (!options.keepGrants) {
      this.grants.remove(principalKey)
    }
    const entry = await removeHubEntry(client, this.deps.files, options.force === true)
    if (entry === 'removed' || entry === 'absent') {
      this.clients.setEntry(client.id, null)
    }
    return {
      clientId: client.id,
      label: client.label,
      file: client.configPath,
      entry,
      keptGrants: options.keepGrants === true
    }
  }

  /** What stands between an attached agent and its tools, as far as this computer can see. */
  async doctor(named?: string): Promise<HubDoctorCheck[]> {
    const clients = named === undefined ? this.clients.list() : [this.find(named)]
    const checks: HubDoctorCheck[] = [
      this.deps.launcherFound
        ? { ok: true, about: "Knotport's command line tool" }
        : {
            ok: false,
            about: "Knotport's command line tool",
            detail: 'It was not found, so agents cannot start their entry.'
          }
    ]
    if (clients.length === 0) {
      checks.push({
        ok: false,
        about: 'Agents',
        detail: 'None is attached. Run knotport mcp attach.'
      })
    }
    for (const client of clients) {
      checks.push(await this.entryCheck(client))
      if (client.transport === 'http') {
        const listening = this.deps.httpUrl() !== null
        checks.push({
          ok: listening,
          about: `${client.label}: address`,
          ...(listening ? {} : { detail: 'Knotport is not listening for it. Restart Knotport.' })
        })
      }
      for (const { group, mode, own } of (await this.view(client)).groups) {
        if (own && !own.managed) {
          checks.push({
            ok: true,
            about: `${client.label}: ${hubToolGroupName(group)}`,
            detail: `left to its own "${own.to.name}"`
          })
        } else if (mode !== 'off' && ACCOUNT_GROUPS.has(group)) {
          const signedIn = (await this.deps.accountsOf(group)).length > 0
          checks.push({
            ok: signedIn,
            about: `${client.label}: ${hubToolGroupName(group)}`,
            ...(signedIn ? {} : { detail: 'No account is signed in here.' })
          })
        }
      }
    }
    return checks
  }

  private async entryCheck(client: ExternalClient): Promise<HubDoctorCheck> {
    const about = `${client.label}: entry in ${client.configPath ?? 'its MCP file'}`
    switch (await currentHubEntryState(client, this.deps.files)) {
      case 'own':
        return { ok: true, about }
      case 'absent':
        return {
          ok: false,
          about,
          detail: `It is gone. Run knotport mcp attach ${client.agent}.`
        }
      case 'edited':
        return {
          ok: false,
          about,
          detail: 'It was changed since Knotport wrote it. Detach with --force, then attach again.'
        }
      case 'unreadable':
        return { ok: false, about, detail: "The file can't be read." }
    }
  }
}

/** The groups that act as an account signed in on this computer. */
const ACCOUNT_GROUPS: ReadonlySet<HubToolGroup> = new Set([
  'gmail',
  'google_calendar',
  'google_drive',
  'github',
  'linear'
])
