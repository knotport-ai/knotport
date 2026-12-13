import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  KNOTPORTD_VERSION,
  knotportdArtifactFilenames
} from '../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts.ts'
import { knotportdStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-standalone-artifacts.ts'
import { readKnotportdMobileWebAssetFilenames } from './knotportd-mobile-web-bundle.mjs'

/** Identify the runtime by the executableSha256 field in .runtime-node. */
export function computeKnotportdFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? knotportdStandaloneArtifactFilenames(
        target,
        readKnotportdMobileWebAssetFilenames(artifactDir)
      )
    : knotportdArtifactFilenames(target, readKnotportdMobileWebAssetFilenames(artifactDir))
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/knotportd-distribution/knotportd-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts.ts'
      throw new Error(
        `knotportd declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'KNOTPORTD_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    hash.update(readFileSync(artifactPath))
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${KNOTPORTD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}
