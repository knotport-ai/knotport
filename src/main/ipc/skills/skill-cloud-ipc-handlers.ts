import { randomUUID } from 'node:crypto'

import { z } from 'zod'
import { SKILL_INSTALL_UPDATE_REQUIRED_MESSAGE } from '../../../shared/skills/capabilities/skill-install-capability'
import type {
  SkillDiscoveryResult,
  SkillDiscoveryTargetSchema
} from '../../../shared/skills/discovery/skills'
import type { SkillCloudDownloadGrant } from '../../../shared/skills/sharing/skill-cloud-contract'
import type { SkillBundleInstallProgress } from '../../../shared/skills/installation/skill-bundle-install-contract'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import {
  installSkillBundleCloudGrant,
  installSkillCloudGrant
} from '../../skills/cloud/skill-cloud-grant-installation'
import { SkillRemoteInstallCancellation } from '../../skills/runtime-transfer/skill-remote-install-cancellation'
import { classifySkillCloudInstallTarget } from '../../skills/cloud/skill-cloud-install-target'
import { assertSkillCloudGrantVersion } from '../../skills/cloud/skill-cloud-grant-version'

import {
  supportsSkillRuntimeBundleInstall,
  supportsSkillRuntimeCancellation,
  supportsSkillRuntimeInstall
} from '../../skills/runtime-transfer/skill-runtime-capability'
import { callRuntimeEnvironment } from '../runtime-environments/requests/runtime-environment-transport-routing'
import { registerSkillInstallManagementIpcHandlers } from './skill-install-management-ipc-handlers'
import { handleMainWindowSkillIpc } from './skill-ipc-main-window'
import { sendBundleInstallProgress, sendSkillInstallProgress } from './skill-install-progress-ipc'
import {
  skillCloudBundlePackageVersionInstallSchema,
  skillCloudBundleShareInstallSchema,
  skillCloudInstallEnvironmentIdSchema,
  skillCloudPackageVersionInstallSchema,
  skillCloudShareInstallSchema
} from './skill-cloud-install-ipc-schemas'

import { getRuntimeEnvironmentRegistryRoot } from '../runtime-environments/catalog/runtime-environment-registry-root'
import { registerSharingHandlers } from './skill-sharing-ipc-handlers'

/** Discovery for Share; `skillDirectories` limits which stopped WSL roots it may read. */
export type SkillShareDiscover = (
  target?: z.infer<typeof SkillDiscoveryTargetSchema>,
  skillDirectories?: readonly string[]
) => Promise<SkillDiscoveryResult>

function registerCloudInstallHandlers(runtime: KnotportRuntimeService): void {
  const remoteInstallCancellation = new SkillRemoteInstallCancellation()
  const installAuthorizedGrant = async (
    grant: SkillCloudDownloadGrant,
    input:
      | z.infer<typeof skillCloudShareInstallSchema>
      | z.infer<typeof skillCloudPackageVersionInstallSchema>
  ) => {
    if (!input.environmentId || input.environmentId.startsWith('ssh:')) {
      return installSkillCloudGrant(runtime, grant, {
        ...input,
        operationId: input.operationId ?? randomUUID()
      })
    }
    const operationId = input.operationId ?? randomUUID()
    const signal = remoteInstallCancellation.begin(operationId)
    try {
      return await installSkillCloudGrant(runtime, grant, { ...input, operationId }, signal)
    } finally {
      remoteInstallCancellation.finish(operationId, signal)
    }
  }
  const installAuthorizedBundleGrant = async (
    grant: SkillCloudDownloadGrant,
    input:
      | z.infer<typeof skillCloudBundleShareInstallSchema>
      | z.infer<typeof skillCloudBundlePackageVersionInstallSchema>,
    onProgress: (progress: SkillBundleInstallProgress) => void
  ) => {
    if (!input.environmentId || input.environmentId.startsWith('ssh:')) {
      return installSkillBundleCloudGrant(
        runtime,
        grant,
        {
          ...input,
          operationId: input.operationId ?? randomUUID()
        },
        undefined,
        onProgress
      )
    }
    const operationId = input.operationId ?? randomUUID()
    const signal = remoteInstallCancellation.begin(operationId)
    try {
      return await installSkillBundleCloudGrant(
        runtime,
        grant,
        { ...input, operationId },
        signal,
        onProgress
      )
    } finally {
      remoteInstallCancellation.finish(operationId, signal)
    }
  }
  handleMainWindowSkillIpc('skills:resolveShare', (_event, shareId: unknown) =>
    runtime.resolveSkillShare(z.string().min(1).max(128).parse(shareId), {})
  )
  handleMainWindowSkillIpc('skills:installShare', async (event, value: unknown) => {
    const parsed = skillCloudShareInstallSchema.parse(value)
    const input = { ...parsed, operationId: parsed.operationId ?? randomUUID() }
    sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'authorizing' })
    if (
      input.environmentId &&
      !(await supportsSkillRuntimeInstall(getRuntimeEnvironmentRegistryRoot(), input.environmentId))
    ) {
      return { status: 'unsupported' as const, message: SKILL_INSTALL_UPDATE_REQUIRED_MESSAGE }
    }
    const installTarget = await classifySkillCloudInstallTarget(runtime, input)
    const grant = await runtime.createSkillDownloadGrant(input.shareId, {
      versionId: input.versionId,
      installTarget
    })
    if (grant.status === 'ok') {
      assertSkillCloudGrantVersion(grant.value, input.versionId)
      sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'installing' })
    }
    return grant.status === 'ok' ? installAuthorizedGrant(grant.value, input) : grant
  })
  handleMainWindowSkillIpc('skills:installBundleShare', async (event, value: unknown) => {
    const parsed = skillCloudBundleShareInstallSchema.parse(value)
    const input = { ...parsed, operationId: parsed.operationId ?? randomUUID() }
    sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'authorizing' })
    if (
      input.environmentId &&
      !input.environmentId.startsWith('ssh:') &&
      !(await supportsSkillRuntimeBundleInstall(
        getRuntimeEnvironmentRegistryRoot(),
        input.environmentId
      ))
    ) {
      return { status: 'unsupported' as const, message: SKILL_INSTALL_UPDATE_REQUIRED_MESSAGE }
    }
    const installTarget = await classifySkillCloudInstallTarget(runtime, input)
    const grant = await runtime.createSkillDownloadGrant(input.shareId, {
      versionId: input.versionId,
      installTarget
    })
    if (grant.status === 'ok') {
      assertSkillCloudGrantVersion(grant.value, input.versionId)
      sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'installing' })
    }
    return grant.status === 'ok'
      ? installAuthorizedBundleGrant(grant.value, input, (progress) =>
          sendBundleInstallProgress(event, progress)
        )
      : grant
  })
  handleMainWindowSkillIpc('skills:installPackageVersion', async (event, value: unknown) => {
    const parsed = skillCloudPackageVersionInstallSchema.parse(value)
    const input = { ...parsed, operationId: parsed.operationId ?? randomUUID() }
    sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'authorizing' })
    if (
      input.environmentId &&
      !(await supportsSkillRuntimeInstall(getRuntimeEnvironmentRegistryRoot(), input.environmentId))
    ) {
      return { status: 'unsupported' as const, message: SKILL_INSTALL_UPDATE_REQUIRED_MESSAGE }
    }
    const installTarget = await classifySkillCloudInstallTarget(runtime, input)
    const grant = await runtime.createSkillPackageVersionDownloadGrant(
      input.packageId,
      input.versionId,
      { installTarget }
    )
    if (grant.status === 'ok') {
      assertSkillCloudGrantVersion(grant.value, input.versionId)
      sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'installing' })
    }
    return grant.status === 'ok' ? installAuthorizedGrant(grant.value, input) : grant
  })
  handleMainWindowSkillIpc('skills:installBundlePackageVersion', async (event, value: unknown) => {
    const parsed = skillCloudBundlePackageVersionInstallSchema.parse(value)
    const input = { ...parsed, operationId: parsed.operationId ?? randomUUID() }
    sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'authorizing' })
    if (
      input.environmentId &&
      !input.environmentId.startsWith('ssh:') &&
      !(await supportsSkillRuntimeBundleInstall(
        getRuntimeEnvironmentRegistryRoot(),
        input.environmentId
      ))
    ) {
      return { status: 'unsupported' as const, message: SKILL_INSTALL_UPDATE_REQUIRED_MESSAGE }
    }
    const installTarget = await classifySkillCloudInstallTarget(runtime, input)
    const grant = await runtime.createSkillPackageVersionDownloadGrant(
      input.packageId,
      input.versionId,
      { installTarget }
    )
    if (grant.status === 'ok') {
      assertSkillCloudGrantVersion(grant.value, input.versionId)
      sendSkillInstallProgress(event, { operationId: input.operationId, phase: 'installing' })
    }
    return grant.status === 'ok'
      ? installAuthorizedBundleGrant(grant.value, input, (progress) =>
          sendBundleInstallProgress(event, progress)
        )
      : grant
  })
  handleMainWindowSkillIpc('skills:cancelInstall', async (_event, value: unknown) => {
    const input = z
      .object({
        operationId: z.string().min(1).max(128),
        environmentId: skillCloudInstallEnvironmentIdSchema.optional()
      })
      .strict()
      .parse(value)
    if (!input.environmentId || input.environmentId.startsWith('ssh:')) {
      return { cancelled: runtime.cancelSharedSkillInstall(input.operationId) }
    }
    const transferCancelled = remoteInstallCancellation.cancel(input.operationId)
    if (
      !(await supportsSkillRuntimeCancellation(
        getRuntimeEnvironmentRegistryRoot(),
        input.environmentId
      ))
    ) {
      return { cancelled: transferCancelled }
    }
    const response = await callRuntimeEnvironment(
      getRuntimeEnvironmentRegistryRoot(),
      input.environmentId,
      'skills.cancelInstall',
      { operationId: input.operationId },
      15_000
    ).catch(() => null)
    const installCancelled =
      response?.ok === true && response.result && typeof response.result === 'object'
        ? (response.result as { cancelled?: unknown }).cancelled === true
        : false
    return { cancelled: transferCancelled || installCancelled }
  })
  handleMainWindowSkillIpc('skills:getPackage', (_event, packageId: unknown) =>
    runtime.getSkillPackage(z.string().min(1).max(128).parse(packageId), {})
  )
  handleMainWindowSkillIpc('skills:listOwnedShares', () => runtime.listOwnedSkillShares({}))
  handleMainWindowSkillIpc('skills:revokeShare', (_event, shareId: unknown) =>
    runtime.revokeSkillShare(z.string().min(1).max(128).parse(shareId), {})
  )
  handleMainWindowSkillIpc('skills:deletePackage', (_event, packageId: unknown) =>
    runtime.deleteSkillPackage(z.string().min(1).max(128).parse(packageId), {})
  )
}

export function registerSkillCloudIpcHandlers(
  runtime: KnotportRuntimeService,
  discover: SkillShareDiscover
): void {
  registerSharingHandlers(runtime, discover)
  registerCloudInstallHandlers(runtime)
  registerSkillInstallManagementIpcHandlers(runtime)
}
