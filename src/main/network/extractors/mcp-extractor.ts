// MCP servers and tools: an MCP client config (`mcpServers`), a `package.json` whose bin depends on
// the MCP SDK, or a `tools.json` tool list. A local command runs with the user's own rights, so it
// declares every access; a tool list alone declares what its annotations say, and a tool without
// them is read as the MCP spec's defaults: writable and open-world.
import type { ArtifactRiskFacts } from '../../../shared/network/artifact-envelope'
import { mergeArtifactRiskFacts } from '../../../shared/network/artifact-risk'
import { fileBaseName, readFileText, type ExtractorFile } from './extractor-files'
import {
  LOCAL_PROCESS_RISK,
  asRecord,
  asString,
  looksFinancial,
  parseJsonOrNull,
  type ArtifactExtractor,
  type ExtractedArtifactPart
} from './extractor-types'

const MCP_CONFIG_NAMES = new Set(['mcp.json', 'mcp-config.json', 'mcp_servers.json'])

function toolRisk(tool: Record<string, unknown>, name: string): ArtifactRiskFacts {
  const annotations = asRecord(tool.annotations) ?? {}
  return {
    network_egress: annotations.openWorldHint !== false,
    filesystem: false,
    side_effects: annotations.readOnlyHint !== true || looksFinancial(name),
    sandbox_required: true
  }
}

function toolsOf(tools: readonly unknown[]): {
  names: string[]
  risks: ArtifactRiskFacts[]
  schemas: boolean
} {
  const names: string[] = []
  const risks: ArtifactRiskFacts[] = []
  let schemas = false
  for (const raw of tools.slice(0, 256)) {
    const tool = asRecord(raw)
    const name = asString(tool?.name, 128)
    if (tool && name) {
      names.push(name)
      risks.push(toolRisk(tool, name))
      schemas ||= asRecord(tool.inputSchema ?? tool.input_schema) !== null
    }
  }
  return { names, risks, schemas }
}

async function fromConfig(file: ExtractorFile): Promise<ExtractedArtifactPart | null> {
  const servers = asRecord(asRecord(parseJsonOrNull(await readFileText(file)))?.mcpServers)
  if (!servers) {
    return null
  }
  const names = Object.keys(servers).sort().slice(0, 16)
  const urls = names.map((name) => asString(asRecord(servers[name])?.url, 512))
  const remote = urls.every((url) => url !== undefined && /^https:\/\//i.test(url))
  return {
    extractor: 'mcp',
    format: 'mcp_config',
    kinds: ['mcp'],
    binding: remote && urls[0] ? { transport: 'mcp', endpoint: urls[0] } : { transport: 'stdio' },
    capability: { id: 'mcp.servers', operations: names },
    // A remote server declares egress; a local command, every access.
    risk: remote
      ? { network_egress: true, filesystem: false, side_effects: true, sandbox_required: true }
      : LOCAL_PROCESS_RISK,
    blobRoles: { [file.logicalPath]: 'manifest' },
    ...(names.length === 1 ? { name: names[0] } : {})
  }
}

async function fromPackage(file: ExtractorFile): Promise<ExtractedArtifactPart | null> {
  const pkg = asRecord(parseJsonOrNull(await readFileText(file)))
  if (!pkg) {
    return null
  }
  const deps = { ...asRecord(pkg.dependencies), ...asRecord(pkg.peerDependencies) }
  const keywords = Array.isArray(pkg.keywords) ? pkg.keywords : []
  const usesSdk = Object.keys(deps).some((dep) => dep.startsWith('@modelcontextprotocol/'))
  const tagged = keywords.some((word) => word === 'mcp' || word === 'mcp-server')
  const hasBin = typeof pkg.bin === 'string' || Object.keys(asRecord(pkg.bin) ?? {}).length > 0
  if (!(usesSdk || tagged) || !hasBin) {
    return null
  }
  const name = asString(pkg.name)?.replace(/^@[^/]+\//, '')
  const version = asString(pkg.version, 64)
  return {
    extractor: 'mcp',
    format: 'npm_mcp',
    kinds: ['mcp'],
    binding: { transport: 'stdio' },
    risk: LOCAL_PROCESS_RISK,
    blobRoles: { [file.logicalPath]: 'manifest' },
    ...(name ? { name } : {}),
    ...(version ? { version } : {})
  }
}

async function fromTools(file: ExtractorFile): Promise<ExtractedArtifactPart | null> {
  const parsed = parseJsonOrNull(await readFileText(file))
  const tools = Array.isArray(parsed) ? parsed : asRecord(parsed)?.tools
  if (!Array.isArray(tools)) {
    return null
  }
  const { names, risks, schemas } = toolsOf(tools)
  if (names.length === 0) {
    return null
  }
  return {
    extractor: 'mcp',
    format: 'mcp_tools',
    kinds: ['mcp'],
    capability: { id: 'mcp.tools', operations: names },
    ...(schemas ? { inputs: ['json'] } : {}),
    risk: mergeArtifactRiskFacts(risks),
    blobRoles: { [file.logicalPath]: 'manifest' }
  }
}

function isRootFile(file: ExtractorFile, name: string): boolean {
  return fileBaseName(file) === name && !file.logicalPath.includes('/')
}

export const mcpExtractor: ArtifactExtractor = {
  id: 'mcp',
  claim: (set) =>
    set.files.filter(
      (file) =>
        MCP_CONFIG_NAMES.has(fileBaseName(file)) ||
        isRootFile(file, 'package.json') ||
        isRootFile(file, 'tools.json')
    ),
  extract: async (claimed) => {
    const parts: ExtractedArtifactPart[] = []
    for (const file of claimed) {
      const base = fileBaseName(file)
      const part =
        base === 'package.json'
          ? await fromPackage(file)
          : base === 'tools.json'
            ? await fromTools(file)
            : await fromConfig(file)
      if (part) {
        parts.push(part)
      }
    }
    const tools = parts.find((part) => part.format === 'mcp_tools')
    const server = parts.find((part) => part.format !== 'mcp_tools')
    if (!tools || !server) {
      return parts[0] ?? null
    }
    // A server and its tool list describe one artifact: the tools are the server's operations.
    return {
      ...server,
      ...(tools.capability ? { capability: tools.capability } : {}),
      ...(tools.inputs ? { inputs: tools.inputs } : {}),
      risk: mergeArtifactRiskFacts([server.risk, tools.risk]),
      blobRoles: { ...server.blobRoles, ...tools.blobRoles }
    }
  }
}
