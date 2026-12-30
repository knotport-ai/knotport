import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { findOpenFiles } from './open-file-check'

it.runIf(process.platform === 'linux')('never answers "not open" on Linux', async () => {
  const root = mkdtempSync(join(tmpdir(), 'knotport-open-file-check-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'file.jsonl')
  writeFileSync(file, 'x')
  expect(await findOpenFiles([file])).toBeNull()
})
