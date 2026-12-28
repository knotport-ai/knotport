import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { assembleKnotportdArtifact } from '../../../../src/main/knotportd/artifact-slots/knotportd-artifact-materializer'
import { pinnedNodeRuntimeAsset } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import {
  KNOTPORTD_CLI_ENTRY_FILENAME,
  KNOTPORTD_MOBILE_WEB_MANIFEST,
  KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME,
  KNOTPORTD_SERVER_TARGET_FILENAME,
  KNOTPORTD_TEMPLATE_MANIFEST_FILENAME,
  KNOTPORTD_TEMPLATE_TARGETS_DIR,
  knotportdMobileWebAssetFilenames,
  knotportdTemplateCommonFilenames,
  knotportdTemplateTargetFilenames
} from '../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts.ts'

const require = createRequire(import.meta.url)
const { compactPackagedKnotportdTemplate } = require('./compact-packaged-knotportd-template.cjs')
const {
  shareMobileWebBundle
} = require('../../desktop-distribution/macos/macos-package-trimming.cjs')

const TARGET = 'darwin-arm64'
const FONT = 'out/mobile-web/assets/geist-latin.woff2'
const PAGE_MANIFEST = JSON.stringify({
  assets: [
    { path: 'index.html', brotliByteLength: 1 },
    { path: 'assets/app.js', brotliByteLength: 1 },
    { path: 'assets/geist-latin.woff2' },
    { path: 'assets/icon.png' }
  ],
  catalogs: [{ path: 'catalogs/ja.json' }]
})
const PAGE_FILES = [
  KNOTPORTD_MOBILE_WEB_MANIFEST,
  ...knotportdMobileWebAssetFilenames(PAGE_MANIFEST)
].sort()

let root
let resourcesDir
let templateDir

const at = (directory, filename) => join(directory, ...filename.split('/'))
const shared = (filename) => at(join(resourcesDir, 'app.asar.unpacked'), filename)
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const templateManifest = () =>
  JSON.parse(readFileSync(join(templateDir, KNOTPORTD_TEMPLATE_MANIFEST_FILENAME), 'utf8'))
const restore = (cacheRoot = join(root, 'cache')) =>
  assembleKnotportdArtifact({ templateDir, cacheRoot, target: TARGET })

function write(path, contents) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

// Bytes that are not valid UTF-8, so a copy that decodes text would change them.
function contents(filename) {
  if (filename === KNOTPORTD_MOBILE_WEB_MANIFEST) {
    return PAGE_MANIFEST
  }
  if (filename === KNOTPORTD_SERVER_TARGET_FILENAME) {
    return `${TARGET}\n`
  }
  if (filename === KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME) {
    return `${pinnedNodeRuntimeAsset(TARGET).executableSha256}\n`
  }
  return Buffer.concat([Buffer.from([0xff, 0x00, 0xfe]), Buffer.from(filename)])
}

/** Slash-separated on every system, like the names in the template manifest. */
function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knotportd-shared-page-'))
  resourcesDir = join(root, 'Resources')
  templateDir = join(resourcesDir, 'knotportd-template')
  const commonSha256 = {}
  const common = knotportdTemplateCommonFilenames(knotportdMobileWebAssetFilenames(PAGE_MANIFEST))
  for (const filename of common) {
    write(at(templateDir, filename), contents(filename))
    commonSha256[filename] = sha256(at(templateDir, filename))
    if (filename.startsWith('out/')) {
      write(shared(filename), contents(filename))
    }
  }
  const files = {}
  const targetDir = join(templateDir, KNOTPORTD_TEMPLATE_TARGETS_DIR, TARGET)
  for (const filename of knotportdTemplateTargetFilenames(TARGET)) {
    write(at(targetDir, filename), contents(filename))
    files[filename] = sha256(at(targetDir, filename))
  }
  write(
    join(templateDir, KNOTPORTD_TEMPLATE_MANIFEST_FILENAME),
    JSON.stringify({ schemaVersion: 3, commonSha256, targets: { [TARGET]: { files } } })
  )
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

it('keeps one phone page in the app and restores all of it in a server package', async () => {
  const before = await restore(join(root, 'cache-before'))

  shareMobileWebBundle(resourcesDir, TARGET)

  expect(existsSync(join(templateDir, 'out/mobile-web'))).toBe(false)
  expect(templateManifest()).toMatchObject({
    schemaVersion: 5,
    packagedCommonPaths: Object.fromEntries(
      PAGE_FILES.map((filename) => [filename, `app.asar.unpacked/${filename}`])
    )
  })
  const after = await restore()
  const packaged = listFiles(after)
  // The version hash covers every byte, so an upgraded app does not reinstall an unchanged server.
  expect(readFileSync(join(after, '.version'), 'utf8')).toBe(
    readFileSync(join(before, '.version'), 'utf8')
  )
  expect(packaged).toEqual(listFiles(before))
  expect(packaged.filter((file) => file.startsWith('out/mobile-web/'))).toEqual(PAGE_FILES)
  for (const file of packaged) {
    expect(sha256(join(after, file)), file).toBe(sha256(join(before, file)))
  }
})

it('shares only the phone page on macOS, and every matching tree by default', () => {
  shareMobileWebBundle(resourcesDir, TARGET)
  expect(existsSync(at(templateDir, KNOTPORTD_CLI_ENTRY_FILENAME))).toBe(true)

  compactPackagedKnotportdTemplate(resourcesDir, [TARGET])
  expect(existsSync(at(templateDir, KNOTPORTD_CLI_ENTRY_FILENAME))).toBe(false)
  expect(templateManifest().packagedCommonPaths).toMatchObject({
    [FONT]: `app.asar.unpacked/${FONT}`,
    [KNOTPORTD_CLI_ENTRY_FILENAME]: `app.asar.unpacked/${KNOTPORTD_CLI_ENTRY_FILENAME}`
  })
})

it('refuses to package a phone page that differs from the app, and keeps the template whole', async () => {
  writeFileSync(shared(FONT), 'another build')
  expect(() => shareMobileWebBundle(resourcesDir, TARGET)).toThrow(
    `${join(templateDir, 'out', 'mobile-web')} differs from the app's own out/mobile-web`
  )
  expect(readFileSync(at(await restore(), FONT))).toEqual(contents(FONT))
})

it.each([
  ['missing', () => rmSync(shared(FONT)), /geist-latin\.woff2 checksum mismatch: .*got missing/],
  [
    'altered',
    () => writeFileSync(shared(FONT), 'altered'),
    /geist-latin\.woff2 checksum mismatch: expected [a-f0-9]{64}, got [a-f0-9]{64}/
  ]
])('installs nothing when the shared copy is %s', async (_state, damage, message) => {
  shareMobileWebBundle(resourcesDir, TARGET)
  damage()
  await expect(restore()).rejects.toThrow(message)
  expect(existsSync(join(root, 'cache'))).toBe(false)
})
