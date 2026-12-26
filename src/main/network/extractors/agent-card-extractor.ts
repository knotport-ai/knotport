// A2A agent cards (`agent-card.json`, `agent.json`) and UCP profiles (`ucp.json`, the body of
// `/.well-known/ucp`). Both describe a remote service: declared egress, and side effects because a
// card cannot promise an agent only reads. Only names, versions, modes and HTTPS endpoints are
// kept; descriptions are prose and stay out.
import { formatTokenFromMediaType } from '../../../shared/network/artifact-lens-facts'
import { fileBaseName, readFileText } from './extractor-files'
import {
  asRecord,
  asString,
  parseJsonOrNull,
  type ArtifactExtractor,
  type ExtractedArtifactPart
} from './extractor-types'

const AGENT_CARD_NAMES = new Set(['agent-card.json', 'agent.json'])
const UCP_NAMES = new Set(['ucp.json', 'ucp'])

function strings(value: unknown, max = 16): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, max)
    : []
}

function httpsOrUndefined(value: unknown): string | undefined {
  const url = asString(value, 512)
  return url && /^https:\/\/[^/?#@]+/i.test(url) ? url : undefined
}

const REMOTE_RISK = {
  network_egress: true,
  filesystem: false,
  side_effects: true,
  sandbox_required: true
} as const

/** The parts of an A2A agent card the envelope keeps. */
export function agentCardPart(
  card: Record<string, unknown>,
  logicalPath: string
): ExtractedArtifactPart {
  const skills = (Array.isArray(card.skills) ? card.skills : []).slice(0, 128)
  const operations: string[] = []
  const inputs = new Set(strings(card.defaultInputModes).map(formatTokenFromMediaType))
  const outputs = new Set(strings(card.defaultOutputModes).map(formatTokenFromMediaType))
  for (const raw of skills) {
    const skill = asRecord(raw)
    const name = asString(skill?.id, 128) ?? asString(skill?.name, 128)
    if (skill && name) {
      operations.push(name)
      strings(skill.inputModes).forEach((mode) => inputs.add(formatTokenFromMediaType(mode)))
      strings(skill.outputModes).forEach((mode) => outputs.add(formatTokenFromMediaType(mode)))
    }
  }
  const endpoint = httpsOrUndefined(card.url)
  const protocol = asString(card.protocolVersion, 32)
  const name = asString(card.name, 120)
  const version = asString(card.version, 64)
  return {
    extractor: 'agent_card',
    format: 'a2a_agent_card',
    kinds: ['document'],
    capability: { id: 'a2a.skills', ...(protocol ? { version: protocol } : {}), operations },
    binding: { transport: 'a2a', ...(endpoint ? { endpoint } : {}) },
    inputs: [...inputs],
    outputs: [...outputs],
    risk: REMOTE_RISK,
    blobRoles: { [logicalPath]: 'manifest' },
    ...(name ? { name } : {}),
    ...(version ? { version } : {})
  }
}

/** The parts of a UCP profile the envelope keeps: its capability names, version and endpoint. */
export function ucpProfilePart(
  profile: Record<string, unknown>,
  logicalPath: string
): ExtractedArtifactPart | null {
  const ucp = asRecord(profile.ucp)
  if (!ucp) {
    return null
  }
  const capabilityIds = Object.keys(asRecord(ucp.capabilities) ?? {})
    .sort()
    .slice(0, 64)
  const services = asRecord(ucp.services) ?? {}
  const firstService = Object.keys(services).sort()[0]
  const list = firstService && Array.isArray(services[firstService]) ? services[firstService] : []
  const first = asRecord(list[0])
  const endpoint = httpsOrUndefined(asRecord(first?.rest)?.endpoint ?? first?.endpoint)
  const version = asString(ucp.version, 32)
  return {
    extractor: 'agent_card',
    format: 'ucp_profile',
    kinds: ['document'],
    capability: {
      id: 'ucp.capabilities',
      ...(version ? { version } : {}),
      operations: capabilityIds
    },
    binding: { transport: 'rest', ...(endpoint ? { endpoint } : {}) },
    risk: REMOTE_RISK,
    blobRoles: { [logicalPath]: 'manifest' }
  }
}

export const agentCardExtractor: ArtifactExtractor = {
  id: 'agent_card',
  claim: (set) =>
    set.files.filter(
      (file) => AGENT_CARD_NAMES.has(fileBaseName(file)) || UCP_NAMES.has(fileBaseName(file))
    ),
  extract: async (claimed) => {
    for (const file of claimed) {
      const doc = asRecord(parseJsonOrNull(await readFileText(file, 512 * 1024)))
      const part = !doc
        ? null
        : UCP_NAMES.has(fileBaseName(file))
          ? ucpProfilePart(doc, file.logicalPath)
          : agentCardPart(doc, file.logicalPath)
      if (part) {
        return part
      }
    }
    return null
  }
}
