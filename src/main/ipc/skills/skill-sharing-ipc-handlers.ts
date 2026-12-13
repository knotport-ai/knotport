import { join } from 'node:path'
import { app } from 'electron'
import { z } from 'zod'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { SkillSharePreparationService } from '../../skills/sharing/skill-share-preparation'
import { handleMainWindowSkillIpc } from './skill-ipc-main-window'
import {
  skillSharePrepareIpcSchema,
  skillSharePublishIpcSchema
} from './skill-share-publishing-ipc-schemas'
import type { SkillShareDiscover } from './skill-cloud-ipc-handlers'

export function registerSharingHandlers(
  runtime: KnotportRuntimeService,
  discover: SkillShareDiscover
): void {
  const preparations = new SkillSharePreparationService(
    join(app.getPath('userData'), 'skill-share-preparations'),
    {
      findOwnedPackageId: (name, request) => runtime.findOwnedSkillPackageId(name, request),
      publishVersion: (request) => runtime.publishSkillPackageVersion(request),
      createShare: (packageId, request) => runtime.createSkillPackageShare(packageId, request)
    },
    { installStateDirectory: join(app.getPath('userData'), 'skill-installs') }
  )
  handleMainWindowSkillIpc('skills:prepareShare', async (_event, value: unknown) => {
    const input = skillSharePrepareIpcSchema.parse(value)
    const result = await discover(input.target, input.skillDirectories)
    const requested = new Set(input.skillIds)
    const skills = result.skills.filter((candidate) => requested.has(candidate.id))
    if (skills.length !== requested.size) {
      throw new Error('skill-share-source-not-found')
    }
    return preparations.prepare({
      sources: skills.map((skill) => ({ id: skill.name, sourceDirectory: skill.directoryPath })),
      bundleName: input.bundleName,
      description:
        skills.length === 1 ? (skills[0].description ?? '') : `${skills.length} shared skills`,
      packageId: input.packageId
    })
  })
  handleMainWindowSkillIpc('skills:publishShare', async (event, value: unknown) => {
    const input = skillSharePublishIpcSchema.parse(value)
    return preparations.publish(input, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('skills:shareProgress', progress)
      }
    })
  })
  handleMainWindowSkillIpc('skills:cancelShare', (_event, id: unknown) => {
    preparations.cancel(z.string().uuid().parse(id))
  })
  handleMainWindowSkillIpc('skills:releaseShare', async (_event, id: unknown) => {
    await preparations.release(z.string().uuid().parse(id))
  })
}
