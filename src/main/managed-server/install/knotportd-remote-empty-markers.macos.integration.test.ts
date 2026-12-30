import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { knotportdLivenessProbeCommand, parseKnotportdLiveness } from './knotportd-remote-launch'
import {
  KNOTPORTD_PID_FILENAME,
  KNOTPORTD_READINESS_FILENAME
} from './knotportd-remote-host-support'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Without /proc the probe lists processes with ps; if that fails too it cannot prove the slot stopped.
it.skipIf(process.platform !== 'darwin')(
  'keeps a slot whose markers name no PID UNKNOWN when processes cannot be listed',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'knotportd-markers-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const versionDir = join(root, '.knotport-remote', 'knotportd-0.1.0+old')
    mkdirSync(versionDir, { recursive: true })
    writeFileSync(join(versionDir, KNOTPORTD_PID_FILENAME), '')
    writeFileSync(join(versionDir, KNOTPORTD_READINESS_FILENAME), '')

    const probe = knotportdLivenessProbeCommand(getRemoteHostPlatform('linux-x64'), versionDir)
    const answer = (prefix: string): string =>
      parseKnotportdLiveness(
        execFileSync('/bin/sh', ['-c', `${prefix} ${probe}`], { encoding: 'utf8' })
      )
    expect(answer('ps() { return 127; };')).toBe('UNKNOWN')
    // The same slot is DEAD once ps works, so the failed listing alone decides.
    expect(answer('')).toBe('DEAD')
  }
)
