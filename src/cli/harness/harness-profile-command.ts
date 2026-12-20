// `knotport harness profile`: resolves the harness profile a worker on this agent and model would
// get, and shows every source the resolution read along with the active profile knobs.

import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import { isNativeChatAgent } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { HarnessLiveModelCatalog } from '../../shared/harness/harness-model-capabilities'
import {
  HARNESS_PROFILE_KNOBS,
  resolveHarnessProfile,
  type HarnessProfileKnobs,
  type HarnessProfileResolution
} from '../../shared/harness/harness-profile'
import type { HarnessProfileCatalogOrigin } from '../../shared/harness/harness-profile-catalog'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { parseCliAgent } from '../agents/agent-launch-request'
import { readAgentLiveModelCatalog } from '../agents/agent-models'
import { readInstalledAgents } from '../agents/installed-agents'
import {
  harnessProfileCachePath,
  loadHarnessProfileCatalog,
  type HarnessCatalogRefreshOutcome
} from './harness-profile-catalog-cache'
import { readHarnessProfileFlag } from './harness-profile-flags'

type LiveCatalogStatus = {
  status: 'listed' | 'skipped' | 'unavailable'
  agent: string | null
  origin?: HarnessLiveModelCatalog['origin']
  fetchedAt?: string
  why?: string
}

export type HarnessProfileCommandResult = HarnessProfileResolution & {
  knobs: HarnessProfileKnobs
  /** True when active profile knobs govern runtime behavior. */
  applied: boolean
  sources: {
    catalog: {
      origin: HarnessProfileCatalogOrigin
      updatedAt: string | null
      stale: boolean
      refresh: HarnessCatalogRefreshOutcome
      url: string | null
      error?: string
    }
    liveCatalog: LiveCatalogStatus
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function defaultAgent(ctx: HandlerContext): Promise<TuiAgent | null> {
  try {
    const { result } = await readInstalledAgents(ctx.client)
    const chosen = result.settings?.defaultTuiAgent
    return chosen && chosen !== 'blank' && result.agents.includes(chosen) ? chosen : null
  } catch {
    return null
  }
}

async function readLiveCatalog(
  ctx: HandlerContext,
  agent: TuiAgent | null
): Promise<{ catalog: HarnessLiveModelCatalog | null; status: LiveCatalogStatus }> {
  if (!agent) {
    return {
      catalog: null,
      status: { status: 'unavailable', agent, why: 'No agent was named and none is the default.' }
    }
  }
  if (!isNativeChatAgent(agent)) {
    return {
      catalog: null,
      status: { status: 'unavailable', agent, why: `The host lists no models for ${agent}.` }
    }
  }
  try {
    const { result } = await readAgentLiveModelCatalog(ctx, agent)
    const catalog: HarnessLiveModelCatalog = {
      agent,
      origin: result.origin,
      fetchedAt: result.fetchedAt,
      models: result.models
    }
    return {
      catalog,
      status: {
        status: 'listed',
        agent,
        origin: result.origin,
        fetchedAt: new Date(result.fetchedAt).toISOString()
      }
    }
  } catch (error) {
    // Offline, signed out or an older host: the resolution falls through to the next source.
    return { catalog: null, status: { status: 'unavailable', agent, why: errorMessage(error) } }
  }
}

function formatResult(result: HarnessProfileCommandResult): string {
  const { catalog, liveCatalog } = result.sources
  return [
    `Profile: ${result.profile}`,
    `Reason: ${result.reason}`,
    `Agent: ${result.agent ?? '(none)'}`,
    `Model: ${result.model ?? '(none)'}`,
    `Source: ${result.catalogSource}${result.catalogUpdatedAt ? ` (updated ${result.catalogUpdatedAt})` : ''}`,
    `Why: ${result.detail}`,
    `Live listing: ${liveCatalog.status}${liveCatalog.why ? ` (${liveCatalog.why})` : ''}`,
    `Catalog: ${catalog.origin}${catalog.updatedAt ? ` (checked ${catalog.updatedAt})` : ''}, refresh ${catalog.refresh}${catalog.error ? ` (${catalog.error})` : ''}`,
    'Applied: yes; active profile knobs govern prompts, nesting depth, tool output limits, meter cadence, budgets, pacing, effort and verification retries.'
  ].join('\n')
}

export const HARNESS_PROFILE_HANDLERS: Record<string, CommandHandler> = {
  'harness profile': async (ctx) => {
    const { flags, client, json } = ctx
    const explicitProfile = readHarnessProfileFlag(flags)
    const agentFlag = getOptionalStringFlag(flags, 'agent')
    const model = getOptionalStringFlag(flags, 'model') ?? null
    const loaded = await loadHarnessProfileCatalog({
      cachePath: harnessProfileCachePath(client.userDataPath),
      force: flags.has('refresh')
    })
    const agent = agentFlag
      ? parseCliAgent(agentFlag)
      : explicitProfile
        ? null
        : await defaultAgent(ctx)
    // An explicit profile wins outright, so it never waits on a provider listing.
    const live = explicitProfile
      ? {
          catalog: null,
          status: { status: 'skipped' as const, agent, why: '--harness-profile was passed.' }
        }
      : await readLiveCatalog(ctx, agent)
    const resolution = resolveHarnessProfile({
      explicitProfile,
      agent,
      model,
      catalog: loaded.snapshot,
      liveCatalog: live.catalog
    })
    const result: HarnessProfileCommandResult = {
      ...resolution,
      knobs: HARNESS_PROFILE_KNOBS[resolution.profile],
      applied: true,
      sources: {
        catalog: {
          origin: loaded.snapshot.origin,
          updatedAt: loaded.snapshot.updatedAt,
          stale: loaded.snapshot.stale === true,
          refresh: loaded.refresh.outcome,
          url: loaded.refresh.url,
          ...(loaded.refresh.error ? { error: loaded.refresh.error } : {})
        },
        liveCatalog: live.status
      }
    }
    printResult(
      { id: 'local', ok: true, result, _meta: { runtimeId: 'local' } },
      json,
      formatResult
    )
  }
}
