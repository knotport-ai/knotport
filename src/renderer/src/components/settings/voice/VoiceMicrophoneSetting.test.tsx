// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAsyncCache } from '@/hooks/use-cached-async'
import { getDefaultVoiceSettings } from '../../../../../shared/knotport-profiles/constants'
import { microphoneDeviceScans } from './use-voice-microphone-devices'
import { VoiceMicrophoneSetting } from './VoiceMicrophoneSetting'

type Scan = { find: (...labels: string[]) => Promise<void>; fail: (error: Error) => Promise<void> }
const scans: Scan[] = []
const settle = (): Promise<void> => act(async () => {})
const getUserMedia = vi.fn<() => Promise<Pick<MediaStream, 'getTracks'>>>(() =>
  Promise.reject(new DOMException('No', 'NotAllowedError'))
)
const mediaDevices = {
  enumerateDevices: () =>
    new Promise((resolve, reject) =>
      scans.push({
        find: async (...labels) => {
          resolve(labels.map((label) => ({ kind: 'audioinput', deviceId: label, label })))
          await settle()
        },
        fail: async (error) => {
          reject(error)
          await settle()
        }
      })
    ),
  getUserMedia,
  addEventListener: () => {},
  removeEventListener: () => {}
}

const REQUEST = 'Allow microphone access to list input devices.'

function visit(): void {
  cleanup()
  render(
    <VoiceMicrophoneSetting
      voiceSettings={getDefaultVoiceSettings()}
      onUpdateVoiceSettings={() => {}}
    />
  )
}
/** The request as someone sees it: held space for it is there, but not shown or reachable. */
const request = (): HTMLElement | null => screen.queryByRole('button', { name: 'Allow access' })
const heldSpace = (): HTMLElement | null =>
  screen.queryByText(REQUEST)?.closest<HTMLElement>('[inert]') ?? null
const picker = (): HTMLElement => screen.getByRole('combobox', { name: 'Microphone' })

beforeEach(() => {
  scans.length = 0
  getUserMedia.mockClear()
  window.localStorage.clear()
  clearAsyncCache(microphoneDeviceScans)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'mediaDevices')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('asking for access to the microphone', () => {
  it('waits for this visit to look, whatever the last one found', async () => {
    visit()
    await scans[0].find()
    expect(request()).toBeTruthy()

    // Granted in the system settings since. Only the space is there until the new scan answers.
    visit()
    expect(request()).toBeNull()
    expect(heldSpace()?.className).toContain('invisible')
    await scans[1].find('Built-in')
    expect(request()).toBeNull()
    expect(screen.queryByText(REQUEST)).toBeNull()
  })

  it('comes back when this visit finds nothing either', async () => {
    visit()
    await scans[0].find()
    visit()
    await scans[1].find()
    expect(request()).toBeTruthy()
    expect(screen.getByText(REQUEST)).toBeTruthy()
  })

  it('logs why the system could not be asked, and says it in plain words', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = new Error('Permission helper stopped.')
    vi.stubGlobal('api', { developerPermissions: { request: () => Promise.reject(reason) } })
    visit()
    await scans[0].find()
    fireEvent.click(request()!)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not request microphone permission. Voice dictation was not enabled.'
    )
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith('[voice] microphone permission request failed', reason)
  })

  it('logs once that the system did not grant access, as its status alone', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = { id: 'microphone', status: 'denied', openedSystemSettings: false }
    vi.stubGlobal('api', { developerPermissions: { request: () => Promise.resolve(answer) } })
    visit()
    await scans[0].find()
    fireEvent.click(request()!)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(
      'Microphone access is blocked. Grant it in your system settings, then try again.'
    )
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith('[voice] microphone access was not granted', 'denied')
  })

  it('logs nothing when asking the system lets the microphone open after all', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = { id: 'microphone', status: 'granted', openedSystemSettings: false }
    vi.stubGlobal('api', { developerPermissions: { request: () => Promise.resolve(answer) } })
    getUserMedia
      .mockImplementationOnce(() => Promise.reject(new DOMException('No', 'NotAllowedError')))
      .mockImplementationOnce(() => Promise.resolve({ getTracks: () => [] }))
    visit()
    await scans[0].find()
    fireEvent.click(request()!)
    await settle()
    await scans[1].find('Built-in')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(logged).not.toHaveBeenCalled()
  })

  it('logs why the microphone would not open once', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = new DOMException('Busy', 'NotReadableError')
    getUserMedia.mockImplementationOnce(() => Promise.reject(reason))
    visit()
    await scans[0].find()
    fireEvent.click(request()!)
    await settle()
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith('[voice] microphone access failed', reason)
  })
})

describe('a scan that fails', () => {
  it('is said to have failed, not to have found nothing, and can be tried again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = new Error('Audio service stopped.')
    visit()
    await scans[0].fail(reason)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith('[voice] microphone list failed', reason)
    expect(screen.getByRole('alert').textContent).toBe(
      'Knotport couldn’t use this microphone. Check that it’s connected and not in use, then try again.'
    )
    expect(request()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(getUserMedia).not.toHaveBeenCalled()
    await scans[1].find('Built-in')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('forgets no microphone found before', async () => {
    visit()
    await scans[0].find('Built-in', 'Desk')
    visit()
    await scans[1].fail(new Error('Audio service stopped.'))
    fireEvent.click(picker())
    expect(screen.getByRole('option', { name: 'Desk' })).toBeTruthy()
    // Nor does the next visit take the failure for an empty list.
    visit()
    expect(heldSpace()?.className).toContain('invisible')
    await scans.at(-1)?.find('Built-in', 'Desk')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('logs why a test could not start', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    visit()
    await scans[0].find('Built-in')
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))
    await settle()
    expect(logged).toHaveBeenCalledWith(
      '[voice] microphone test could not start',
      expect.anything()
    )
    expect(
      logged.mock.calls.filter(([message]) => message === '[voice] microphone test could not start')
    ).toHaveLength(1)
  })

  it('says so, and logs each look once, where there is no way to look at all', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    Reflect.deleteProperty(navigator, 'mediaDevices')
    visit()
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(
      'Knotport couldn’t use this microphone. Check that it’s connected and not in use, then try again.'
    )
    expect(request()).toBeNull()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith(
      '[voice] microphone list failed: no way to list devices here'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await settle()
    expect(logged).toHaveBeenCalledTimes(2)
  })
})
