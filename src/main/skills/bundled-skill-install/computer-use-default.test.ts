import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { makeSkillHome, removeSkillHomes } from './testing/bundled-skill-home'
import { previewBundledSkillInstall, installBundledSkills } from './bundled-skill-installation'

afterEach(removeSkillHomes)

it('installs the shipped Computer Use skill in fresh shared and detected agent homes', async () => {
  const { home, state } = await makeSkillHome()
  const name = 'knotport-computer-use'
  const input = {
    destination: { scope: 'global' as const, homeDirectory: home },
    agents: ['claude'] as const,
    stateDirectory: state,
    names: [name]
  }
  const plan = await previewBundledSkillInstall(input)
  expect(plan.skills.map((s) => s.name)).toEqual([name])
  expect(
    plan.skills[0].ops.every(
      (op) => op.observed.kind === 'absent' && ['write', 'link', 'copy'].includes(op.kind)
    )
  ).toBe(true)
  await installBundledSkills(input, plan.planDigest)
  for (const root of ['.agents', '.claude']) {
    expect(await readFile(join(home, root, 'skills', name, 'SKILL.md'), 'utf8')).toContain(
      'name: knotport-computer-use'
    )
  }
  const next = await previewBundledSkillInstall(input)
  expect(next.skills[0].ops.every((op) => op.kind === 'keep')).toBe(true)
})
