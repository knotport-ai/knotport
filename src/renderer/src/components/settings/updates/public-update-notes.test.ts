import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { PublicUpdateNotes } from './PublicUpdateNotes'
import { UpdateAvailableSimpleContent } from '../../maintenance/update-card/UpdateAvailableCardContent'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, copy: string) => copy
}))
vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLinkFromAnchor: vi.fn(),
  openAppHttpLink: vi.fn()
}))
vi.mock('../../../store/index', () => ({ useAppStore: () => false }))

const releaseUrl = 'https://github.com/knotport-ai/knotport/releases/tag/v0.2.0'
const summary = 'Keep <drafts> after restarting.'
const status: Extract<UpdateStatus, { state: 'available' }> = {
  state: 'available',
  version: '0.2.0',
  releaseUrl,
  publicRelease: { installerUrl: 'https://example.org/installer.dmg', canInstall: true },
  changelog: {
    release: { title: 'Knotport v0.2.0', description: summary, releaseNotesUrl: releaseUrl },
    releasesBehind: null
  }
}

it('shows text and the verified release link in settings, including when the summary is absent', () => {
  const notes = renderToStaticMarkup(createElement(PublicUpdateNotes, { status }))
  expect(notes).toContain('Keep &lt;drafts&gt; after restarting.')
  expect(notes).toContain(releaseUrl)
  const fallback = renderToStaticMarkup(
    createElement(PublicUpdateNotes, { status: { ...status, changelog: null } })
  )
  expect(fallback).toContain(releaseUrl)
  expect(fallback).not.toContain('drafts')
})

it.each([true, false])(
  'keeps the manual download and respects native install eligibility (%s)',
  (canInstall) => {
    const html = renderToStaticMarkup(
      createElement(UpdateAvailableSimpleContent, {
        version: status.version,
        releaseUrl,
        publicRelease: { installerUrl: 'https://example.org/installer.dmg', canInstall },
        summary,
        onUpdate: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(html).toContain('Keep &lt;drafts&gt; after restarting.')
    expect(html).toContain('Download disk image')
    expect(html).toContain('Release notes')
    expect(html.includes('Update and restart')).toBe(canInstall)
  }
)
