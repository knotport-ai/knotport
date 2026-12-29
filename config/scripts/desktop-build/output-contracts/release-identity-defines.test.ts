import { expect, it } from 'vitest'
import { releaseIdentityDefines } from '../../../build-plugins/release-identity-defines'

const TEAM = 'ABCDE12345'

it('names the signing team in stable releases only', () => {
  const team = (env: Record<string, string>) => releaseIdentityDefines(env).KNOTPORT_MAC_TEAM_ID
  expect(team({ KNOTPORT_BUILD_IDENTITY: 'stable', APPLE_TEAM_ID: ` ${TEAM}\n` })).toBe(`"${TEAM}"`)
  expect(team({ KNOTPORT_BUILD_IDENTITY: 'stable' })).toBe('null')
  expect(team({ KNOTPORT_BUILD_IDENTITY: 'stable', APPLE_TEAM_ID: 'not a team' })).toBe('null')
  expect(team({ KNOTPORT_BUILD_IDENTITY: 'nightly', APPLE_TEAM_ID: TEAM })).toBe('null')
  expect(team({ APPLE_TEAM_ID: TEAM })).toBe('null')
})

it('keeps the release channel and nightly hardening as they were', () => {
  expect(releaseIdentityDefines({ KNOTPORT_NIGHTLY_OWNER_HARDENING: '1' })).toEqual({
    KNOTPORT_BUILD_IDENTITY: 'null',
    KNOTPORT_MAC_TEAM_ID: 'null',
    KNOTPORT_NIGHTLY_OWNER_HARDENING: 'false'
  })
  expect(
    releaseIdentityDefines({
      KNOTPORT_BUILD_IDENTITY: 'nightly',
      KNOTPORT_NIGHTLY_OWNER_HARDENING: '1'
    })
  ).toMatchObject({
    KNOTPORT_BUILD_IDENTITY: '"nightly"',
    KNOTPORT_NIGHTLY_OWNER_HARDENING: 'true'
  })
  expect(releaseIdentityDefines({ KNOTPORT_BUILD_IDENTITY: 'canary' })).toMatchObject({
    KNOTPORT_BUILD_IDENTITY: 'null'
  })
})
