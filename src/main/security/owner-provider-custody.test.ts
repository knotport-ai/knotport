import { ACP_LAUNCH_SPECS } from '../acp/launch/acp-launch-registry'
import { expect, it, vi } from 'vitest'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../antigravity/antigravity-acp-launch-spec'
import { GEMINI_LAUNCH_SPEC } from '../gemini/gemini-acp-launch-spec'
import { HERMES_LAUNCH_SPEC } from '../hermes/hermes-acp-launch-spec'
import type { AcpStructuredLaunch } from '../acp/launch/acp-structured-launch-resolution'
import { acpProcessEnvironment } from '../acp/launch/acp-structured-launch-resolution'
import { decideAcpOwnerLaunch } from '../acp/session/start/acp-ordinary-owner-launch'
import {
  ordinaryOwnerLaunch,
  ordinaryOwnerToolMode,
  recordOrdinaryOwnerSend,
  reserveOrdinaryOwnerLaunch
} from './ordinary-owner-execution'

const desktop = vi.hoisted(() => ({ version: '0.1.0-preview.6' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => desktop.version, getAppPath: () => '/fixture' })
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => '/fixture',
  isPackagedDesktop: () => true
}))
vi.mock('../startup/profile-startup/packaged-preview-identity', () => ({
  readPackagedPreviewMetadata: () => ({ macFixedAcceptance: 'preview' })
}))

let id = 0
function fixture(spec: AcpStructuredLaunch['spec'], mode: 'ask' | 'full-access') {
  const sessionId = `owner-custody-${++id}`
  let live = true
  expect(ordinaryOwnerToolMode(spec.agent, mode, mode)).toBe(true)
  recordOrdinaryOwnerSend(sessionId, 'current-input', () => live)
  reserveOrdinaryOwnerLaunch(sessionId, 'current-input', 'spawn', 1, true, undefined, mode)
  const grant = ordinaryOwnerLaunch(sessionId, 'spawn')
  expect(grant).toBeDefined()
  const launch = {
    spec,
    sandbox: { sessionId, actsFor: 'owner', ordinaryOwnerLaunch: grant },
    fullAccess: mode === 'full-access',
    env: { KNOTPORT_TERMINAL_HANDLE: 'fixture', KNOTPORT_AGENT_CAPABILITY_TOKEN: 'fixture' },
    envToDelete: []
  } as unknown as AcpStructuredLaunch
  return {
    launch,
    sessionId,
    grant,
    revoke: () => {
      live = false
    }
  }
}

it.each(['ask', 'full-access'] as const)(
  'uses one custody decision in %s across registered providers',
  (mode) => {
    const dedicated = fixture(GEMINI_LAUNCH_SPEC, mode)
    expect(decideAcpOwnerLaunch(dedicated.launch, mode, 'darwin')).toEqual({
      kind: 'native',
      grant: dedicated.grant
    })
    // Concrete host program selection is independent of whether its execution resources are shared.
    expect(
      decideAcpOwnerLaunch(
        {
          ...dedicated.launch,
          spec: { ...dedicated.launch.spec, hostBackend: ANTIGRAVITY_LAUNCH_SPEC.hostBackend }
        },
        mode,
        'darwin'
      ).kind
    ).toBe('native')
    for (const [spec, reason] of [
      [ANTIGRAVITY_LAUNCH_SPEC, 'shared-server'],
      [HERMES_LAUNCH_SPEC, 'shared-tools']
    ] as const) {
      const owner = fixture(spec, mode)
      const mixed = { ...owner.launch, sandbox: { ...owner.launch.sandbox, tainted: true } }
      expect(decideAcpOwnerLaunch(owner.launch, mode, 'darwin')).toEqual({
        kind: 'protected',
        reason
      })
      expect(decideAcpOwnerLaunch(mixed, mode, 'darwin').kind).toBe('protected')
      expect(
        acpProcessEnvironment(owner.launch).env.KNOTPORT_AGENT_CAPABILITY_TOKEN
      ).toBeUndefined()
      expect(owner.grant?.claimed).toBe(false)
    }
  }
)

it('denies revoked, mixed, competing or unavailable process custody using the same owner record', () => {
  const ask = fixture(GEMINI_LAUNCH_SPEC, 'ask')
  for (const change of [
    { sandbox: { ...ask.launch.sandbox, sessionId: 'another-chat' } },
    { sandbox: { ...ask.launch.sandbox, actsFor: 'non_owner' } },
    { sandbox: { ...ask.launch.sandbox, tainted: true } },
    { sandbox: { ...ask.launch.sandbox, blockOwnerHostWrites: true } },
    { sandbox: { ...ask.launch.sandbox, workspaceSandboxEnabled: true } },
    { kept: 'only' },
    { fullAccess: true }
  ] as const) {
    expect(decideAcpOwnerLaunch({ ...ask.launch, ...change }, 'ask', 'darwin').kind).toBe(
      'protected'
    )
  }
  expect(decideAcpOwnerLaunch(ask.launch, 'full-access', 'darwin').kind).toBe('protected')
  expect(decideAcpOwnerLaunch(ask.launch, 'ask', 'linux').kind).toBe('protected')
  desktop.version = '0.1.0-nightly.6'
  expect(decideAcpOwnerLaunch(ask.launch, 'ask', 'darwin').kind).toBe('protected')
  desktop.version = '0.1.0-preview.6'
  expect(decideAcpOwnerLaunch({ ...ask.launch, sandbox: undefined }, 'ask', 'darwin').kind).toBe(
    'protected'
  )
  ask.revoke()
  expect(decideAcpOwnerLaunch(ask.launch, 'ask', 'darwin').kind).toBe('protected')
})

it('leaves native no-picker settings alone while preserving explicit manual limits', () => {
  expect(ordinaryOwnerToolMode('pi', undefined, undefined)).toBe(true)
  expect(ordinaryOwnerToolMode('pi', 'ask', undefined)).toBe(false)
  expect(ordinaryOwnerToolMode('aug', 'ask', 'own')).toBe(false)
})

it.each(ACP_LAUNCH_SPECS)('checks registered ACP custody and permissions for $agent', (spec) => {
  for (const mode of ['ask', 'full-access'] as const) {
    if (!ordinaryOwnerToolMode(spec.agent, mode, mode)) {
      expect(spec.agent).toBe('aug') // Its native surface exposes only its own settings.
      continue
    }
    const { launch } = fixture(spec, mode)
    const result = decideAcpOwnerLaunch(launch, mode, 'darwin')
    const nativeMapping =
      !spec.permissionModeConfig || spec.permissionModeConfig.values[mode] !== undefined
    expect(result.kind === 'native').toBe(
      nativeMapping && !spec.sharedServer && !spec.sharedToolProcess
    )
  }
})
