import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const EVAL_SCENARIOS_DIR = path.join(REPO_ROOT, 'src', 'cli', 'bot-orchestration-eval')
const SCENARIO_ID_PATTERN = /\bid\s*:\s*['"]([a-z0-9-]+)['"]/g
const HELD_OUT_INLINE_PATTERN = /heldOut\s*:\s*true/

/**
 * Scan Knotport's bot-orchestration-eval scenario modules (pure Node, no TS
 * compilation required) to verify scenario IDs and heldOut markers.
 */
export function scanOrchestrationScenarioCatalog(evalDir = EVAL_SCENARIOS_DIR) {
  const catalog = new Map()
  if (!existsSync(evalDir)) {
    return catalog
  }
  const files = readdirSync(evalDir)
    .filter((name) => name.endsWith('-scenarios.ts'))
    .toSorted()

  for (const file of files) {
    const source = readFileSync(path.join(evalDir, file), 'utf8')
    const fileDefaultsHeldOut =
      /const\s+\w+\s*=\s*\{[^}]*heldOut\s*:\s*true/.test(source) && file.includes('connector')
    const matches = [...source.matchAll(SCENARIO_ID_PATTERN)]
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index]
      const scenarioId = match[1]
      const start = match.index ?? 0
      const end =
        index + 1 < matches.length ? (matches[index + 1].index ?? source.length) : source.length
      const slice = source.slice(start, Math.min(end, start + 260))
      const isHeldOut =
        HELD_OUT_INLINE_PATTERN.test(slice) ||
        (fileDefaultsHeldOut &&
          !/heldOut\s*:\s*false/.test(slice) &&
          !slice.includes('connector-shared-search'))
      catalog.set(scenarioId, {
        id: scenarioId,
        file,
        heldOut: isHeldOut
      })
    }
  }
  return catalog
}
