// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobilePairingQrSection } from './MobilePairingQrSection'

type Props = Parameters<typeof MobilePairingQrSection>[0]

const noCode: Props = {
  qrDataUrl: null,
  qrSize: null,
  qrError: false,
  pairingUrl: null,
  endpoint: null,
  loading: false,
  replacing: false,
  codeCopied: false,
  onCodeCopiedChange: () => {}
}
const code: Props = {
  ...noCode,
  qrDataUrl: 'data:image/png;base64,AA==',
  qrSize: 178,
  pairingUrl: 'knotport://pair?code=first',
  endpoint: 'ws://192.0.2.12:7768'
}
const writeClipboardText = vi.fn(async () => {})

beforeEach(() => {
  writeClipboardText.mockClear()
  vi.stubGlobal('api', { ui: { writeClipboardText } })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const frame = (): HTMLElement | null => document.querySelector('[data-pairing-qr-frame]')
const copy = (): HTMLElement => screen.getByRole('button', { name: 'Copy pairing code' })

describe('MobilePairingQrSection', () => {
  it('takes no space until a code is asked for, then keeps it without one', () => {
    const { rerender } = render(<MobilePairingQrSection {...noCode} />)
    expect(frame()).toBeNull()
    rerender(<MobilePairingQrSection {...noCode} loading />)
    const width = frame()?.style.width
    expect(width).toBeTruthy()
    expect(copy()).toHaveProperty('disabled', true)
    for (const state of [code, noCode, { ...noCode, loading: true }]) {
      rerender(<MobilePairingQrSection {...state} />)
      expect(frame()?.style.width).toBe(width)
    }
  })

  it('drops a code that no longer works instead of leaving it to scan', () => {
    const { rerender } = render(<MobilePairingQrSection {...code} />)
    expect(screen.getByRole('img')).toBeTruthy()
    rerender(<MobilePairingQrSection {...noCode} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(document.body.textContent).not.toContain('code=first')
  })

  it('asks the clock, not a timer, before a code is copied', () => {
    const onExpired = vi.fn()
    const now = vi.spyOn(Date, 'now').mockReturnValue(999)
    render(<MobilePairingQrSection {...code} expiresAt={1000} onExpired={onExpired} />)
    fireEvent.click(copy())
    expect(writeClipboardText).toHaveBeenCalledWith('knotport://pair?code=first')
    writeClipboardText.mockClear()
    now.mockReturnValue(1000)
    fireEvent.click(copy())
    expect(writeClipboardText).not.toHaveBeenCalled()
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('moves focus to a new code when nothing else holds it', () => {
    const { rerender } = render(<MobilePairingQrSection {...noCode} loading />)
    rerender(<MobilePairingQrSection {...code} />)
    expect(document.activeElement).toBe(copy())
  })

  it('takes focus back for a renewed code only if the last one had it', () => {
    const { rerender } = render(<MobilePairingQrSection {...code} />)
    const renew = (): void => {
      rerender(<MobilePairingQrSection {...noCode} loading replacing />)
      // Browsers take focus off a button once it is disabled.
      copy().blur()
      rerender(<MobilePairingQrSection {...code} pairingUrl="knotport://pair?code=second" />)
    }
    renew()
    expect(document.activeElement).toBe(document.body)
    copy().focus()
    renew()
    expect(document.activeElement).toBe(copy())
  })
})
