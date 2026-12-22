import { isAppleSource } from '../../shared/bots/apple-events'
import type {
  HubAttachAnswer,
  HubDetachAnswer,
  HubSkippedGroup
} from '../../shared/mcp-hub/hub-client-views'
import { EXTERNAL_CLIENT_TRANSPORTS } from '../../shared/mcp-hub/hub-clients'
import { hubToolGroupName, type HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import {
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag,
  invalidFlagValueError
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { hubGroupFlag } from './mcp-hub-groups'
import { ownerConfirms, ownerConfirmsWidening } from './mcp-owner-confirm'
import { projectFileWarning } from './mcp-project-file-warning'

const names = (groups: readonly HubToolGroup[]): string =>
  groups.map(hubToolGroupName).join(', ') || 'nothing yet'

const skippedLine = (answer: HubAttachAnswer, { group, to }: HubSkippedGroup): string =>
  `Skipped ${hubToolGroupName(group)}: ${answer.label} already has its own "${to.name}". Run knotport mcp manage ${answer.clientId ?? answer.agent} ${group} to serve it through Knotport instead.`

function planText(answer: HubAttachAnswer): string {
  return [
    `Adds one entry, "${answer.entryName}", to ${answer.file}:`,
    JSON.stringify(answer.entry, null, 2),
    `Offers ${names(answer.offered)}. It asks you before each write.`,
    ...answer.skipped.map((skipped) => skippedLine(answer, skipped))
  ].join('\n')
}

function attachText(answer: HubAttachAnswer): string {
  switch (answer.status) {
    case 'planned':
      return `${planText(answer)}\nNothing was changed.`
    case 'already_attached':
      return `${answer.label} is already attached as ${answer.clientId}, in ${answer.file}. Nothing was changed.`
    case 'rotated':
      return `${answer.label} has a new token in ${answer.file}. Restart it to use it.`
    case 'attached':
      return [
        `Attached ${answer.label} as ${answer.clientId}. Its one entry, "${answer.entryName}", is in ${answer.file}.`,
        `Offers ${names(answer.offered)}. It asks you before each write.`,
        ...answer.skipped.map((skipped) => skippedLine(answer, skipped)),
        `Restart ${answer.label} to load it.`
      ].join('\n')
  }
}

function detachText({ label, file, entry, keptGrants }: HubDetachAnswer): string {
  const ended = `${label} can no longer use Knotport.${keptGrants ? ' Its choices are kept for the next attach.' : ''}`
  switch (entry) {
    case 'removed':
      return `${ended} Its entry is out of ${file}.`
    case 'absent':
      return `${ended} It had no entry left to remove.`
    case 'edited':
      return `${ended} You changed its entry in ${file}; remove it yourself or run detach --force.`
    case 'unreadable':
      return `${ended} ${file} can't be read, so its entry was left there; remove it yourself.`
  }
}

function transportFlag(flags: Map<string, string | boolean>) {
  const given = getOptionalStringFlag(flags, 'transport') ?? 'stdio'
  const transport = EXTERNAL_CLIENT_TRANSPORTS.find((known) => known === given)
  if (!transport) {
    throw invalidFlagValueError(
      `Unknown --transport "${given}". Use stdio or http.`,
      EXTERNAL_CLIENT_TRANSPORTS
    )
  }
  return transport
}

function projectFlag(flags: Map<string, string | boolean>, cwd: string): string | undefined {
  const scope = getOptionalStringFlag(flags, 'scope') ?? 'user'
  if (scope !== 'user' && scope !== 'project') {
    throw invalidFlagValueError(`Unknown --scope "${scope}". Use user or project.`, [
      'user',
      'project'
    ])
  }
  return scope === 'project' ? cwd : undefined
}

export const MCP_ATTACH_HANDLERS: Record<string, CommandHandler> = {
  'mcp attach': async ({ client, flags, cwd, json }) => {
    const label = getOptionalStringFlag(flags, 'label')
    const projectPath = projectFlag(flags, cwd)
    const manage = getRepeatedStringFlag(flags, 'manage').map(hubGroupFlag)
    const params = {
      agent: getRequiredStringFlag(flags, 'agent'),
      transport: transportFlag(flags),
      ...(projectPath ? { projectPath } : {}),
      ...(label ? { label } : {}),
      manage,
      rotate: flags.get('rotate') === true
    }
    const attach = (dryRun: boolean) =>
      client.call<HubAttachAnswer>('mcpHub.clients.attach', { ...params, dryRun })
    const dryRun = flags.get('dry-run') === true
    const planned = await attach(true)
    if (projectPath) {
      // On stderr, so --json output stays one document.
      console.error(await projectFileWarning(projectPath, planned.result.file))
    }
    // Apple access starts off, so a detached agent is offered it only from choices kept for it.
    const regainsApple = !planned.result.clientId && planned.result.offered.some(isAppleSource)
    const confirms = regainsApple ? ownerConfirmsWidening : ownerConfirms
    const nothingToAsk = planned.result.status === 'already_attached'
    if (
      !dryRun &&
      !nothingToAsk &&
      !(await confirms(flags, json, `${planText(planned.result)}\nAttach?`))
    ) {
      return
    }
    printResult(dryRun || nothingToAsk ? planned : await attach(false), json, attachText)
  },
  'mcp detach': async ({ client, flags, json }) => {
    const response = await client.call<HubDetachAnswer>('mcpHub.clients.detach', {
      client: getRequiredStringFlag(flags, 'client'),
      keepGrants: flags.get('keep-grants') === true,
      force: flags.get('force') === true
    })
    printResult(response, json, detachText)
  }
}
