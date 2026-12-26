// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { I18nProvider } from '@/i18n/I18nProvider'
import { RemoteArtifactEnvelopeWire } from '../../../../../shared/network/artifact-envelope'
import type { ArtifactPreviewView } from '../../../../../shared/network/artifact-preview-view'
import { DropAnythingPublishPanel } from './DropAnythingPublishPanel'

afterEach(() => {
  cleanup()
})

const ENVELOPE = RemoteArtifactEnvelopeWire.parse({
  schema: 'com.knotport.artifact/1',
  artifact_id: 'pdf-tools',
  version_label: '0.1.0',
  artifact_kinds: ['wasm'],
  blobs: [
    {
      role: 'module',
      logical_path: 'pdf-tools.wasm',
      sha256: 'a'.repeat(64),
      media_type: 'application/wasm',
      byte_length: 2048
    }
  ],
  capabilities: [{ id: 'wasm.exports', operations: [{ id: 'merge_pdf' }, { id: 'split_pdf' }] }]
})

function preview(findings: ArtifactPreviewView['preflight']['findings'] = []): ArtifactPreviewView {
  return {
    envelope: ENVELOPE,
    digest: '3f9a1c0b2d4e'.padEnd(64, '7'),
    canonical: '{}',
    risk: {
      tier: 'R2',
      facts: {
        network_egress: false,
        filesystem: false,
        side_effects: false,
        sandbox_required: true
      },
      executable: true
    },
    analysis: {
      formats: ['wasm'],
      inputs: [],
      outputs: [],
      contents: [],
      packed: null,
      omitted: []
    },
    preflight: {
      ok: findings.every((finding) => finding.severity !== 'block'),
      findings,
      scannedFiles: 1,
      scannedBytes: 2048
    }
  }
}

function renderPanel(view: ArtifactPreviewView) {
  const extract = vi.fn().mockResolvedValue(view)
  const publish = vi
    .fn()
    .mockResolvedValue({ ...view, status: 'published', resourceId: 'res_1', created: true })
  const onClose = vi.fn()
  render(
    <I18nProvider>
      <Dialog open>
        <DialogContent>
          <DropAnythingPublishPanel
            onClose={onClose}
            onUseListing={vi.fn()}
            initialSource={{ path: '/work/pdf-tools.wasm' }}
            extract={extract}
            publish={publish}
          />
        </DialogContent>
      </Dialog>
    </I18nProvider>
  )
  return { extract, publish, onClose }
}

describe('Drop-Anything publish', () => {
  it('previews a WASM module with no prose and publishes it privately', async () => {
    const { extract, publish, onClose } = renderPanel(preview())
    await waitFor(() => expect(document.querySelector('[data-artifact-lens]')).toBeTruthy())
    expect(extract).toHaveBeenCalledWith({ path: '/work/pdf-tools.wasm' }, expect.anything())
    const lens = document.querySelector('[data-artifact-lens]')?.textContent ?? ''
    expect(lens).toContain('R2')
    expect(lens).toContain('sha256:3f9a1c0b2d4e')
    expect(document.querySelector('[data-artifact-preflight]')?.textContent).toContain(
      'Preflight passed'
    )

    const button = screen.getByRole('button', { name: 'Publish' })
    expect(button.hasAttribute('disabled')).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(publish).toHaveBeenCalledWith(
      { path: '/work/pdf-tools.wasm' },
      { visibility: 'private' }
    )
  })

  it('keeps Publish off while the preflight blocks something', async () => {
    renderPanel(
      preview([
        {
          category: 'secret',
          rule: 'stripe-live-key',
          file: 'config.json',
          line: 3,
          message: 'A live Stripe secret key',
          severity: 'block'
        }
      ])
    )
    await waitFor(() => expect(screen.getByText(/A live Stripe secret key/)).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Publish' }).hasAttribute('disabled')).toBe(true)
  })
})
