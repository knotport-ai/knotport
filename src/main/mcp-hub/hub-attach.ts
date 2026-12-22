// Attaching an agent: one client of its own, its starting grants, and one entry in the agent's own MCP
// file. Everything else in the file is the user's, their servers named "knotport" included.
import { agentPermissionSettingsSourceName } from '../../shared/agent-launch/permissions/agent-permission-settings-source'
import type { ExternalClientTransport, HubYields } from '../../shared/mcp-hub/hub-clients'
import type { HubAttachAnswer, HubClientEntry } from '../../shared/mcp-hub/hub-client-views'
import {
  EXTERNAL_CLIENT_DEFAULT_MODES,
  HUB_CLIENT_TOKEN_PREFIX,
  HUB_SERVER_NAME
} from '../../shared/mcp-hub/hub-defaults'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import type { ConnectorPolicyStore } from '../context-adapters/connector-policy-store'
import {
  putClientDefault,
  seedExternalClientGrants
} from '../context-adapters/external-client-grants'
import { readAgentConfigText } from '../mcp-servers/agent-configs/agent-config-file-write'
import type {
  AgentMcpConfigLocation,
  McpConfigAgent
} from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import {
  mcpAgentFileEntryName,
  mcpHubFileEntry
} from '../mcp-servers/agent-files/mcp-agent-file-entry'
import {
  mcpAgentFileServerNames,
  mcpAgentFileValue
} from '../mcp-servers/agent-files/mcp-agent-file-text'
import { agentOwnMcpConfig } from '../mcp-servers/agent-own-mcp-server-names'
import { mintHubToken, type ExternalClient } from './external-client-store'
import { mcpConfigAgent, scanHubCollisions, yieldsFrom } from './hub-collision-scan'
import {
  hubEntryState,
  withHubEntry,
  withoutHubEntry,
  type HubConfigEntry
} from './hub-config-entry'
import {
  editHubFile,
  HubAttachRefusal,
  hubConfigLocation,
  hubFileEdit,
  type HubFiles
} from './hub-config-file'

const HIDDEN_TOKEN = `${HUB_CLIENT_TOKEN_PREFIX}…`

export type HubAttachDeps = HubFiles & {
  store: ConnectorPolicyStore
  /** This app's CLI by absolute path; null when it can't be found. */
  launcher: string | null
  /** Starts listening for HTTP clients and says where. */
  hubUrl: () => Promise<string>
  /** The groups this host has something to offer in. */
  availableGroups: () => Promise<HubToolGroup[]>
}

export type HubAttachRequest = {
  agent: McpConfigAgent
  transport: ExternalClientTransport
  /** The repo whose shared file gets the entry; absent for the agent's own user file. */
  projectPath?: string
  label?: string
  /** Groups to serve although the agent has its own way to them. */
  manage?: readonly HubToolGroup[]
  dryRun?: boolean
  rotate?: boolean
}

export class HubAttach {
  constructor(private readonly deps: HubAttachDeps) {}

  private get clients() {
    return this.deps.store.indexDb.externalClients
  }

  private async entryFor(
    client: { id: string; token: string },
    transport: ExternalClientTransport
  ): Promise<HubConfigEntry> {
    if (transport === 'http') {
      return {
        url: await this.deps.hubUrl(),
        headers: { Authorization: `Bearer ${client.token}` }
      }
    }
    const { launcher, userDataPath, context } = this.deps
    if (launcher === null) {
      throw new HubAttachRefusal(
        "Knotport's command line tool wasn't found, so nothing was changed."
      )
    }
    return mcpHubFileEntry({ userDataPath, launcher }, client, context.platform)
  }

  /** What Knotport put in an attached agent's file, its token left out. */
  async entryOf(client: ExternalClient): Promise<HubClientEntry> {
    const agent = mcpConfigAgent(client.agent)
    if (!agent) {
      throw new HubAttachRefusal(`Knotport doesn't know the file of "${client.agent}".`)
    }
    const entry = await this.entryFor({ id: client.id, token: HIDDEN_TOKEN }, client.transport)
    return {
      file: client.configPath,
      entryName: client.entryName,
      entry: mcpAgentFileValue(agent, entry)
    }
  }

  private async nameFor(
    location: AgentMcpConfigLocation,
    projectPath: string | undefined,
    current: string | null
  ): Promise<string> {
    const { names } = await agentOwnMcpConfig(
      location.agent,
      this.deps.context.env,
      projectPath ?? null
    )
    const inFile =
      current === null
        ? null
        : mcpAgentFileServerNames(hubFileEdit(location, this.deps.userDataPath), current)
    const taken = new Set([...names, ...(inFile ?? [])])
    const name = [
      HUB_SERVER_NAME,
      mcpAgentFileEntryName(HUB_SERVER_NAME, this.deps.userDataPath)
    ].find((candidate) => !taken.has(candidate))
    if (!name) {
      throw new HubAttachRefusal(
        `${location.path} already has servers with both names Knotport would use, so nothing was changed.`
      )
    }
    return name
  }

  async attach(request: HubAttachRequest): Promise<HubAttachAnswer> {
    const { agent, projectPath } = request
    const location = await hubConfigLocation(request, this.deps.context)
    const edit = hubFileEdit(location, this.deps.userDataPath)
    const current = await readAgentConfigText(location.path)
    const attached = this.clients
      .list()
      .find((client) => client.agent === agent && client.configPath === location.path)
    const state = attached?.entryName
      ? hubEntryState(edit, current, attached.entryName, attached.entryProof)
      : 'absent'
    if (state === 'edited') {
      throw new HubAttachRefusal(
        `You changed Knotport's entry in ${location.path}, so it was left as it is. Run knotport mcp detach ${agent} --force, then attach again.`
      )
    }
    // An agent attached before gets its earlier choices back when they were kept.
    const known =
      attached ??
      this.clients
        .listRevoked()
        .find(
          (client) =>
            client.agent === agent &&
            client.configPath === location.path &&
            this.deps.store.indexDb.grants.isSeeded(externalClientPrincipalKey(client.id))
        )
    const label = request.label ?? known?.label ?? agentPermissionSettingsSourceName(agent)
    const groups = await this.deps.availableGroups()
    const yields = await this.yieldsFor(request, known)
    const isOn = (group: HubToolGroup): boolean => {
      const grant =
        known && !request.manage?.includes(group)
          ? this.deps.store.indexDb.grants.find(externalClientPrincipalKey(known.id), group)
          : undefined
      return (grant?.mode ?? EXTERNAL_CLIENT_DEFAULT_MODES[group]) !== 'off'
    }
    const answer = (
      status: HubAttachAnswer['status'],
      entryName: string,
      entry: HubConfigEntry,
      clientId?: string
    ): HubAttachAnswer => ({
      status,
      agent,
      label,
      ...(clientId ? { clientId } : {}),
      file: location.path,
      entryName,
      entry: mcpAgentFileValue(agent, entry),
      offered: groups.filter((group) => (!yields[group] || yields[group].managed) && isOn(group)),
      skipped: groups.flatMap((group) => {
        const own = yields[group]
        return own && !own.managed ? [{ group, to: own.to }] : []
      })
    })

    if (attached?.entryName && state === 'own' && !request.rotate) {
      const shown = await this.entryFor(
        { id: attached.id, token: HIDDEN_TOKEN },
        attached.transport
      )
      return answer('already_attached', attached.entryName, shown, attached.id)
    }
    const keeps = attached?.entryName && state === 'own' ? attached.entryName : null
    const entryName = keeps ?? (await this.nameFor(location, projectPath, current))
    const transport = keeps && attached ? attached.transport : request.transport
    const shownEntry = await this.entryFor(
      { id: known?.id ?? 'ext_…', token: HIDDEN_TOKEN },
      transport
    )
    if (withHubEntry(edit, keeps ? null : current, entryName, shownEntry) === null) {
      throw new HubAttachRefusal(
        `${location.path} can't be read as ${location.format.toUpperCase()}, so it was left as it is.`
      )
    }
    if (request.dryRun) {
      return answer('planned', entryName, shownEntry, attached?.id)
    }

    const client =
      known ?? this.clients.create({ agent, label, transport, configPath: location.path }).client
    const token = mintHubToken(client.id)
    const entry = await this.entryFor({ id: client.id, token }, transport)
    const { grants } = this.deps.store.indexDb
    if (!known) {
      seedExternalClientGrants(grants, client.id, groups, yields)
    }
    const undo = known
      ? this.clients.snapshot(known.id)
      : () => {
          this.clients.forget(client.id)
          grants.remove(externalClientPrincipalKey(client.id))
        }
    try {
      await editHubFile(location, this.deps.userDataPath, (text) => {
        const without =
          keeps && text !== null ? withoutHubEntry(edit, text, keeps, client.entryProof) : text
        const next = without === undefined ? null : withHubEntry(edit, without, entryName, entry)
        if (!next) {
          throw new HubAttachRefusal(
            `${location.path} changed and can't hold Knotport's entry, so it was left as it is.`
          )
        }
        // Saved before the file is written: a token in the file is then always one Knotport knows,
        // even when the app stops in between.
        const { proof } = next
        grants.transact(() => {
          this.clients.setEntry(client.id, {
            configPath: location.path,
            entryName,
            transport,
            proof
          })
          this.clients.setToken(client.id, token)
          this.clients.setLabel(client.id, label)
          this.clients.setYields(client.id, yields)
        })
        return next.text
      })
    } catch (error) {
      undo()
      throw error
    }
    if (known) {
      for (const group of request.manage ?? []) {
        putClientDefault(grants, client.id, group, yields[group])
      }
    }
    return answer(keeps ? 'rotated' : 'attached', entryName, shownEntry, client.id)
  }

  private async yieldsFor(
    { agent, projectPath, manage = [] }: HubAttachRequest,
    known: ExternalClient | undefined
  ): Promise<HubYields> {
    const found = await scanHubCollisions(agent, this.deps.context, projectPath ?? null)
    const yields = yieldsFrom(found, known?.yields ?? {})
    for (const group of manage) {
      const own = yields[group]
      if (own) {
        yields[group] = { ...own, managed: true }
      }
    }
    return yields
  }
}
