import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { appUpdateNotice } from './attention-update-notices'

const t: Translate = (_key, fallback) => fallback

describe('appUpdateNotice', () => {
  it('leaves a pending release out of the pill, like no update', () => {
    expect(
      appUpdateNotice(
        { state: 'error', message: 'release files pending', messageCode: 'releaseNotReady' },
        t
      )
    ).toBeNull()
  })

  it('still flags a plain check failure for attention', () => {
    const notice = appUpdateNotice({ state: 'error', message: 'offline' }, t)
    expect(notice?.status).toBe('Update failed')
    expect(notice?.attention).toBe(true)
  })

  it('leaves out a background download until someone checks for updates', () => {
    const status = { state: 'downloading', version: '0.1.13', percent: 40 } as const
    const background = { ...status, automaticDownload: true }
    expect(appUpdateNotice(background, t)).toBeNull()
    expect(appUpdateNotice(background, t, true)?.status).toBe('40%')
    expect(appUpdateNotice(status, t)?.status).toBe('40%')
    const ready = { state: 'downloaded', version: '0.1.13', automaticDownload: true } as const
    expect(appUpdateNotice(ready, t)).toMatchObject({ status: 'Update ready', attention: false })
  })
})
