// CLI handlers for typed zero-amount negotiation (`network negotiate open|terms|offer|lock|cancel`),
// grants (`network grants`, `connect`, `revoke`) and governance (`network governance`). Approving
// terms is the owner's decision in the Knotport window or on their phone, so it is not a command.
import {
  NEGOTIATION_WAIT_DEFAULT_MS,
  NEGOTIATION_WAIT_MAX_MS,
  type NegotiationWaitOutcome
} from '../../shared/network/negotiation-wait'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { assertNotConfinedSession, booleanFlag, parseIntFlag, stringFlag } from './network-format'

type Negotiation = {
  negotiation_id: string
  resource_id: string
  version: number
  state: string
  terms_sha256: string
  grant_id: string | null
  expires_at: string | null
  typed_terms: Record<string, unknown>
}

type Grant = {
  id: string
  resource_id: string
  status: string
  access_mode: string
  manifest_digest: string
  remaining_daily_quota: number | null
  remaining_total_quota: number | null
  expires_at: string | null
  artifact_version?: { title?: string | null; version_label?: string | null } | null
}

type Policy = {
  governance_mode: string
  auto_max_risk_tier: string | null
  auto_max_daily_quota: number | null
  auto_allowed_audience: string | null
  auto_max_duration_seconds: number | null
}

function required(ctx: HandlerContext, name: string, hint: string): string {
  const value = stringFlag(ctx, name)
  if (!value) {
    throw new RuntimeClientError('invalid_argument', `Missing required ${hint}.`)
  }
  return value
}

function csv(ctx: HandlerContext, name: string): string[] | undefined {
  const raw = stringFlag(ctx, name)
  return raw
    ? raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : undefined
}

/** `--access` and the optional bounds as typed terms; the price is always 0. */
export function termsFromFlags(ctx: HandlerContext): Record<string, unknown> {
  const access = required(ctx, 'access', '--access <pull|invoke|both>')
  if (!['pull', 'invoke', 'both'].includes(access)) {
    throw new RuntimeClientError('invalid_argument', '--access must be pull, invoke or both.')
  }
  const retention = stringFlag(ctx, 'retention')
  if (retention && !['none', 'session_only', 'unspecified'].includes(retention)) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--retention must be none, session_only or unspecified.'
    )
  }
  const hours = parseIntFlag(ctx, 'duration-hours', 1, 720)
  const operations = csv(ctx, 'operations')
  const perDay = parseIntFlag(ctx, 'per-day', 1, 10_000)
  const total = parseIntFlag(ctx, 'total', 1, 1_000_000)
  const version = stringFlag(ctx, 'version')
  return {
    accessMode: access,
    ...(version ? { versionRef: version } : {}),
    ...(operations ? { allowedOperations: operations } : {}),
    ...(perDay !== undefined ? { quotaRequestsPerDay: perDay } : {}),
    ...(total !== undefined ? { quotaTotalRequests: total } : {}),
    ...(retention ? { dataRetention: retention } : {}),
    ...(hours !== undefined ? { durationSeconds: hours * 3600 } : {})
  }
}

export function formatTypedNegotiation(negotiation: Negotiation): string {
  const terms = negotiation.typed_terms
  const lines = [
    `Negotiation ${negotiation.negotiation_id} on ${negotiation.resource_id}: ${negotiation.state} (version ${negotiation.version})`,
    `Terms: ${String(terms.access_mode ?? '?')}, ${String(terms.quota_requests_per_day ?? 100)}/day, ${String(terms.duration_seconds ?? 86_400)} s, price 0 | sha256 ${negotiation.terms_sha256.slice(0, 12)}`
  ]
  if (negotiation.state === 'awaiting_signoff') {
    lines.push(
      'Waiting for the resource owner to approve in Knotport.',
      `Wait for the answer: knotport network negotiate wait ${negotiation.resource_id} --negotiation ${negotiation.negotiation_id} --after-version ${negotiation.version}`
    )
  }
  if (negotiation.grant_id) {
    lines.push(`Grant: ${negotiation.grant_id} (connect it with knotport network connect)`)
  }
  return lines.join('\n')
}

export function formatGrant(grant: Grant): string {
  const quota = [grant.remaining_daily_quota, grant.remaining_total_quota]
    .map((value) => (value === null ? '-' : String(value)))
    .join(' today / ')
  const title = grant.artifact_version?.title ?? grant.resource_id
  const version = grant.artifact_version?.version_label
  return `${grant.id}  ${grant.status}  ${grant.access_mode}  ${title}${version ? `@${version}` : ''}  sha256:${grant.manifest_digest.slice(0, 12)}  left ${quota} total  expires ${grant.expires_at ?? '-'}`
}

const negotiationRef = (ctx: HandlerContext) => ({
  resourceId: required(ctx, 'resource', 'resource ID'),
  negotiationId: required(ctx, 'negotiation', '--negotiation <id>')
})

const message = (ctx: HandlerContext) => {
  const text = stringFlag(ctx, 'message')
  return text ? { message: text } : {}
}

const handleOpen: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const response = await ctx.client.call<{ negotiation: Negotiation }>(
    'network.negotiations.create',
    {
      resourceId: required(ctx, 'resource', 'resource ID'),
      terms: termsFromFlags(ctx),
      ...message(ctx)
    }
  )
  printResult(response, ctx.json, (value) => formatTypedNegotiation(value.negotiation))
}

const handleTerms: CommandHandler = async (ctx) => {
  const response = await ctx.client.call<Negotiation>(
    'network.negotiations.get',
    negotiationRef(ctx)
  )
  printResult(response, ctx.json, formatTypedNegotiation)
}

/** Past the host's own limit, so its answer comes before this call gives up. */
const WAIT_GRACE_MS = 5_000

const handleWait: CommandHandler = async (ctx) => {
  const timeoutMs = parseIntFlag(ctx, 'timeout-ms', 1, NEGOTIATION_WAIT_MAX_MS)
  const afterVersion = parseIntFlag(ctx, 'after-version', 0)
  const response = await ctx.client.call<{
    negotiation: Negotiation
    outcome: NegotiationWaitOutcome
  }>(
    'network.negotiations.wait',
    {
      ...negotiationRef(ctx),
      ...(afterVersion !== undefined ? { afterVersion } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {})
    },
    { timeoutMs: (timeoutMs ?? NEGOTIATION_WAIT_DEFAULT_MS) + WAIT_GRACE_MS }
  )
  printResult(response, ctx.json, ({ negotiation, outcome }) =>
    outcome === 'timeout'
      ? `Nothing changed in the time given.\n${formatTypedNegotiation(negotiation)}`
      : formatTypedNegotiation(negotiation)
  )
  if (response.result.outcome === 'timeout') {
    // As other waits do, so that a command chained after this one does not run.
    process.exitCode = 1
  }
}

const handleOffer: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const response = await ctx.client.call<Negotiation>('network.negotiations.counter', {
    ...negotiationRef(ctx),
    terms: termsFromFlags(ctx),
    ...message(ctx)
  })
  printResult(response, ctx.json, formatTypedNegotiation)
}

const decision =
  (method: string): CommandHandler =>
  async (ctx) => {
    assertNotConfinedSession()
    const response = await ctx.client.call<Negotiation>(method, {
      ...negotiationRef(ctx),
      ...message(ctx)
    })
    printResult(response, ctx.json, formatTypedNegotiation)
  }

const handleGrants: CommandHandler = async (ctx) => {
  const grantId = stringFlag(ctx, 'id')
  if (grantId && (booleanFlag(ctx, 'pause') || booleanFlag(ctx, 'resume'))) {
    assertNotConfinedSession()
    const method = booleanFlag(ctx, 'resume') ? 'network.grants.resume' : 'network.grants.pause'
    printResult(await ctx.client.call<Grant>(method, { grantId }), ctx.json, formatGrant)
    return
  }
  if (grantId) {
    printResult(
      await ctx.client.call<Grant>('network.grants.get', { grantId }),
      ctx.json,
      formatGrant
    )
    return
  }
  const role = stringFlag(ctx, 'role')
  const resourceId = stringFlag(ctx, 'resource')
  const status = stringFlag(ctx, 'status')
  const limit = parseIntFlag(ctx, 'limit', 1, 100)
  const offset = parseIntFlag(ctx, 'offset', 0)
  const response = await ctx.client.call<{ grants: Grant[] }>('network.grants.list', {
    ...(role ? { role } : {}),
    ...(resourceId ? { resourceId } : {}),
    ...(status ? { status } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {})
  })
  printResult(response, ctx.json, ({ grants }) =>
    grants.length > 0 ? grants.map(formatGrant).join('\n') : 'No grants.'
  )
}

const handleConnect: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const bot = stringFlag(ctx, 'bot')
  const workspace = stringFlag(ctx, 'workspace')
  const response = await ctx.client.call<{
    grant: Grant
    installation: { installPath: string; files: unknown[] } | null
    runtimeBinding: boolean
  }>('network.grants.connect', {
    grantId: required(ctx, 'id', 'grant ID'),
    ...(bot ? { botId: bot } : {}),
    ...(workspace ? { workspacePath: workspace } : {})
  })
  printResult(response, ctx.json, (value) =>
    [
      `Connected ${value.grant.id} (${value.grant.access_mode}).`,
      value.installation
        ? `Installed ${value.installation.files.length} verified file(s) at ${value.installation.installPath}.`
        : null,
      value.runtimeBinding ? 'Invoke calls now go through the Knotport sandbox.' : null
    ]
      .filter(Boolean)
      .join('\n')
  )
}

const handleRevoke: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const reason = stringFlag(ctx, 'reason')
  const response = await ctx.client.call<Grant>('network.grants.revoke', {
    grantId: required(ctx, 'id', 'grant ID'),
    ...(reason ? { reason } : {}),
    ...(booleanFlag(ctx, 'pause') ? { mode: 'pause' } : {})
  })
  printResult(response, ctx.json, formatGrant)
}

const formatPolicy = (policy: Policy): string =>
  `${policy.governance_mode}: max risk ${policy.auto_max_risk_tier ?? '-'}, ${policy.auto_max_daily_quota ?? '-'}/day, ${policy.auto_max_duration_seconds ?? '-'} s, audience ${policy.auto_allowed_audience ?? '-'}`

const handleGovernance: CommandHandler = async (ctx) => {
  if (booleanFlag(ctx, 'pending')) {
    const response = await ctx.client.call<{ items: { kind: string; id: string }[] }>(
      'network.governance.listPending',
      {}
    )
    printResult(response, ctx.json, ({ items }) =>
      items.length > 0
        ? items.map((item) => `${item.kind}  ${item.id}`).join('\n')
        : 'Nothing is waiting for you.'
    )
    return
  }
  const resourceId = required(ctx, 'id', 'resource ID')
  const mode = stringFlag(ctx, 'mode')
  if (!mode) {
    printResult(
      await ctx.client.call<Policy>('network.governance.getPolicy', { resourceId }),
      ctx.json,
      formatPolicy
    )
    return
  }
  const risk = stringFlag(ctx, 'max-risk')
  const audience = stringFlag(ctx, 'audience')
  const dailyQuota = parseIntFlag(ctx, 'daily-quota', 1, 10_000)
  const hours = parseIntFlag(ctx, 'max-duration-hours', 1, 720)
  const response = await ctx.client.call<Policy>('network.governance.setPolicy', {
    resourceId,
    mode,
    ...(risk ? { maxRiskTier: risk } : {}),
    ...(audience ? { audience } : {}),
    ...(dailyQuota !== undefined ? { dailyQuota } : {}),
    ...(hours !== undefined ? { maxDurationSeconds: hours * 3600 } : {})
  })
  printResult(response, ctx.json, formatPolicy)
}

export const NETWORK_GRANT_HANDLERS: Record<string, CommandHandler> = {
  'network negotiate open': handleOpen,
  'network negotiate terms': handleTerms,
  'network negotiate wait': handleWait,
  'network negotiate offer': handleOffer,
  'network negotiate lock': decision('network.negotiations.accept'),
  'network negotiate cancel': decision('network.negotiations.withdraw'),
  'network grants': handleGrants,
  'network connect': handleConnect,
  'network revoke': handleRevoke,
  'network governance': handleGovernance
}
