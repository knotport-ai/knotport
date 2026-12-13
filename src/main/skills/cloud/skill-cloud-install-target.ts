import type { SkillInstallDestination } from '../../../shared/skills/installation/skill-install-contract'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'

export async function classifySkillCloudInstallTarget(
  runtime: KnotportRuntimeService,
  input: { environmentId?: string; destination: SkillInstallDestination }
): Promise<'local' | 'remote'> {
  return input.environmentId || (await runtime.skillInstallDestinationUsesSsh(input.destination))
    ? 'remote'
    : 'local'
}
