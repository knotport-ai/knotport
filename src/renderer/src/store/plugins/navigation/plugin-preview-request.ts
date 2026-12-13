// @protected-copy
import { create } from 'zustand'
import type { PluginInstallLink } from '../../../../../shared/plugins/catalog/plugin-install-link'
import type { PluginMarketplaceGitSource } from '../../../../../shared/plugins/catalog/plugin-marketplace'
import type { PluginFilterKind } from '@/components/plugins/list/plugin-list-filter'

type PluginPreviewRequest = { marketplaceSourceId: string; pluginKey: string }
/** A linked catalog awaiting the user's "Add catalog?" answer; nothing is fetched before it. */
export type PluginCatalogToAdd = { pluginKey: string; source: PluginMarketplaceGitSource }

export const usePluginPreviewRequestStore = create<{
  request: PluginPreviewRequest | null
  link: PluginInstallLink | null
  catalogToAdd: PluginCatalogToAdd | null
  browseKind: PluginFilterKind | null
}>()(() => ({
  request: null,
  link: null,
  catalogToAdd: null,
  browseKind: null
}))

/** Guarded no-op after removing legacy Plugins settings UI. */
export function requestPluginBrowse(_browseKind: PluginFilterKind): void {}

export function requestPluginPreview(_request: PluginPreviewRequest): void {}

/** Guarded no-op after removing legacy Plugins settings UI. */
export function openPluginInstallLink(_raw: string): void {}
