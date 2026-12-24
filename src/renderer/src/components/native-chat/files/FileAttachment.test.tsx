// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Download } from '@/components/icons/motion-line-icons'
import { FileAttachment } from './FileAttachment'
import { splitFileAttachmentName } from './file-attachment-text'

afterEach(cleanup)

const LONG = 'Knotport-Desktop-Release-Readiness-final.docx'

it('shortens a long name in its middle, keeping the ending, and leaves short names whole', () => {
  expect(splitFileAttachmentName(LONG)).toEqual({
    head: 'Knotport-Desktop-Release-Readiness',
    tail: '-final.docx'
  })
  expect(splitFileAttachmentName('REPORT.md')).toEqual({ head: 'REPORT.md', tail: '' })
  expect(splitFileAttachmentName('发布准备情况最终汇总报告完整版本.pdf').tail).toBe(
    '报告完整版本.pdf'
  )
})

it('says the type and size, and only the type for a message sent without sizes', () => {
  const { container, rerender } = render(
    <FileAttachment layout="standalone" name="REPORT.md" sizeBytes={18_000} />
  )
  expect(container.textContent).toBe('REPORT.mdMD · 18 KB')
  for (const sizeBytes of [undefined, 0]) {
    rerender(<FileAttachment layout="standalone" name="REPORT.md" sizeBytes={sizeBytes} />)
    expect(container.textContent).toBe('REPORT.mdMD')
    rerender(<FileAttachment layout="embedded" name="REPORT.md" sizeBytes={sizeBytes} />)
    expect(container.textContent).toBe('REPORT.mdMD')
  }
})

it('opens from anywhere on the file, and its actions do not open it', () => {
  const onOpen = vi.fn()
  const save = vi.fn()
  render(
    <FileAttachment
      layout="embedded"
      name={LONG}
      open={{ title: LONG, onOpen }}
      actions={[{ name: `Save ${LONG}`, icon: Download, run: save }]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: `Save ${LONG}` }))
  expect(save).toHaveBeenCalledOnce()
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: LONG }))
  expect(onOpen).toHaveBeenCalledOnce()
})

it('offers a retry for a file that did not go out, and nothing for one that is gone', () => {
  const run = vi.fn()
  const { container, rerender } = render(
    <FileAttachment
      layout="embedded"
      name="REPORT.md"
      status={{
        kind: 'failed',
        label: 'Not sent',
        retry: { label: 'Retry', name: 'Retry sending REPORT.md', run }
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Retry sending REPORT.md' }))
  expect(run).toHaveBeenCalledOnce()
  rerender(
    <FileAttachment
      layout="embedded"
      name="REPORT.md"
      open={{ title: 'REPORT.md', onOpen: vi.fn() }}
      status={{ kind: 'unavailable', label: 'Unavailable' }}
    />
  )
  expect(screen.queryByRole('button')).toBeNull()
  expect(container.textContent).toBe('REPORT.mdUnavailable')
})

it('shows a percentage only when the transfer reports one', () => {
  const { container, rerender } = render(
    <FileAttachment
      layout="standalone"
      name="a.pdf"
      status={{ kind: 'busy', label: 'Downloading', percent: 35 }}
    />
  )
  expect(container.textContent).toContain('Downloading · 35%')
  rerender(
    <FileAttachment
      layout="standalone"
      name="a.pdf"
      status={{ kind: 'busy', label: 'Uploading', percent: null }}
    />
  )
  expect(container.textContent).toBe('a.pdfUploading')
})
