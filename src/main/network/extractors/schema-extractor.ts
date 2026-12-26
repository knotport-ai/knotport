// JSON Schema files (`*.schema.json`). Each becomes an input or output schema blob with its
// canonical hash, which is what Discover's schema-hash filters match. A schema's
// `contentMediaType` names the format it carries, such as PDF.
import { formatTokenFromMediaType } from '../../../shared/network/artifact-lens-facts'
import { fileBaseName, readFileText } from './extractor-files'
import {
  NO_RISK,
  asRecord,
  asString,
  parseJsonOrNull,
  type ArtifactExtractor
} from './extractor-types'

const OUTPUT_NAME = /(?:output|result|response|out)\b/

function formatOf(schema: Record<string, unknown>): string {
  const media = asString(schema.contentMediaType, 128)
  return media ? formatTokenFromMediaType(media) : 'json'
}

export const schemaExtractor: ArtifactExtractor = {
  id: 'schema',
  claim: (set) => set.files.filter((file) => fileBaseName(file).endsWith('.schema.json')),
  extract: async (claimed) => {
    // The registry takes one input and one output schema; any others travel as documents.
    const blobRoles: Record<string, 'input_schema' | 'output_schema' | 'doc'> = {}
    const inputs: string[] = []
    const outputs: string[] = []
    for (const file of claimed) {
      const schema = asRecord(parseJsonOrNull(await readFileText(file, 1024 * 1024)))
      if (!schema) {
        continue
      }
      const output = OUTPUT_NAME.test(fileBaseName(file).replace(/[._-]/g, ' '))
      const role = output ? 'output_schema' : 'input_schema'
      if (Object.values(blobRoles).includes(role)) {
        blobRoles[file.logicalPath] = 'doc'
        continue
      }
      blobRoles[file.logicalPath] = role
      ;(output ? outputs : inputs).push(formatOf(schema))
    }
    if (Object.keys(blobRoles).length === 0) {
      return null
    }
    return {
      extractor: 'schema',
      format: 'json_schema',
      kinds: ['schema'],
      supporting: true,
      inputs,
      outputs,
      risk: NO_RISK,
      blobRoles
    }
  }
}
