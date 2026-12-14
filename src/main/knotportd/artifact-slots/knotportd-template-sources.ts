import { dirname, join } from 'node:path'
import {
  KNOTPORTD_TEMPLATE_TARGETS_DIR,
  LEGACY_KNOTPORTD_NAMING_DATA,
  isKnotportdExecutableArtifact,
  knotportdArtifactFilenames,
  knotportdTemplateCommonFilenames,
  knotportdTemplatePackagedRipgrep,
  knotportdTemplateTargetFilenames
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import {
  knotportdStandaloneArtifactFilenames,
  knotportdStandaloneTemplateCommonFilenames,
  knotportdStandaloneTemplateTargetFilenames
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-artifacts'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { ArtifactSource, ExpectedSha256 } from './knotportd-artifact-source-verification'
import {
  isStandaloneBunTemplateManifest,
  resolveManifestTarget,
  type KnotportdTemplateManifest
} from './knotportd-template-manifest'
import { KnotportdHostUnsupportedError } from '../diagnostics/knotportd-host-unavailable'

export function resolveTemplateArtifactSources(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: KnotportdTemplateManifest,
  mobileWebAssets: readonly string[]
): ArtifactSource[] {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, KNOTPORTD_TEMPLATE_TARGETS_DIR, resolvedTarget)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new KnotportdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Knotport server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new KnotportdHostUnsupportedError(
      `Packaged knotportd template does not support ${target}`
    )
  }
  const packagedRipgrep = knotportdTemplatePackagedRipgrep(
    manifest.schemaVersion,
    resolvedTarget,
    targetManifest.packagedRipgrep
  )
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const includeLegacyNamingData = Object.hasOwn(manifest.commonSha256, LEGACY_KNOTPORTD_NAMING_DATA)
  const shared = manifest.packagedCommonPaths
  const targetFiles = new Set(
    standalone
      ? knotportdStandaloneTemplateTargetFilenames(resolvedTarget)
      : knotportdTemplateTargetFilenames(resolvedTarget)
  )
  const allFilenames = standalone
    ? knotportdStandaloneArtifactFilenames(resolvedTarget, mobileWebAssets, includeLegacyNamingData)
    : knotportdArtifactFilenames(resolvedTarget, mobileWebAssets, includeLegacyNamingData)
  const required = allFilenames.map((filename) => {
    const rel = shared && Object.hasOwn(shared, filename) ? shared[filename] : undefined
    const root =
      rel || filename === packagedRipgrep
        ? dirname(templateDir)
        : targetFiles.has(filename)
          ? targetDir
          : templateDir
    return {
      filename,
      path: join(root, ...(rel ?? filename).split('/')),
      executable: isKnotportdExecutableArtifact(filename)
    }
  })
  if (!targetManifest.browserName) {
    return required
  }
  return [
    ...required,
    {
      filename: targetManifest.browserName,
      path: join(
        targetManifest.packagedBrowser ? dirname(templateDir) : targetDir,
        targetManifest.browserName
      ),
      executable: true
    }
  ]
}

export function resolveExpectedTemplateSha256(
  target: NodeRuntimeTarget,
  manifest: KnotportdTemplateManifest,
  mobileWebAssets: readonly string[]
): Map<string, ExpectedSha256> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new KnotportdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Knotport server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new KnotportdHostUnsupportedError(
      `Packaged knotportd template does not support ${target}`
    )
  }
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const includeLegacyNamingData = Object.hasOwn(manifest.commonSha256, LEGACY_KNOTPORTD_NAMING_DATA)
  const expected = new Map<string, ExpectedSha256>()
  const commonFiles = standalone
    ? knotportdStandaloneTemplateCommonFilenames(mobileWebAssets, includeLegacyNamingData)
    : knotportdTemplateCommonFilenames(mobileWebAssets, includeLegacyNamingData)
  for (const filename of commonFiles) {
    const sha256 = manifest.commonSha256[filename]
    if (!sha256) {
      throw new Error(`Packaged knotportd template manifest omits ${filename}`)
    }
    expected.set(filename, { sha256, label: `knotportd template ${filename}` })
  }
  const targetFiles = standalone
    ? knotportdStandaloneTemplateTargetFilenames(resolvedTarget)
    : knotportdTemplateTargetFilenames(resolvedTarget)
  for (const filename of targetFiles) {
    const sha256 = targetManifest.files[filename]
    if (!sha256) {
      throw new Error(`Packaged knotportd template manifest omits ${target} ${filename}`)
    }
    expected.set(filename, { sha256, label: `${target} ${filename}` })
  }
  if (targetManifest.browserName && targetManifest.browserSha256) {
    if (expected.has(targetManifest.browserName)) {
      throw new Error(
        `Packaged knotportd template ${target} browser name collides with a slot file`
      )
    }
    expected.set(targetManifest.browserName, {
      sha256: targetManifest.browserSha256,
      label: `${target} browser`
    })
  }
  return expected
}
