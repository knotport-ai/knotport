// OpenAPI and Swagger documents, in JSON or YAML. Each path and method is an operation and the
// first HTTPS server is the REST binding. A server is declared egress, and any method other than
// GET, HEAD or OPTIONS, or a path that moves money, is a declared side effect.
import { parse as parseYaml } from 'yaml'
import type { ArtifactRiskFacts } from '../../../shared/network/artifact-envelope'
import { formatTokenFromMediaType } from '../../../shared/network/artifact-lens-facts'
import { fileBaseName, readFileText, type ExtractorFile } from './extractor-files'
import {
  asRecord,
  asString,
  looksFinancial,
  parseJsonOrNull,
  type ArtifactExtractor
} from './extractor-types'

const METHODS = ['get', 'head', 'options', 'post', 'put', 'patch', 'delete'] as const
const READ_METHODS = new Set(['get', 'head', 'options'])

async function readDocument(file: ExtractorFile): Promise<Record<string, unknown> | null> {
  const text = await readFileText(file)
  if (text === null) {
    return null
  }
  let parsed: unknown = null
  if (fileBaseName(file).endsWith('.json')) {
    parsed = parseJsonOrNull(text)
  } else {
    try {
      parsed = parseYaml(text, { maxAliasCount: 50 })
    } catch {
      parsed = null
    }
  }
  const doc = asRecord(parsed)
  return doc && (typeof doc.openapi === 'string' || typeof doc.swagger === 'string') ? doc : null
}

function mediaTypesOf(value: unknown): string[] {
  return Object.keys(asRecord(asRecord(value)?.content) ?? {})
    .sort()
    .slice(0, 8)
}

function serverUrl(doc: Record<string, unknown>): string | undefined {
  const servers = Array.isArray(doc.servers) ? doc.servers : []
  const url = asString(asRecord(servers[0])?.url, 512)
  if (url && /^https:\/\/[^/?#@]+/i.test(url)) {
    return url
  }
  const host = asString(doc.host, 256)
  const base = asString(doc.basePath, 256) ?? ''
  return host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host) ? `https://${host}${base}` : undefined
}

export const openApiExtractor: ArtifactExtractor = {
  id: 'openapi',
  claim: (set) => set.files.filter((file) => /\.(?:json|ya?ml)$/.test(fileBaseName(file))),
  extract: async (claimed) => {
    for (const file of claimed) {
      const doc = await readDocument(file)
      if (!doc) {
        continue
      }
      const operations: string[] = []
      const inputs = new Set<string>()
      const outputs = new Set<string>()
      let writes = false
      const paths = asRecord(doc.paths) ?? {}
      for (const path of Object.keys(paths).sort()) {
        const item = asRecord(paths[path]) ?? {}
        for (const method of METHODS) {
          const raw = asRecord(item[method])
          if (!raw || operations.length >= 256) {
            continue
          }
          const name = asString(raw.operationId, 128) ?? `${method}.${path}`
          operations.push(name)
          writes ||= !READ_METHODS.has(method) || looksFinancial(path) || looksFinancial(name)
          mediaTypesOf(raw.requestBody).forEach((type) =>
            inputs.add(formatTokenFromMediaType(type))
          )
          const responses = asRecord(raw.responses) ?? {}
          const ok = Object.keys(responses)
            .sort()
            .find((code) => /^2\d\d$/.test(code))
          mediaTypesOf(ok ? responses[ok] : null).forEach((type) =>
            outputs.add(formatTokenFromMediaType(type))
          )
        }
      }
      const endpoint = serverUrl(doc)
      const info = asRecord(doc.info) ?? {}
      const risk: ArtifactRiskFacts = {
        network_egress: true,
        filesystem: false,
        side_effects: writes,
        sandbox_required: true
      }
      const name = asString(info.title, 120)
      const version = asString(info.version, 64)
      return {
        extractor: 'openapi',
        format: 'openapi',
        kinds: ['document'],
        capability: {
          id: 'rest.operations',
          version: asString(doc.openapi, 32) ?? asString(doc.swagger, 32) ?? '3',
          operations
        },
        binding: { transport: 'rest', ...(endpoint ? { endpoint } : {}) },
        inputs: [...inputs],
        outputs: [...outputs],
        risk,
        blobRoles: { [file.logicalPath]: 'manifest' },
        ...(name ? { name } : {}),
        ...(version ? { version } : {})
      }
    }
    return null
  }
}
