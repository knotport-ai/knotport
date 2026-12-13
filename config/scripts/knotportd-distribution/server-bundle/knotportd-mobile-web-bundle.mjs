import { cpSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import {
  KNOTPORTD_MOBILE_WEB_DIR,
  KNOTPORTD_MOBILE_WEB_MANIFEST,
  knotportdMobileWebAssetFilenames
} from '../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts.ts'

const { MOBILE_WEB_BUNDLE_DIR, assertMobileWebBundleBuilt } = createRequire(import.meta.url)(
  '../../desktop-distribution/runtime-verification/verify-packaged-mobile-web-bundle.cjs'
)
const { assertNoDarkOutputOfOffSwitches } = createRequire(import.meta.url)(
  '../../../dark-build-switches.cjs'
)

// Require a fresh built page as beforePack does: a knotportd package without it cannot serve phones.
export function stageKnotportdMobileWebBundle(outputDir, bundleDir = MOBILE_WEB_BUNDLE_DIR) {
  // The release template refuses the variable itself.
  assertNoDarkOutputOfOffSwitches([bundleDir])
  assertMobileWebBundleBuilt(bundleDir)
  // The guard refuses unlisted files, so the tree is the manifest, its assets and catalogs, and a dark marker.
  cpSync(bundleDir, join(outputDir, ...KNOTPORTD_MOBILE_WEB_DIR.split('/')), { recursive: true })
}

export function readKnotportdMobileWebAssetFilenames(packageDir) {
  return knotportdMobileWebAssetFilenames(
    readFileSync(join(packageDir, ...KNOTPORTD_MOBILE_WEB_MANIFEST.split('/')), 'utf8')
  )
}
