import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { prepareListeningModels } from '../../src/main/speech/listening/models'

vi.mock('../../src/main/speech/listening/models.json', () => ({
  default: [
    {
      file: 'model.onnx',
      size: 4,
      sha: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      url: 'https://example.org/model'
    }
  ]
}))

it('reports byte progress, verifies the download, and reuses matching bytes without a network request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'listening-progress-'))
  const progress = vi.fn()
  const download = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('te'))
            controller.enqueue(Buffer.from('st'))
            controller.close()
          }
        })
      )
  )
  vi.stubGlobal('fetch', download)
  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 150))
  try {
    const signal = new AbortController().signal
    await prepareListeningModels(root, signal, progress)
    expect(progress).toHaveBeenCalledWith({
      kind: 'progress',
      stage: 'downloading',
      bytes: 2,
      total: 4
    })
    expect(progress).toHaveBeenLastCalledWith({
      kind: 'progress',
      stage: 'starting',
      bytes: 4,
      total: 4
    })
    await prepareListeningModels(root, signal, progress)
    expect(download).toHaveBeenCalledOnce()
  } finally {
    clock.mockRestore()
    vi.unstubAllGlobals()
    await rm(root, { recursive: true, force: true })
  }
})
