import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  KNOTPORTD_MOBILE_WEB_MANIFEST,
  KNOTPORTD_SERVER_TARGET_FILENAME,
  KNOTPORTD_VERSION,
  LEGACY_KNOTPORTD_NAMING_DATA,
  knotportdArtifactFilenames,
  knotportdMobileWebAssetFilenames
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { knotportdStandaloneArtifactFilenames } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-artifacts'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { knotportdAgentBrowserNativeName } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readKnotportdArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listKnotportdArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${KNOTPORTD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listKnotportdArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  const standaloneBin = (await pathExists('knotportd.exe'))
    ? 'knotportd.exe'
    : (await pathExists('knotportd'))
      ? 'knotportd'
      : null
  if (standaloneBin) {
    if (
      (await pathExists(KNOTPORTD_SERVER_TARGET_FILENAME)) &&
      (await pathExists(KNOTPORTD_MOBILE_WEB_MANIFEST))
    ) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse((await readFile(join(directory, KNOTPORTD_SERVER_TARGET_FILENAME), 'utf8')).trim())
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = knotportdAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const filenames = knotportdStandaloneArtifactFilenames(
        target,
        knotportdMobileWebAssetFilenames(
          await readFile(join(directory, KNOTPORTD_MOBILE_WEB_MANIFEST), 'utf8')
        ),
        await pathExists(LEGACY_KNOTPORTD_NAMING_DATA)
      )
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return filenames
    }
    const exeSuffix = standaloneBin.endsWith('.exe') ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/knotport-terminal-host${exeSuffix}`,
      `bin/knotport-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, KNOTPORTD_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = knotportdAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = knotportdArtifactFilenames(
    target,
    knotportdMobileWebAssetFilenames(
      await readFile(join(directory, KNOTPORTD_MOBILE_WEB_MANIFEST), 'utf8')
    ),
    await pathExists(LEGACY_KNOTPORTD_NAMING_DATA)
  )
  if (existsSync(join(directory, browser))) {
    filenames.push(browser)
  }
  return filenames
}
