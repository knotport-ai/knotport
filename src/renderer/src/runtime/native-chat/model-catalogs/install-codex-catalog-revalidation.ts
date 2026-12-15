import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { CODEX_MODEL_CATALOG_REVALIDATE_MS } from '../../../../../shared/agent-session/options/model-catalog/codex-model-catalog-freshness'

/** Refresh only for a visible menu, and catch up when its window becomes visible again. */
export function installCodexCatalogRevalidation(run: () => void): () => void {
  return installWindowVisibilityInterval({ run, intervalMs: CODEX_MODEL_CATALOG_REVALIDATE_MS })
}
