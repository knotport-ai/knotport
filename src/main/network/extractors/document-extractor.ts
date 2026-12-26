// Workflows, pages and documents. A workflow is JSON with a `nodes` or `steps` list; its steps are
// operations and any HTTP or webhook step is open egress. HTML is a page, Markdown and text are a
// document, and a `.kp-ui` file is a visual block. Static files run nothing.
import type { ArtifactRiskFacts } from '../../../shared/network/artifact-envelope'
import { fileBaseName, readFileText, type ExtractorFile } from './extractor-files'
import {
  NO_RISK,
  asRecord,
  asString,
  looksFinancial,
  parseJsonOrNull,
  type ArtifactExtractor,
  type ExtractedArtifactPart
} from './extractor-types'

const NETWORK_STEP = /http|webhook|fetch|request|api|email|slack|smtp/i
const PAGE_FILE = /\.(?:html?)$/
const DOC_FILE = /\.(?:md|markdown|txt)$/
const KP_UI_FILE = /\.kp-ui$/

function stepsOf(doc: Record<string, unknown>): Record<string, unknown>[] | null {
  const list = Array.isArray(doc.nodes) ? doc.nodes : Array.isArray(doc.steps) ? doc.steps : null
  if (!list || list.length === 0) {
    return null
  }
  const steps = list.map(asRecord).filter((step): step is Record<string, unknown> => step !== null)
  return steps.length === list.length ? steps : null
}

async function workflowPart(file: ExtractorFile): Promise<ExtractedArtifactPart | null> {
  const doc = asRecord(parseJsonOrNull(await readFileText(file, 1024 * 1024)))
  const steps = doc ? stepsOf(doc) : null
  if (!doc || !steps) {
    return null
  }
  const operations: string[] = []
  let network = false
  let financial = false
  for (const step of steps.slice(0, 256)) {
    const type = asString(step.type, 128) ?? asString(step.uses, 128) ?? asString(step.action, 128)
    const name = asString(step.id, 128) ?? asString(step.name, 128) ?? type
    if (name) {
      operations.push(name)
    }
    network ||= NETWORK_STEP.test(type ?? '')
    financial ||= looksFinancial(type ?? '')
  }
  // A workflow runs its steps; it writes somewhere even when no step names a network.
  const risk: ArtifactRiskFacts = {
    network_egress: network,
    filesystem: false,
    side_effects: true,
    sandbox_required: true
  }
  const name = asString(doc.name, 120)
  return {
    extractor: 'document',
    format: financial ? 'workflow_payments' : 'workflow',
    kinds: ['document'],
    capability: { id: 'workflow.steps', operations },
    risk,
    blobRoles: { [file.logicalPath]: 'manifest' },
    ...(name ? { name } : {})
  }
}

function pickEntry(files: readonly ExtractorFile[]): ExtractorFile | undefined {
  const preferred = ['index.html', 'index.htm', 'index.md', 'readme.md']
  return (
    files.find(
      (file) => !file.logicalPath.includes('/') && preferred.includes(fileBaseName(file))
    ) ?? files[0]
  )
}

export const documentExtractor: ArtifactExtractor = {
  id: 'document',
  claim: (set) =>
    set.files.filter((file) => /\.(?:json|html?|md|markdown|txt|kp-ui)$/.test(fileBaseName(file))),
  extract: async (claimed) => {
    for (const file of claimed.filter((f) => fileBaseName(f).endsWith('.json'))) {
      const workflow = await workflowPart(file)
      if (workflow) {
        return workflow
      }
    }
    const visual = claimed.filter((file) => KP_UI_FILE.test(fileBaseName(file)))
    const pages = claimed.filter((file) => PAGE_FILE.test(fileBaseName(file)))
    const docs = claimed.filter((file) => DOC_FILE.test(fileBaseName(file)))
    const [format, files] =
      visual.length > 0
        ? (['kp_ui', visual] as const)
        : pages.length > 0
          ? (['html', pages] as const)
          : (['markdown', docs] as const)
    if (!pickEntry(files)) {
      return null
    }
    return {
      extractor: 'document',
      format,
      kinds: ['document'],
      supporting: true,
      outputs: [format === 'html' ? 'html' : format === 'markdown' ? 'md' : 'kp-ui'],
      risk: NO_RISK,
      blobRoles: Object.fromEntries(files.map((file) => [file.logicalPath, 'doc'] as const))
    }
  }
}
