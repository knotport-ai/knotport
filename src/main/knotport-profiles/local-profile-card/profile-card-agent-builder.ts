import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { botProviderDisplayName } from '../../../shared/bots/provider-failover'
import { sanitizeProfileDisplayName } from '../../../shared/knotport-profiles/local-agent-markdown-parser'
import {
  LOCAL_PROFILE_CARD_MAX_BIO,
  LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS,
  LOCAL_PROFILE_CARD_MAX_HEADLINE,
  LOCAL_PROFILE_CARD_MAX_WORKING_STYLE,
  normalizeLocalProfileCard,
  type BuildProfileCardWithAgentOptions,
  type BuildProfileCardWithAgentResult,
  type LocalProfileCard
} from '../../../shared/knotport-profiles/local-profile-card'
import { formatIsoDateFromMs } from '../../../shared/knotport-profiles/profile-digest-quality'
import {
  readSelectedLocalAgentMarkdownDocuments,
  type ScanLocalAgentMarkdownOptions
} from './local-agent-markdown-scanner'
import { readLocalProfileCard, writeLocalProfileCard } from './local-profile-card-store'
import {
  buildProfileCardSynthesisPrompt,
  buildValidatedTopicGroupsFromResponse,
  cleanHumanList,
  cleanHumanString,
  extractJsonObjectCandidate,
  inferDesignFromContent,
  parseAgentProfileCardResponse
} from './profile-card-agent-prompt'
import {
  createLocalAgentProfileCardRunner,
  resolveProfileCardAgentCandidates,
  runProfileCardGenerationForParams,
  type ProfileCardAgentParamsRunner,
  type ProfileCardAgentRunner,
  type ProfileCardAgentRunnerResult,
  type ProfileCardRunnerDeps
} from './profile-card-agent-runner'

export {
  buildProfileCardSynthesisPrompt,
  createLocalAgentProfileCardRunner,
  extractJsonObjectCandidate,
  parseAgentProfileCardResponse,
  resolveProfileCardAgentCandidates,
  type ProfileCardAgentParamsRunner,
  type ProfileCardAgentRunner,
  type ProfileCardAgentRunnerResult
}

export type BuildProfileCardDeps = ProfileCardRunnerDeps & {
  scanOptions?: ScanLocalAgentMarkdownOptions
  profileDir?: string
  persist?: boolean
  runAgent?: ProfileCardAgentRunner
}

function buildCardFromAgentOutput(args: {
  rawOutput: string
  agentLabel?: string
  existing: LocalProfileCard | null
  options: BuildProfileCardWithAgentOptions
  documents: Awaited<ReturnType<typeof readSelectedLocalAgentMarkdownDocuments>>
  sourceAttributions: LocalProfileCard['sources']
}): { ok: true; card: LocalProfileCard } | { ok: false; reason: string } {
  const parsed = parseAgentProfileCardResponse(args.rawOutput)
  if (!parsed) {
    return { ok: false, reason: 'Agent response did not match the expected JSON format.' }
  }
  const selectedSources = args.documents.map((doc) => doc.source)
  const displayName =
    sanitizeProfileDisplayName(parsed.displayName) ||
    args.existing?.displayName ||
    sanitizeProfileDisplayName(args.options.fallbackDisplayName ?? '')
  const headline = cleanHumanString(parsed.headline, LOCAL_PROFILE_CARD_MAX_HEADLINE)
  const bio = cleanHumanString(parsed.bio, LOCAL_PROFILE_CARD_MAX_BIO)
  const knownSourceFiles = selectedSources.map((source) => source.fileName)
  const latestSourceDate = formatIsoDateFromMs(
    selectedSources.reduce((max, source) => Math.max(max, source.modifiedAt), 0)
  )
  const workingOnGroups = buildValidatedTopicGroupsFromResponse(
    parsed,
    knownSourceFiles,
    latestSourceDate,
    args.documents
  )
  const activeGroupLabels = workingOnGroups
    .filter((group) => group.category === 'working_on' || group.category === 'interests')
    .map((group) => group.label)
  const focusAreas = cleanHumanList(
    [...activeGroupLabels, ...parsed.topics],
    LOCAL_PROFILE_CARD_MAX_FOCUS_AREAS,
    48
  )
  const workingStyle = cleanHumanList(
    parsed.workingStyle,
    LOCAL_PROFILE_CARD_MAX_WORKING_STYLE,
    100
  )

  const hasUsefulOutput = Boolean(
    workingOnGroups.length > 0 ||
    focusAreas.length > 0 ||
    headline ||
    bio ||
    workingStyle.length > 0
  )
  if (!hasUsefulOutput) {
    return { ok: false, reason: 'Agent response contained no usable profile topics.' }
  }
  const suggestedDesign =
    parsed.suggestedDesign ?? inferDesignFromContent({ headline, bio, focusAreas })
  const card = normalizeLocalProfileCard({
    displayName,
    headline,
    bio,
    focusAreas,
    workingStyle,
    workingOnGroups,
    cardDesign: args.options.preserveLook
      ? (args.existing?.cardDesign ?? suggestedDesign)
      : suggestedDesign,
    cardIcon: args.options.preserveLook ? (args.existing?.cardIcon ?? null) : null,
    builtBy: 'agent',
    agentLabel: args.agentLabel,
    sources: args.sourceAttributions
  })
  return { ok: true, card }
}

export async function buildProfileCardWithAgent(
  selectedSourceIds: readonly string[],
  options: BuildProfileCardWithAgentOptions = {},
  deps: BuildProfileCardDeps = {}
): Promise<BuildProfileCardWithAgentResult> {
  const existing = await readLocalProfileCard(deps.profileDir)
  const documents = await readSelectedLocalAgentMarkdownDocuments(
    selectedSourceIds,
    deps.scanOptions
  )
  const sourceAttributions = documents.map(({ source }) => ({
    id: source.id,
    fileName: source.fileName,
    displayPath: source.displayPath,
    category: source.category
  }))

  if (documents.length === 0) {
    return {
      card: existing,
      builtBy: 'failed',
      fallbackReason: 'No local agent markdown sources were selected.'
    }
  }

  const prompt = buildProfileCardSynthesisPrompt(documents, existing)
  const triedAgents: string[] = []
  const failures: string[] = []

  if (deps.runAgent) {
    const agentResult = await deps.runAgent(prompt)
    if (agentResult.ok) {
      const label = agentResult.agentLabel ?? 'AI agent'
      triedAgents.push(label)
      const built = buildCardFromAgentOutput({
        rawOutput: agentResult.rawOutput,
        agentLabel: agentResult.agentLabel,
        existing,
        options,
        documents,
        sourceAttributions
      })
      if (built.ok) {
        const finalCard =
          deps.persist === false
            ? built.card
            : await writeLocalProfileCard(built.card, deps.profileDir)
        return {
          card: finalCard,
          builtBy: 'agent',
          ...(agentResult.agentLabel ? { agentLabel: agentResult.agentLabel } : {}),
          triedAgents
        }
      }
      failures.push(`${label}: ${built.reason}`)
    } else {
      failures.push(agentResult.reason)
    }

    // Never overwrite the user's card with regex-scraped headings when AI synthesis fails.
    return {
      card: existing,
      builtBy: 'failed',
      fallbackReason:
        failures.join(' · ') ||
        'AI profile synthesis failed. Try again when a provider is available.',
      ...(triedAgents.length > 0 ? { triedAgents } : {})
    }
  }

  if (!deps.getSettings) {
    return {
      card: existing,
      builtBy: 'failed',
      fallbackReason: 'No local agent settings available.'
    }
  }

  const settings = deps.getSettings()
  let rateLimits: RateLimitState | null | undefined = null
  try {
    rateLimits = await deps.getRateLimits?.()
  } catch {
    rateLimits = null
  }
  const candidates = resolveProfileCardAgentCandidates(settings, rateLimits)
  if (candidates.length === 0) {
    return {
      card: existing,
      builtBy: 'failed',
      fallbackReason: 'No healthy signed-in AI providers are currently available.'
    }
  }

  const executor: ProfileCardAgentParamsRunner =
    deps.runAgentForParams ??
    ((params, text) => runProfileCardGenerationForParams(params, text, deps.getAgentEnvResolvers))

  for (const candidate of candidates) {
    const label = botProviderDisplayName(candidate.agentId)
    triedAgents.push(label)
    const outcome = await executor(candidate, prompt)
    if (!outcome.ok) {
      failures.push(`${label}: ${outcome.reason}`)
      continue
    }
    const resolvedLabel = outcome.agentLabel ?? label
    const built = buildCardFromAgentOutput({
      rawOutput: outcome.rawOutput,
      agentLabel: resolvedLabel,
      existing,
      options,
      documents,
      sourceAttributions
    })
    if (built.ok) {
      const finalCard =
        deps.persist === false
          ? built.card
          : await writeLocalProfileCard(built.card, deps.profileDir)
      return {
        card: finalCard,
        builtBy: 'agent',
        agentLabel: resolvedLabel,
        triedAgents
      }
    }
    failures.push(`${resolvedLabel}: ${built.reason}`)
  }

  return {
    card: existing,
    builtBy: 'failed',
    fallbackReason:
      failures.join(' · ') || 'AI profile synthesis failed across all available providers.',
    triedAgents
  }
}
