import { stripCredentialsFromMessage } from '../../git/remotes/git-remote-error'
import type { KnotportVmRecipe } from '../../workspace-setup/knotport-yaml-hook-types'

export function getProvisionedRootRecipeRepoUrl(
  checkoutMode: KnotportVmRecipe['checkoutMode'],
  remoteUrl: string | undefined
): string | undefined {
  if (checkoutMode !== 'provisioned-root' || !remoteUrl) {
    return undefined
  }
  return stripCredentialsFromMessage(remoteUrl)
}
