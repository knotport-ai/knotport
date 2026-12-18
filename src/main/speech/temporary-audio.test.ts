import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { clearTemporaryAudio, createTemporaryAudio } from './temporary-audio'

it('releases in-flight audio on quit and permits later normal cleanup', async () => {
  const first = createTemporaryAudio('.wav')
  const second = createTemporaryAudio('.m4a')
  await first.write(new Uint8Array([1]))
  expect(await readFile(first.path)).toHaveLength(1)
  await Promise.all([second.write(new Uint8Array([2])), clearTemporaryAudio()])
  for (const audio of [first, second]) {
    await expect(readFile(audio.path)).rejects.toMatchObject({ code: 'ENOENT' })
    await audio.dispose()
  }
})
