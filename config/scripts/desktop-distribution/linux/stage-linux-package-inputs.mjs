import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateLinuxAppIcons } from '../../../../resources/icon-source/generate-linux-app-icons.mjs'
import emojibaseLicense from '../macos/unsigned-emojibase-license.cjs'
import layout from './linux-package-layout.cjs'

const root = resolve(import.meta.dirname, '../../../..')
const COMPILED_OUTPUT = ['cli', 'main', 'mobile-web', 'preload', 'renderer', 'shared']
const APP_FILES = [
  'out/package.json',
  'LICENSE',
  'NOTICE',
  emojibaseLicense.file,
  'resources/licenses/kubai-icons/LICENSE',
  'resources/notification-sounds',
  'resources/plugins/declarative'
]
const PACKAGE_FIELDS = ['name', 'version', 'description', 'homepage', 'author', 'main', 'type']

/** The package.json that ships: no scripts or dependencies, and the desktop entry Electron reports. */
export function linuxAppPackageJson(source) {
  return {
    ...Object.fromEntries(
      PACKAGE_FIELDS.filter((key) => key in source).map((key) => [key, source[key]])
    ),
    // The deb states its license; package.json leaves it to the LICENSE file.
    license: 'MIT',
    // Electron derives the Wayland app id and X11 window class from it.
    desktopName: `${layout.LINUX_DESKTOP_NAME}.desktop`
  }
}

/** Copies only what app.asar needs, so nothing else in the checkout can reach a package. */
export function stageLinuxPackageInputs({
  projectDir = root,
  outputDir = layout.LINUX_PACKAGE_INPUTS_DIR
} = {}) {
  const app = join(outputDir, 'app')
  rmSync(outputDir, { recursive: true, force: true })
  mkdirSync(app, { recursive: true })
  for (const path of [...COMPILED_OUTPUT.map((name) => `out/${name}`), ...APP_FILES]) {
    cpSync(join(projectDir, path), join(app, path), {
      recursive: true,
      dereference: true,
      filter: (source) => !source.endsWith('.map')
    })
  }
  emojibaseLicense.verify(app)
  const source = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8'))
  writeFileSync(
    join(app, 'package.json'),
    `${JSON.stringify(linuxAppPackageJson(source), null, 2)}\n`
  )
  generateLinuxAppIcons(join(outputDir, 'icons'))
  return app
}
