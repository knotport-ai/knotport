import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { knotportdLivenessProbeCommand, parseKnotportdLiveness } from './knotportd-remote-launch'
import { KNOTPORTD_PID_FILENAME } from './knotportd-remote-host-support'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Slim Linux images ship no ps; after a reboot the recorded PID often names a new process (#34149).
it.runIf(process.platform === 'linux')(
  'reads argv from /proc on a host without ps, so a reused PID is DEAD and the slot is LIVE',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'knotportd-shell-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const versionDir = join(root, '.knotport-remote', 'knotportd-0.2.0+bb01')
    mkdirSync(versionDir, { recursive: true })

    const probe = knotportdLivenessProbeCommand(getRemoteHostPlatform('linux-x64'), versionDir)
    const livenessWithoutPs = (): string =>
      parseKnotportdLiveness(
        execFileSync('/bin/sh', ['-c', `ps() { return 127; }; ${probe}`], { encoding: 'utf8' })
      )
    const stranger = spawn('/bin/sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
    const slot = spawn(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 30000)', join(versionDir, 'knotportd.js')],
      { stdio: 'ignore' }
    )
    try {
      writeFileSync(join(versionDir, KNOTPORTD_PID_FILENAME), String(stranger.pid))
      expect(livenessWithoutPs()).toBe('DEAD')
      writeFileSync(join(versionDir, KNOTPORTD_PID_FILENAME), String(slot.pid))
      expect(livenessWithoutPs()).toBe('LIVE')
    } finally {
      stranger.kill('SIGKILL')
      slot.kill('SIGKILL')
    }
  }
)
