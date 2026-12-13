import type { KnotportHooks } from '../../../../shared/workspace-setup/knotport-yaml-hook-types'
import { formatVmRecipesTrustContent } from '../../../../shared/workspace-setup/hooks/vm-recipe-trust'

/** The environment recipe commands a vmRecipe trust approval covers. */
export function getVmRecipeTrustContent(yamlHooks: KnotportHooks | null): string {
  return formatVmRecipesTrustContent(yamlHooks?.environmentRecipes ?? [])
}
