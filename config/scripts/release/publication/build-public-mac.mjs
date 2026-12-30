import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, stringify } from 'yaml'
import {
  buildRecipe,
  environmentForBuild,
  readInventory,
  runBuild
} from '../../desktop-distribution/macos/contributor-unsigned.mjs'
import { createUpdateManifestReleaseInfo } from './update-manifest-release-info.cjs'
import { verifyPublicMacDmg } from './public-mac-dmg.mjs'
import { blockmapName, verifyBlockmapMatchesArchive } from './public-mac-blockmap.mjs'
import { releaseBuildFeedUrl } from './public-release-r2-plan.mjs'

const root = resolve(import.meta.dirname, '../../../..')

export function publicRecipe(platform, arch) {
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new Error('A native Apple silicon Mac is required')
  }
  return {
    ...buildRecipe(platform, arch),
    pack: [
      'pnpm',
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.public-mac.config.cjs',
      '--mac',
      '--arm64',
      '--publish',
      'never'
    ]
  }
}

// The builder's releaseInfo schema does not accept minimumSystemVersion. Add the
// Darwin equivalent of macOS 13.5 only to the finished, validated updater feed.
const darwinFloor = '22.6.0'
export async function finalizePublicRelease(directory, version, verifyInstaller) {
  const { manifest, size } = await inspectRelease(directory, version, true)
  const file = join(directory, 'latest-mac.yml')
  manifest.files[0].size = size
  writeFileSync(
    file,
    stringify({ ...manifest, minimumSystemVersion: darwinFloor }, { lineWidth: 0 })
  )
  await verifyPublicRelease(directory, version, verifyInstaller)
}

export async function verifyPublicRelease(
  directory,
  version,
  verifyInstaller = verifyPublicMacDmg
) {
  const { installerPath } = await inspectRelease(directory, version, false)
  await verifyInstaller(installerPath)
}

async function inspectRelease(directory, version, finalizing) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Expected a stable version')
  }
  const zip = `Knotport-${version}-arm64-mac.zip`
  const dmg = `Knotport-${version}-arm64.dmg`
  const manifest = parse(readFileSync(join(directory, 'latest-mac.yml'), 'utf8'))
  if (
    manifest.minimumSystemVersion !== darwinFloor &&
    !(finalizing && manifest.minimumSystemVersion === undefined)
  ) {
    throw new Error(`Public update manifest requires minimumSystemVersion ${darwinFloor}`)
  }
  const info = manifest.files?.[0]
  const protocol = createUpdateManifestReleaseInfo().vendor.daemonProtocolVersion
  if (
    manifest.version !== version ||
    manifest.vendor?.daemonProtocolVersion !== protocol ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== 1 ||
    info?.url !== zip ||
    (manifest.path !== undefined && manifest.path !== zip)
  ) {
    throw new Error('Unexpected update manifest version, protocol or archive')
  }
  const archive = statSync(join(directory, zip))
  const installerPath = join(directory, dmg)
  const installer = statSync(installerPath)
  if (
    !archive.isFile() ||
    !installer.isFile() ||
    !installer.size ||
    !archive.size ||
    (info.size !== archive.size && !(finalizing && info.size === undefined))
  ) {
    throw new Error('Missing installer or incorrect archive size')
  }
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(join(directory, zip))) {
    hash.update(chunk)
  }
  const digest = hash.digest('base64')
  if (info.sha512 !== digest || (manifest.sha512 !== undefined && manifest.sha512 !== digest)) {
    throw new Error('Update archive digest mismatch')
  }
  // Installed apps plan differential downloads from this file; without it every update is a full download.
  await verifyBlockmapMatchesArchive(
    join(directory, zip),
    join(directory, blockmapName(zip)),
    archive.size
  )
  return { manifest, size: archive.size, installerPath }
}

export async function buildPublicMac(file, identity) {
  const recipe = publicRecipe(process.platform, process.arch)
  if (!file || !isAbsolute(file)) {
    throw new Error('Supply --inventory with the absolute path to the reviewed release inventory')
  }
  // Unset keeps the app's default update CDN; `off` ships GitHub Releases alone.
  const updateFeed = releaseBuildFeedUrl(process.env.KNOTPORT_UPDATE_CDN_URL)
  const env = {
    ...environmentForBuild(process.env),
    KNOTPORT_BUILD_IDENTITY: 'stable',
    // The app compares its own signature with this team before it may update itself.
    APPLE_TEAM_ID: identity.team,
    ...(updateFeed ? { KNOTPORT_UPDATE_CDN_URL: updateFeed } : {})
  }
  // Only the packaging process receives the signing and notarization environment.
  await runBuild(root, recipe, readInventory(file), (program, args) => {
    const packaging = args.includes('electron-builder')
    execFileSync(program, args, {
      cwd: root,
      stdio: 'inherit',
      env: packaging
        ? { ...process.env, CSC_NAME: identity.hash, KNOTPORT_BUILD_IDENTITY: 'stable' }
        : env
    })
  })
}

// Keep the original local build command on the same preflight and verification path.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  execFileSync(
    process.execPath,
    [
      join(import.meta.dirname, 'release-mac.mjs'),
      'build',
      '--version',
      version,
      ...process.argv.slice(2)
    ],
    { stdio: 'inherit' }
  )
}
