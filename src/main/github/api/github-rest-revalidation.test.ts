import { beforeEach, expect, it, vi } from 'vitest'

const { gh, spend } = vi.hoisted(() => ({ gh: vi.fn(), spend: vi.fn() }))
vi.mock('../../git/command-runner/hosted-cli/gh-exec-file', () => ({ ghExecFileAsync: gh }))
vi.mock('./rate-limit', () => ({ noteRepositoryRateLimitSpend: spend }))

import { readGitHubRestIfChanged } from './github-rest-revalidation'

const repository = { owner: 'acme', repo: 'api', host: 'github.com' }
const read = (etag: string | null) =>
  readGitHubRestIfChanged(repository, 'repos/acme/api/events', { cwd: '/' }, etag)
const NOT_MODIFIED = 'HTTP/2.0 304 Not Modified\r\nEtag: "a"\r\n\r\n'

beforeEach(() => {
  gh.mockReset()
  spend.mockReset()
})

it('reads in full without an ETag, counts it, and hands the new ETag back', async () => {
  gh.mockResolvedValue({ stdout: 'HTTP/2.0 200 OK\r\nEtag: "a"\r\n\r\n[]' })
  expect(await read(null)).toEqual({ notModified: false, etag: '"a"', body: '[]' })
  expect(gh.mock.calls[0]?.[0]).toEqual(['api', 'repos/acme/api/events', '--include'])
  expect(spend).toHaveBeenCalledTimes(1)
})

it('spends nothing when the kept ETag still holds, however gh reports it', async () => {
  gh.mockRejectedValueOnce(Object.assign(new Error('HTTP 304'), { stdout: NOT_MODIFIED }))
  expect(await read('"a"')).toEqual({ notModified: true, etag: '"a"' })
  expect(gh.mock.calls[0]?.[0]).toContain('If-None-Match: "a"')
  gh.mockResolvedValueOnce({ stdout: NOT_MODIFIED })
  expect(await read('"a"')).toEqual({ notModified: true, etag: '"a"' })
  expect(spend).not.toHaveBeenCalled()
})

it('passes every other failure on', async () => {
  gh.mockRejectedValueOnce(
    Object.assign(new Error('HTTP 403'), { stdout: 'HTTP/2.0 403 Forbidden\r\n\r\n{}' })
  )
  await expect(read('"a"')).rejects.toThrow('403')
  gh.mockRejectedValueOnce(Object.assign(new Error('HTTP 304'), { stdout: NOT_MODIFIED }))
  await expect(read(null)).rejects.toThrow('304')
  gh.mockResolvedValueOnce({ stdout: 'no headers' })
  await expect(read(null)).rejects.toThrow('missing HTTP headers')
})
