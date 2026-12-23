import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { stageLinuxPackageInputs } from './linux/stage-linux-package-inputs.mjs'
import { buildRecipe } from './macos/contributor-unsigned.mjs'

const root = resolve(import.meta.dirname, '../../..')
const file = 'resources/licenses/kubai-icons/LICENSE'

it('ships the notice from the installed kubai-icons-react package in the macOS app', () => {
  expect(readFileSync(join(root, file))).toEqual(
    readFileSync(join(root, 'node_modules/kubai-icons-react/LICENSE'))
  )
  expect(buildRecipe('darwin', 'arm64').required.app).toContainEqual({ source: file, file })
  const config = readFileSync(join(root, 'config/electron-builder.unsigned.config.cjs'), 'utf8')
  expect(/const appEntries = \[[^\]]*\]/.exec(config)[0]).toContain(`'${file}'`)
})

it('stages the same notice for the Linux packages', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'kubai-license-'))
  try {
    const projectDir = join(scratch, 'project')
    for (const name of ['cli', 'main', 'mobile-web', 'preload', 'renderer', 'shared']) {
      mkdirSync(join(projectDir, 'out', name), { recursive: true })
    }
    for (const path of ['package.json', 'LICENSE', 'NOTICE', 'resources']) {
      cpSync(join(root, path), join(projectDir, path), { recursive: true })
    }
    cpSync(join(root, 'package.json'), join(projectDir, 'out/package.json'))
    const app = stageLinuxPackageInputs({ projectDir, outputDir: join(scratch, 'staged') })
    expect(readFileSync(join(app, file))).toEqual(readFileSync(join(root, file)))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
