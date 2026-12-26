// Datasets: CSV and TSV headers, the keys of the first JSON Lines record, and Parquet's magic at
// both ends. Only the first bytes and, for Parquet, the last four are read, never the whole file.
import { fileBaseName, headStartsWith, readFileRange, type ExtractorFile } from './extractor-files'
import { NO_RISK, asRecord, parseJsonOrNull, type ArtifactExtractor } from './extractor-types'

const PARQUET_MAGIC = [0x50, 0x41, 0x52, 0x31] as const
const DATASET_FILE = /\.(?:csv|tsv|jsonl|ndjson|parquet)$/

function firstLine(file: ExtractorFile): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(file.head)
  return text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? ''
}

/** The column names a dataset's first bytes declare, or null when it is not that format. */
export async function datasetColumns(file: ExtractorFile): Promise<string[] | null> {
  const base = fileBaseName(file)
  if (base.endsWith('.parquet')) {
    const tail = await readFileRange(file, Math.max(0, file.byteLength - 4), 4)
    const ok =
      headStartsWith(file, PARQUET_MAGIC) && PARQUET_MAGIC.every((byte, i) => tail[i] === byte)
    return ok ? [] : null
  }
  const line = firstLine(file)
  if (base.endsWith('.jsonl') || base.endsWith('.ndjson')) {
    const record = asRecord(parseJsonOrNull(line))
    return record ? Object.keys(record).slice(0, 256) : null
  }
  const separator = base.endsWith('.tsv') ? '\t' : ','
  const columns = line.split(separator).map((cell) => cell.trim().replace(/^"|"$/g, ''))
  return columns.some((cell) => cell.length > 0) ? columns.slice(0, 256) : null
}

function formatOf(base: string): string {
  if (base.endsWith('.parquet')) {
    return 'parquet'
  }
  if (base.endsWith('.jsonl') || base.endsWith('.ndjson')) {
    return 'jsonl'
  }
  return base.endsWith('.tsv') ? 'tsv' : 'csv'
}

export const datasetExtractor: ArtifactExtractor = {
  id: 'dataset',
  claim: (set) => set.files.filter((file) => DATASET_FILE.test(fileBaseName(file))),
  extract: async (claimed) => {
    const formats: string[] = []
    const blobRoles: Record<string, 'dataset'> = {}
    let name: string | undefined
    for (const file of claimed) {
      const columns = await datasetColumns(file)
      if (columns === null) {
        continue
      }
      blobRoles[file.logicalPath] = 'dataset'
      formats.push(formatOf(fileBaseName(file)))
      name ??= fileBaseName(file).replace(DATASET_FILE, '')
    }
    if (formats.length === 0) {
      return null
    }
    return {
      extractor: 'dataset',
      format: formats[0] ?? 'csv',
      kinds: ['dataset'],
      outputs: [...new Set(formats)],
      risk: NO_RISK,
      blobRoles,
      ...(name ? { name } : {})
    }
  }
}
