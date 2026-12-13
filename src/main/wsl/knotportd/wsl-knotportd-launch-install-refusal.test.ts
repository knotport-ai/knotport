// @knotport-isolated-worker -- vi.mock stands in for the deploy's distro hold, recovery and install steps.
// #49559: the launch connect never installs a server, never keeps a distro held for one, and its
// refusal is quiet so the host stays neutral.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KnotportdHostTransport } from '../../managed-server/install/knotportd-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import {
  isQuietConnectFailure,
  WslKnotportdNotInstalledError
} from './wsl-knotportd-connection-errors'
import { wslConnectDeploySpawns } from './wsl-knotportd-connect-stop-fence'
import { deployAndLaunchWslKnotportd } from './wsl-knotportd-deploy'

type Steps = {
  held: 'spawned' | 'adopted'
  active: string | null
  materialize: ReturnType<typeof vi.fn>
}
const steps = vi.hoisted((): Steps => ({
  held: 'spawned',
  active: null,
  materialize: vi.fn(async () => '/tmp/knotportd')
}))
vi.mock('./wsl-knotportd-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: steps.active }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: steps.held, linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/lifecycle/knotportd-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedKnotportdSlot: () => ({})
}))
vi.mock('./wsl-knotportd-connect-state-snapshot', () => ({
  wslKnotportdConnectStateHints: () => ({ instanceLock: () => undefined })
}))
vi.mock('../../managed-server/activation/knotportd-activation-recovery', () => ({
  recoverInterruptedKnotportdActivation: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-knotportd-instance-adoption', () => ({
  adoptUnrecordedWslKnotportd: async () => ({ outcome: 'none' })
}))
vi.mock('../../knotportd/artifact-slots/knotportd-artifact-materializer', () => ({
  materializeKnotportdArtifact: steps.materialize
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps never use it
const transport = {} as KnotportdHostTransport

function holder(): { holder: WslDistroHolder; release: ReturnType<typeof vi.fn> } {
  const release = vi.fn(async () => ({ state: 'none' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal only releases
  return { holder: { release } as unknown as WslDistroHolder, release }
}

const deploy = (fake: WslDistroHolder) =>
  deployAndLaunchWslKnotportd('Ubuntu', {
    holder: fake,
    requireInstalled: true,
    createTransport: () => transport,
    readRegistryId: async () => null
  })

beforeEach(() => {
  steps.held = 'spawned'
  steps.active = null
  steps.materialize.mockClear()
})

describe('launch connect install refusal', () => {
  it('refuses before materializing anything and lets go of the holder it spawned', async () => {
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslKnotportdNotInstalledError)
    expect(steps.materialize).not.toHaveBeenCalled()
    expect(fake.release).toHaveBeenCalledWith('Ubuntu')
  })

  it('keeps a holder it only adopted: that one predates this connect', async () => {
    steps.held = 'adopted'
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslKnotportdNotInstalledError)
    expect(fake.release).not.toHaveBeenCalled()
  })

  it('is quiet, and rides with a no-boot connect into its deploy options', () => {
    expect(isQuietConnectFailure(new WslKnotportdNotInstalledError('Ubuntu'))).toBe(true)
    const spawns = wslConnectDeploySpawns(
      'Ubuntu',
      transport,
      {},
      { requireRunning: async () => true, requireInstalled: true }
    )
    expect(spawns.options.requireInstalled).toBe(true)
    spawns.dispose()
    expect(wslConnectDeploySpawns('Ubuntu', transport, {}, {}).options.requireInstalled).toBe(
      undefined
    )
  })
})

describe('Add progress stages', () => {
  it('never says the distro is starting: an Add reports a real boot before the deploy runs', async () => {
    const onStage = vi.fn()
    await expect(
      deployAndLaunchWslKnotportd('Ubuntu', {
        holder: holder().holder,
        requireInstalled: true,
        createTransport: () => transport,
        readRegistryId: async () => null,
        onStage
      })
    ).rejects.toBeInstanceOf(WslKnotportdNotInstalledError)
    expect(onStage).not.toHaveBeenCalledWith('starting-distro')
  })
})
