import type { KnotportVmRecipe } from '../../../shared/workspace-setup/knotport-yaml-hook-types'
import type { PluginService } from '../plugin-service'

export async function getApprovedPluginVmRecipes(
  pluginService?: PluginService
): Promise<KnotportVmRecipe[]> {
  if (!pluginService) {
    return []
  }
  await pluginService.whenReady()
  return pluginService.contentPacks.vmRecipes.list().map(({ recipe }) => recipe)
}
