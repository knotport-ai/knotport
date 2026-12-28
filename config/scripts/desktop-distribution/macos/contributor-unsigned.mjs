import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import runtime from '../runtime-verification/packaged-native-runtime.cjs'
import emojibaseLicense from './unsigned-emojibase-license.cjs'
import notificationTones from './unsigned-notification-tones.cjs'

const root = resolve(import.meta.dirname, '../../../..')
const builder = 'config/electron-builder.unsigned.config.cjs'
const stage = 'out/unsigned-package-inputs'
const nativeChatVisualsPluginFile = 'native-chat-visuals/.claude-plugin/plugin.json'
const coreApp = [
  'package.json',
  'out/package.json',
  'LICENSE',
  'NOTICE',
  emojibaseLicense.file,
  'resources/licenses/kubai-icons/LICENSE',
  'out/main/index.js',
  'out/main/daemon-entry.js',
  'out/preload/index.js',
  'out/renderer/index.html',
  'out/renderer/.knotport-web-client-files.json',
  'out/cli/index.js',
  'resources/build/icon.icns',
  ...Object.keys(notificationTones)
]
const helperSources = {
  'knotport-notification-status': 'native/notification-status-macos/.build/release',
  'knotport-keyboard-layout': 'native/keyboard-layout-macos/.build/release',
  'knotport-process-footprint': 'native/process-footprint-macos/.build/release',
  'knotport-socket-owner': 'native/socket-owner-macos/.build/release',
  'knotport-speech-recognition': 'native/speech-recognition-macos/.build/release'
}
const inputPath = /^(?:[A-Za-z0-9_@+ .-]+\/)*[A-Za-z0-9_@+ .-]+$/
const excludedInput =
  /(?:^|\/)(?:live-preview|preview|dev-instance(?:\.json)?|logs?|internal|controller|audit|design|docs)(?:\/|$)|(?:merge[-_ ]log|(?:\.log|\.har|\.jsonl|\.map|\.p12|\.mobileprovision|\.pem|\.key|\.pfx|\.p8|\.asar|\.zip|\.dmg|\.deb|\.rpm|\.AppImage)$)/i
const notificationToneHashes = new Set(Object.values(notificationTones))
const resourceSourceRoots = [
  'out/relay/',
  'out/knotportd-template/',
  'out/native/',
  'resources/',
  'node_modules/',
  'native/computer-use-macos/.build/release/Knotport Computer Use.app/',
  'native/menu-bar-macos/.build/release/Knotport Menu Bar.app/'
]

export function buildRecipe(platform, arch) {
  if (platform !== 'darwin' || !['arm64', 'x64'].includes(arch)) {
    throw new Error('The unsigned contributor recipe requires a native macOS arm64 or x64 host.')
  }
  const target = `darwin-${arch}`
  const app = coreApp.map((file) => ({ source: file, file }))
  const remoteDaemon = [
    'knotportd-template.json',
    `targets/${target}/.server-target`,
    `targets/${target}/.runtime-node`,
    'knotportd-server.js'
  ]
  const resources = [
    ...runtime.nativeRuntimeFiles('darwin', arch).map(([name, folder]) => ({
      source: `${folder}/${name}`,
      file: `bin/${name}`
    })),
    { source: 'resources/darwin/bin/knotport', file: 'bin/knotport' },
    {
      source: 'out/relay/wsl/wsl-browser-network-relay.js',
      file: 'relay/wsl/wsl-browser-network-relay.js'
    },
    {
      source: 'out/relay/wsl/.browser-network-version',
      file: 'relay/wsl/.browser-network-version'
    },
    {
      source: 'src/renderer/src/assets/fonts/Geist-OFL.txt',
      file: 'licenses/fonts/Geist-OFL.txt'
    },
    {
      source: 'src/renderer/src/assets/fonts/SymbolsNerdFontMono-OFL.txt',
      file: 'licenses/fonts/SymbolsNerdFontMono-OFL.txt'
    },
    {
      source: 'src/renderer/src/assets/fonts/slop-sans/OFL.txt',
      file: 'licenses/fonts/slop-sans/OFL.txt'
    },
    {
      source: 'src/renderer/src/assets/fonts/slop-sans/EcoGPT-LICENSE.txt',
      file: 'licenses/fonts/slop-sans/EcoGPT-LICENSE.txt'
    },
    {
      source: 'src/renderer/src/assets/fonts/slop-sans/ThirdPartyNotices.txt',
      file: 'licenses/fonts/slop-sans/ThirdPartyNotices.txt'
    },
    {
      source: 'src/renderer/src/assets/fonts/inter/OFL.txt',
      file: 'licenses/fonts/inter/OFL.txt'
    },
    {
      source: `node_modules/@agent-browser/cli-${target}/bin/agent-browser`,
      file: `agent-browser-${target}`
    },
    ...remoteDaemon.map((name) => ({
      source: `out/knotportd-template/${name}`,
      file: `knotportd-template/${name}`
    }))
  ]
  const macos = Object.entries({
    ...helperSources,
    'knotport-provider-exec': `native/provider-exec/.build/${target}`
  }).map(([file, folder]) => ({ source: `${folder}/${file}`, file }))

  return {
    platform,
    arch,
    target,
    required: { app, resources, macos },
    nativeFolders: [
      ...runtime.nativeRuntimeFiles('darwin', arch).map(([, folder]) => folder),
      ...Object.values(helperSources),
      `native/provider-exec/.build/${target}`,
      'native/computer-use-macos/.build/release',
      'native/menu-bar-macos/.build/release'
    ],
    commands: [
      ['pnpm', 'run', 'prepare:contributor'],
      ['pnpm', 'run', 'build:icons'],
      ['pnpm', 'run', 'build:desktop'],
      ['node', 'config/scripts/native-build/composition/build-desktop-native-runtime.mjs'],
      [
        'node',
        'config/scripts/native-build/posix/build-provider-exec.mjs',
        '--target',
        target,
        '--host-compiler'
      ],
      [
        'node',
        'config/scripts/native-build/macos/build-computer-macos.mjs',
        '--unsigned-contributor'
      ],
      // The package targets one architecture, so its helpers do not carry the other slice.
      ...[
        'keyboard-layout',
        'notification-status',
        'process-footprint',
        'menu-bar',
        'socket-owner',
        'speech-recognition'
      ].map((helper) => ['pnpm', 'run', `build:${helper}-macos`, '--single-arch']),
      ['pnpm', 'run', 'ensure:electron-runtime'],
      ['pnpm', 'run', 'build:knotportd-template', '--targets', target]
    ],
    pack: [
      'pnpm',
      'exec',
      'electron-builder',
      '--config',
      builder,
      '--mac',
      'dir',
      `--${arch}`,
      '--publish',
      'never'
    ]
  }
}

function getFile(root, field) {
  if (
    !inputPath.test(field) ||
    field.split('/').some((part) => part === '.' || part === '..') ||
    excludedInput.test(field)
  ) {
    throw new Error('Invalid contributor input path.')
  }
  const file = join(root, field)
  const entry = lstatSync(file)
  if (!entry.isFile() || !realpathSync(file).startsWith(root + sep)) {
    throw new Error('Contributor inputs must be regular files inside the source tree.')
  }
  return { file, mode: entry.mode }
}

export function readInventory(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
    throw new Error('The contributor inventory must be a regular JSON file below 4 MiB.')
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

function inventoryRows(inventory) {
  if (
    !inventory ||
    typeof inventory !== 'object' ||
    !Array.isArray(inventory.app) ||
    !Array.isArray(inventory.resources) ||
    Object.keys(inventory).sort().join(',') !== 'app,resources'
  ) {
    throw new Error('Inventory must contain explicit app and resources arrays.')
  }
  for (const [group, rows] of Object.entries(inventory)) {
    for (const row of rows) {
      if (
        !row ||
        typeof row.file !== 'string' ||
        (group === 'app' &&
          !/^(?:out\/(?:main|preload|renderer|cli|shared|mobile-web|wsl-guest)\/|resources\/(?:build|plugins\/declarative)\/)/.test(
            row.file
          )) ||
        (group === 'resources' &&
          (typeof row.source !== 'string' ||
            !resourceSourceRoots.some((prefix) => row.source.startsWith(prefix))))
      ) {
        throw new Error('Invalid contributor inventory row.')
      }
    }
  }
}

export async function stageInputs(root, recipe, inventory) {
  inventoryRows(inventory)
  const target = join(root, stage)
  mkdirSync(target, { mode: 0o700 })
  const manifest = { platform: recipe.platform, arch: recipe.arch }
  for (const [group, required] of Object.entries(recipe.required)) {
    const extras = (inventory[group] ?? []).map((row) =>
      group === 'app' ? { file: row.file, source: row.file } : row
    )
    const selected = new Set()
    mkdirSync(join(target, group))
    manifest[group] = []
    if (group === 'resources') {
      const daemonManifest = JSON.parse(
        readFileSync(getFile(root, 'out/knotportd-template/knotportd-template.json').file, 'utf8')
      )
      const slot = daemonManifest.targets?.[recipe.target]
      if (daemonManifest.schemaVersion !== 3 || !daemonManifest.commonSha256 || !slot?.files) {
        throw new Error('Expected the freshly generated contributor daemon template.')
      }
      const prefix = 'knotportd-template/'
      const slotPrefix = `targets/${recipe.target}/`
      const fixed = new Set(required.map((row) => row.file))
      const daemonFiles = [
        ...Object.keys(daemonManifest.commonSha256),
        ...Object.keys(slot.files).map((file) => slotPrefix + file),
        ...(slot.browserName ? [slotPrefix + slot.browserName] : [])
      ]
      for (const path of daemonFiles) {
        const file = prefix + path
        if (!fixed.has(file)) {
          extras.push({ file, source: `out/${file}` })
        }
      }
    }
    for (const row of [...required, ...extras]) {
      const file = row.file
      if (
        !inputPath.test(file) ||
        excludedInput.test(file) ||
        file.split('/').some((part) => part === '.' || part === '..') ||
        selected.has(file.toLowerCase())
      ) {
        throw new Error('Invalid or duplicate staged contributor input.')
      }
      selected.add(file.toLowerCase())
      const from = getFile(root, row.source)
      if (
        group === 'resources' &&
        (file === nativeChatVisualsPluginFile ||
          file === `knotportd-template/${nativeChatVisualsPluginFile}`) &&
        realpathSync(from.file) !== join(realpathSync(root), row.source)
      ) {
        throw new Error(
          `Unsigned native chat visuals plugin input must not traverse a symlink: ${file}`
        )
      }
      if ((group === 'macos' || file.startsWith('bin/')) && !(from.mode & 0o111)) {
        throw new Error(`Required contributor runtime input must be executable: ${basename(file)}`)
      }
      const to = join(target, group, file)
      mkdirSync(dirname(to), { recursive: true })
      const toneHash = group === 'app' ? notificationTones[file] : undefined
      if (toneHash) {
        if (realpathSync(from.file) !== join(realpathSync(root), row.source)) {
          throw new Error(`Notification tone input must not traverse a symlink: ${file}`)
        }
        const bytes = readFileSync(from.file)
        if (createHash('sha256').update(bytes).digest('hex') !== toneHash) {
          throw new Error(`Unsigned notification tone checksum mismatch: ${file}`)
        }
        writeFileSync(to, bytes, { flag: 'wx' })
      } else if (group === 'app' && file === 'package.json') {
        const source = JSON.parse(readFileSync(from.file, 'utf8'))
        const fields = ['name', 'version', 'description', 'author', 'license', 'main', 'type']
        const appPackage = Object.fromEntries(
          fields.filter((key) => key in source).map((key) => [key, source[key]])
        )
        writeFileSync(to, `${JSON.stringify(appPackage)}\n`, { flag: 'wx' })
      } else {
        copyFileSync(from.file, to)
      }
      const sha256 = createHash('sha256').update(readFileSync(to)).digest('hex')
      if (!toneHash && notificationToneHashes.has(sha256)) {
        throw new Error(`Duplicate unsigned notification tone bytes: ${file}`)
      }
      manifest[group].push({ file, sha256 })
    }
  }
  writeFileSync(join(target, 'inputs.json'), `${JSON.stringify(manifest)}\n`, { flag: 'wx' })
  const configure = createRequire(import.meta.url)(join(root, builder))
  await configure.beforePack({
    electronPlatformName: recipe.platform,
    arch: recipe.arch === 'arm64' ? 3 : 1
  })
  return manifest
}

export async function runBuild(root, recipe, inventory, execute) {
  inventoryRows(inventory)
  for (const path of ['out', ...recipe.nativeFolders]) {
    if (lstatSync(join(root, path), { throwIfNoEntry: false })) {
      throw new Error(
        `Use a clean source copy without existing contributor output: ${basename(path)}`
      )
    }
  }
  for (const file of [
    'resources/icon-source/knotport-icon.png',
    'resources/icon-source/knotport-icon-night.png',
    `node_modules/@agent-browser/cli-${recipe.target}/bin/agent-browser`
  ]) {
    try {
      getFile(root, file)
    } catch {
      throw new Error(`Missing required contributor source or dependency: ${file}`)
    }
  }
  emojibaseLicense.verify(root)
  for (const [program, ...args] of recipe.commands) {
    execute(program, args)
  }
  await stageInputs(root, recipe, inventory)
  const verifier = createRequire(import.meta.url)(
    '../../knotportd-distribution/template/verify-packaged-knotportd-template.cjs'
  )
  verifier.verifyPackagedKnotportdTemplate(join(root, stage, 'resources'), [recipe.target])
  const [program, ...args] = recipe.pack
  execute(program, args)
}

export function environmentForBuild(source) {
  const env = {}
  for (const key of [
    'PATH',
    'HOME',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'DEVELOPER_DIR',
    'SDKROOT',
    'CARGO_HOME',
    'RUSTUP_HOME'
  ]) {
    if (source[key]) {
      env[key] = source[key]
    }
  }
  return {
    ...env,
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    KNOTPORT_INSTALL_DEV_CLI: '0',
    KNOTPORT_PNPM_GLOBAL_VIRTUAL_STORE: '0',
    KNOTPORT_CI_MAIN_SOURCEMAPS: '0'
  }
}

const usage = 'Usage: pnpm run build:contributor:mac --plan or --inventory <absolute JSON path>'

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2)
    if (args.length === 1 && args[0] === '--help') {
      console.log(usage)
    } else if (args.length === 1 && args[0] === '--plan') {
      console.log(JSON.stringify(buildRecipe(process.platform, process.arch), null, 2))
    } else if (args.length === 2 && args[0] === '--inventory' && isAbsolute(args[1])) {
      await runBuild(
        realpathSync(root),
        buildRecipe(process.platform, process.arch),
        readInventory(args[1]),
        (program, args) =>
          execFileSync(program, args, {
            cwd: root,
            env: environmentForBuild(process.env),
            stdio: 'inherit'
          })
      )
    } else {
      throw new Error(usage)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
