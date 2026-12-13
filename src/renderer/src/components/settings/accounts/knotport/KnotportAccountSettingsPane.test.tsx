// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FixturePeople, fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  AccountIdSchema,
  type AvatarDescriptor,
  type PeopleAccountProfilePatch
} from '../../../../../../shared/conversations/people'
import type {
  KnotportProfileAuthStatus,
  SavedKnotportAccountSummary
} from '../../../../../../shared/knotport-profiles/knotport-profiles'
import * as avatarFileHelper from './avatar-file-to-data-url'
import { KnotportAccountSettingsPane } from './KnotportAccountSettingsPane'

const CONNECTED_AUTH: KnotportProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'cp-u1',
    userId: 'u1',
    email: 'ada@knotport.com',
    displayName: 'Ada Moss',
    linkedAt: 100
  }
}

const SAVED_ACCOUNTS: SavedKnotportAccountSummary[] = [
  {
    userId: 'u1',
    cloudProfileId: 'cp-u1',
    email: 'ada@knotport.com',
    displayName: 'Ada Moss',
    knotportId: 'adamoss',
    avatar: { source: 'generated', style: 'glass', seed: 'seed-ada-1' },
    lastActiveAt: 200,
    isActive: true
  },
  {
    userId: 'u2',
    cloudProfileId: 'cp-u2',
    email: 'lin@knotport.com',
    displayName: 'Lin Varga',
    knotportId: 'linvarga',
    avatar: { source: 'generated', style: 'glass', seed: 'seed-lin-2' },
    lastActiveAt: 100,
    isActive: false
  }
]

const accountProfile = vi.fn()
const updateAccountProfile = vi.fn()
const revokeAccountSession = vi.fn()
const confirmAccountDevice = vi.fn()
const accountSecurity = vi.fn()

function makeAccountProfile(overrides?: {
  displayName?: string
  knotportId?: string
  about?: string
  website?: string
  location?: string
  timeZone?: string
  avatar?: AvatarDescriptor
}) {
  return {
    accountId: AccountIdSchema.parse('u1'),
    knotportId: overrides?.knotportId ?? 'adamoss',
    accountNumber: '204817736',
    knotportIdChangeAvailableAt: null,
    displayName: overrides?.displayName ?? 'Ada Moss',
    primaryEmail: 'ada@knotport.com',
    primaryEmailVerified: true,
    about: overrides?.about ?? 'Distributed systems',
    website: overrides?.website ?? 'https://ada.dev',
    location: overrides?.location ?? 'San Francisco, CA',
    timeZone: overrides?.timeZone ?? 'America/Los_Angeles',
    avatar: overrides?.avatar ?? {
      source: 'generated' as const,
      style: 'glass' as const,
      seed: 'seed-ada-1',
      version: 3
    }
  }
}

beforeEach(() => {
  accountProfile.mockReset()
  updateAccountProfile.mockReset()
  revokeAccountSession.mockReset()
  confirmAccountDevice.mockReset()
  accountSecurity.mockReset()

  let currentVersion = 3
  accountProfile.mockImplementation(async () => ({
    ok: true,
    value: makeAccountProfile({
      avatar: { source: 'generated', style: 'glass', seed: 'seed-ada-1', version: currentVersion }
    })
  }))

  updateAccountProfile.mockImplementation(async (patch: PeopleAccountProfilePatch) => {
    const mutation = patch.avatarMutation
    let avatar: AvatarDescriptor = {
      source: 'generated',
      style: 'glass',
      seed: 'seed-ada-1',
      version: currentVersion
    }
    if (mutation) {
      if (mutation.expectedVersion === undefined) {
        return {
          ok: false,
          error: {
            kind: 'validation',
            field: 'form',
            code: 'invalid_avatar_version',
            message: 'Refresh the profile before changing its avatar.'
          }
        }
      }
      if (mutation.expectedVersion !== currentVersion) {
        return {
          ok: false,
          error: {
            kind: 'validation',
            field: 'form',
            code: 'avatar_conflict',
            message: 'Avatar changed on another device. Refresh and try again.'
          }
        }
      }
      currentVersion += 1
      if (mutation.mode === 'generated') {
        avatar = {
          source: 'generated',
          style: 'glass',
          seed: mutation.seed,
          version: currentVersion
        }
      } else if (mutation.mode === 'uploaded') {
        avatar = {
          source: 'uploaded',
          uploadedAsset: mutation.uploadedAsset,
          version: currentVersion
        }
      } else {
        avatar = {
          source: 'generated',
          style: 'glass',
          seed: 'seed-ada-1',
          version: currentVersion
        }
      }
    }
    return {
      ok: true,
      value: makeAccountProfile({
        knotportId: typeof patch.knotportId === 'string' ? patch.knotportId : 'adamoss',
        displayName: typeof patch.displayName === 'string' ? patch.displayName : 'Ada Moss',
        about: typeof patch.about === 'string' ? patch.about : 'Distributed systems',
        website: typeof patch.website === 'string' ? patch.website : 'https://ada.dev',
        location: typeof patch.location === 'string' ? patch.location : 'San Francisco, CA',
        timeZone: typeof patch.timeZone === 'string' ? patch.timeZone : 'America/Los_Angeles',
        avatar
      })
    }
  })

  revokeAccountSession.mockResolvedValue({ ok: true, value: { available: true } })
  confirmAccountDevice.mockResolvedValue({
    ok: true,
    value: { available: true, confirmed: true }
  })
  accountSecurity.mockResolvedValue({
    ok: true,
    value: {
      available: true,
      email: { address: 'ada@knotport.com', verified: true },
      password: { set: true, updatedAt: '2026-12-01T00:00:00Z' },
      providers: [
        {
          provider: 'google',
          email: 'ada@knotport.com',
          emailVerified: true,
          linkedAt: '2026-12-01T00:00:00Z'
        },
        {
          provider: 'github',
          username: 'adamoss',
          emailVerified: true,
          linkedAt: '2026-12-01T00:00:00Z'
        }
      ],
      sessions: [
        {
          id: 'asi_current',
          kind: 'app',
          appName: 'Knotport Desktop',
          deviceId: 'dev_mac_1',
          deviceName: 'Ada’s MacBook Pro',
          platform: 'macOS',
          signInMethod: 'Google',
          createdAt: '2026-12-01T00:00:00Z',
          lastUsedAt: '2026-12-07T18:00:00Z',
          current: true,
          authorizationState: 'confirmed'
        },
        {
          id: 'asi_other',
          kind: 'app',
          appName: 'Knotport Mobile',
          deviceId: 'dev_ios_2',
          deviceName: 'Ada’s iPhone',
          platform: 'iOS',
          signInMethod: 'Apple',
          createdAt: '2026-12-03T00:00:00Z',
          lastUsedAt: '2026-12-07T16:30:00Z',
          current: false,
          authorizationState: 'confirmed'
        }
      ],
      deviceAuthorizationState: 'confirmed',
      canManageOtherSessions: true,
      recentSignIn: true
    }
  })

  Reflect.set(window, 'api', {
    knotportProfiles: {
      authStatus: async () => CONNECTED_AUTH,
      listSavedAccounts: async () => SAVED_ACCOUNTS
    },
    people: {
      accountProfile,
      updateAccountProfile,
      accountSecurity,
      revokeAccountSession,
      confirmAccountDevice
    },
    sharedBotHosts: {
      list: async () => ({ hosts: [], sharing: false }),
      onChanged: () => () => {}
    }
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('KnotportAccountSettingsPane profile editor, saved accounts, and security', () => {
  it('edits and saves profile fields, randomizes the glass avatar, switches accounts, and revokes remote sessions', async () => {
    const switchKnotportAccount = vi.fn(async () => null)
    const connectAnotherKnotportAccount = vi.fn(async () => null)

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: SAVED_ACCOUNTS,
        switchKnotportAccount,
        connectAnotherKnotportAccount
      })
    })

    render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(3))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    // Profile card loads owner profile + 9-digit account number hint.
    const nameInput = await screen.findByLabelText('Display name')
    await waitFor(() => expect(nameInput).toHaveProperty('value', 'Ada Moss'))
    expect(screen.getByText(/Account number: 204817736/)).toBeTruthy()

    // Randomize avatar shuffles a DiceBear glass seed with expectedVersion and increments version for consecutive clicks.
    const randomizeButton = screen.getByRole('button', { name: 'Randomize avatar' })
    fireEvent.click(randomizeButton)
    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        avatarMutation: expect.objectContaining({
          mode: 'generated',
          style: 'glass',
          seed: expect.stringMatching(/^glass-/),
          expectedVersion: 3
        })
      })
    )
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar?.version).toBe(4)
    })

    // Consecutive randomize click uses the updated version (4 -> 5) without conflict.
    fireEvent.click(randomizeButton)
    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        avatarMutation: expect.objectContaining({
          mode: 'generated',
          style: 'glass',
          seed: expect.stringMatching(/^glass-/),
          expectedVersion: 4
        })
      })
    )
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar?.version).toBe(5)
    })

    // Edit Display name and About, then click Save changes.
    fireEvent.change(nameInput, { target: { value: 'Ada Lovelace-Moss' } })
    fireEvent.change(screen.getAllByLabelText('About')[0]!, {
      target: { value: 'Building multi-agent collaboration' }
    })
    const saveButton = screen.getByRole('button', { name: 'Save changes' })
    expect(saveButton.hasAttribute('disabled')).toBe(false)
    fireEvent.click(saveButton)

    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        displayName: 'Ada Lovelace-Moss',
        about: 'Building multi-agent collaboration'
      })
    )

    // Saved accounts card lists both accounts and allows 1-click Switch.
    expect(screen.getByText('Accounts on this Mac')).toBeTruthy()
    expect(screen.getByText('Lin Varga')).toBeTruthy()
    const switchButton = document.querySelector<HTMLButtonElement>('[data-switch-account="u2"]')
    expect(switchButton).not.toBeNull()
    fireEvent.click(switchButton!)
    await waitFor(() => expect(switchKnotportAccount).toHaveBeenCalledWith('u2'))

    // Security & active devices card shows Google, GitHub, Apple, Email and revokes other devices.
    expect(screen.getByText('Google')).toBeTruthy()
    expect(screen.getByText('GitHub')).toBeTruthy()
    expect(screen.getByText('Apple')).toBeTruthy()
    expect(screen.getByText('Email')).toBeTruthy()
    expect(screen.getByText('Ada’s MacBook Pro')).toBeTruthy()
    expect(screen.getByText('Ada’s iPhone')).toBeTruthy()

    const revokeOther = document.querySelector<HTMLButtonElement>(
      '[data-revoke-session="asi_other"]'
    )
    expect(revokeOther).not.toBeNull()
    fireEvent.click(revokeOther!)
    await waitFor(() =>
      expect(revokeAccountSession).toHaveBeenCalledWith({ sessionId: 'asi_other' })
    )
  })

  it('uploads a cropped custom avatar, syncs it to the local store, and removes it on request', async () => {
    const uploadedDataUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    const cropSpy = vi
      .spyOn(avatarFileHelper, 'fileToAvatarDataUrl')
      .mockResolvedValue(uploadedDataUrl)

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: SAVED_ACCOUNTS
      })
    })

    render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    const nameInput = await screen.findByLabelText('Display name')
    await waitFor(() => expect(nameInput).toHaveProperty('value', 'Ada Moss'))

    expect(screen.getByRole('button', { name: 'Upload avatar' })).toBeTruthy()
    const fileInput = document.querySelector<HTMLInputElement>('[data-avatar-file-input]')
    expect(fileInput).not.toBeNull()

    const file = new File(['png-bytes'], 'portrait.png', { type: 'image/png' })
    fireEvent.change(fileInput!, { target: { files: [file] } })

    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        avatarMutation: { mode: 'uploaded', uploadedAsset: uploadedDataUrl, expectedVersion: 3 }
      })
    )
    expect(cropSpy).toHaveBeenCalledWith(file)

    // Local store reflects the uploaded avatar and incremented version immediately for App Rail / My Card / People.
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar).toEqual({
        source: 'uploaded',
        uploadedAsset: uploadedDataUrl,
        version: 4
      })
    })

    // Remove photo sends remove_upload with updated expectedVersion (4) and reverts to the generated avatar.
    const removeButton = await screen.findByRole('button', { name: 'Remove photo' })
    fireEvent.click(removeButton)
    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        avatarMutation: { mode: 'remove_upload', expectedVersion: 4 }
      })
    )
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar).toEqual({
        source: 'generated',
        style: 'glass',
        seed: 'seed-ada-1',
        version: 5
      })
    })
  })

  it('auto-fetches accountProfile before uploading when the initial profile has not loaded yet', async () => {
    const uploadedDataUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    vi.spyOn(avatarFileHelper, 'fileToAvatarDataUrl').mockResolvedValue(uploadedDataUrl)

    let resolveInitialProfile!: (value: {
      ok: true
      value: ReturnType<typeof makeAccountProfile>
    }) => void
    const initialProfilePromise = new Promise<{
      ok: true
      value: ReturnType<typeof makeAccountProfile>
    }>((resolve) => {
      resolveInitialProfile = resolve
    })
    accountProfile
      .mockImplementationOnce(() => initialProfilePromise)
      .mockResolvedValueOnce({
        ok: true,
        value: makeAccountProfile({
          avatar: { source: 'generated', style: 'glass', seed: 'seed-ada-1', version: 0 }
        })
      })
    updateAccountProfile.mockResolvedValueOnce({
      ok: true,
      value: makeAccountProfile({
        avatar: { source: 'uploaded', uploadedAsset: uploadedDataUrl, version: 1 }
      })
    })

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: []
      })
    })

    render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    const fileInput = document.querySelector<HTMLInputElement>('[data-avatar-file-input]')
    expect(fileInput).not.toBeNull()
    const file = new File(['png-bytes'], 'portrait.png', { type: 'image/png' })
    fireEvent.change(fileInput!, { target: { files: [file] } })

    await waitFor(() =>
      expect(updateAccountProfile).toHaveBeenCalledWith({
        avatarMutation: { mode: 'uploaded', uploadedAsset: uploadedDataUrl, expectedVersion: 0 }
      })
    )
    expect(accountProfile).toHaveBeenCalledTimes(2)
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar).toEqual({
        source: 'uploaded',
        uploadedAsset: uploadedDataUrl,
        version: 1
      })
    })

    // Late resolution of the stale initial profile fetch must not clobber the newer uploaded avatar.
    await act(async () => {
      resolveInitialProfile({
        ok: true,
        value: makeAccountProfile({
          avatar: { source: 'generated', style: 'glass', seed: 'seed-ada-1', version: 0 }
        })
      })
    })
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeTruthy()
  })

  it('transparently refreshes accountProfile and retries once on 409 avatar_conflict', async () => {
    const uploadedDataUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    vi.spyOn(avatarFileHelper, 'fileToAvatarDataUrl').mockResolvedValue(uploadedDataUrl)

    accountProfile
      .mockResolvedValueOnce({
        ok: true,
        value: makeAccountProfile({
          avatar: { source: 'generated', style: 'glass', seed: 'seed-ada-1', version: 3 }
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        value: makeAccountProfile({
          avatar: { source: 'generated', style: 'glass', seed: 'seed-other-device', version: 7 }
        })
      })

    updateAccountProfile
      .mockResolvedValueOnce({
        ok: false,
        error: {
          kind: 'validation',
          field: 'form',
          code: 'avatar_conflict',
          message: 'Avatar changed on another device. Refresh and try again.'
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        value: makeAccountProfile({
          avatar: { source: 'uploaded', uploadedAsset: uploadedDataUrl, version: 8 }
        })
      })

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: SAVED_ACCOUNTS
      })
    })

    render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    const nameInput = await screen.findByLabelText('Display name')
    await waitFor(() => expect(nameInput).toHaveProperty('value', 'Ada Moss'))

    const fileInput = document.querySelector<HTMLInputElement>('[data-avatar-file-input]')
    const file = new File(['png-bytes'], 'portrait.png', { type: 'image/png' })
    fireEvent.change(fileInput!, { target: { files: [file] } })

    await waitFor(() => expect(updateAccountProfile).toHaveBeenCalledTimes(2))
    expect(updateAccountProfile).toHaveBeenNthCalledWith(1, {
      avatarMutation: { mode: 'uploaded', uploadedAsset: uploadedDataUrl, expectedVersion: 3 }
    })
    expect(updateAccountProfile).toHaveBeenNthCalledWith(2, {
      avatarMutation: { mode: 'uploaded', uploadedAsset: uploadedDataUrl, expectedVersion: 7 }
    })
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() => {
      const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
      expect(active?.avatar).toEqual({
        source: 'uploaded',
        uploadedAsset: uploadedDataUrl,
        version: 8
      })
    })

    // If a subsequent conflict also fails on retry, stop after 1 retry and show the error cleanly.
    accountProfile.mockResolvedValueOnce({
      ok: true,
      value: makeAccountProfile({
        avatar: { source: 'uploaded', uploadedAsset: uploadedDataUrl, version: 9 }
      })
    })
    updateAccountProfile
      .mockResolvedValueOnce({
        ok: false,
        error: {
          kind: 'validation',
          field: 'form',
          code: 'avatar_conflict',
          message: 'Avatar changed on another device. Refresh and try again.'
        }
      })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          kind: 'validation',
          field: 'form',
          code: 'avatar_conflict',
          message: 'Avatar changed on another device. Refresh and try again.'
        }
      })

    fireEvent.click(screen.getByRole('button', { name: 'Randomize avatar' }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Avatar changed on another device. Refresh and try again.'
    )
    expect(updateAccountProfile).toHaveBeenCalledTimes(4)
  })

  it('shows inline errors for unsupported avatar files and failed avatar uploads', async () => {
    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: SAVED_ACCOUNTS
      })
    })

    render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    const nameInput = await screen.findByLabelText('Display name')
    await waitFor(() => expect(nameInput).toHaveProperty('value', 'Ada Moss'))

    const fileInput = document.querySelector<HTMLInputElement>('[data-avatar-file-input]')
    expect(fileInput).not.toBeNull()

    // Unsupported MIME type shows inline error without hitting the API.
    const badFile = new File(['gif-bytes'], 'anim.gif', { type: 'image/gif' })
    fireEvent.change(fileInput!, { target: { files: [badFile] } })
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Choose a PNG, JPEG, or WebP image.'
    )
    expect(updateAccountProfile).not.toHaveBeenCalled()

    // Server rejection shows inline error and leaves the saved avatar unchanged.
    const uploadedDataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4'
    vi.spyOn(avatarFileHelper, 'fileToAvatarDataUrl').mockResolvedValue(uploadedDataUrl)
    updateAccountProfile.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'validation',
        field: 'form',
        code: 'invalid_avatar',
        message: 'Avatar image is too large.'
      }
    })

    const goodFile = new File(['png-bytes'], 'photo.png', { type: 'image/png' })
    fireEvent.change(fileInput!, { target: { files: [goodFile] } })
    expect((await screen.findByRole('alert')).textContent).toContain('Avatar image is too large.')
    const active = useAppStore.getState().savedKnotportAccounts.find((a) => a.userId === 'u1')
    expect(active?.avatar).toEqual({ source: 'generated', style: 'glass', seed: 'seed-ada-1' })
  })

  it('shows Confirm on pending_review devices for a confirmed host', async () => {
    accountSecurity.mockResolvedValueOnce({
      ok: true,
      value: {
        available: true,
        email: { address: 'ada@knotport.com', verified: true },
        password: { set: true, updatedAt: '2026-12-01T00:00:00Z' },
        providers: [],
        sessions: [
          {
            id: 'asi_current',
            kind: 'app',
            appName: 'Knotport Desktop',
            deviceId: 'dev_mac_1',
            deviceName: 'Ada’s MacBook Pro',
            platform: 'macOS',
            createdAt: '2026-12-01T00:00:00Z',
            lastUsedAt: '2026-12-07T18:00:00Z',
            current: true,
            authorizationState: 'confirmed'
          },
          {
            id: 'asi_pending',
            kind: 'app',
            appName: 'Knotport Desktop',
            deviceId: 'dev_pending_2',
            deviceName: 'New Mac Studio',
            platform: 'macOS',
            createdAt: '2026-12-07T17:00:00Z',
            lastUsedAt: '2026-12-07T17:05:00Z',
            current: false,
            authorizationState: 'pending_review'
          }
        ],
        deviceAuthorizationState: 'confirmed',
        canManageOtherSessions: true,
        recentSignIn: true
      }
    })

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: CONNECTED_AUTH,
        savedKnotportAccounts: SAVED_ACCOUNTS
      })
    })

    const { unmount } = render(
      <TooltipProvider>
        <FixturePeople snapshot={readySnapshot(fixtureContacts(1))}>
          <KnotportAccountSettingsPane />
        </FixturePeople>
      </TooltipProvider>
    )

    const confirmButton = await screen.findByRole('button', { name: 'Confirm' })
    expect(screen.getByText('Pending review')).toBeTruthy()
    fireEvent.click(confirmButton)
    await waitFor(() =>
      expect(confirmAccountDevice).toHaveBeenCalledWith({ deviceId: 'dev_pending_2' })
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull())
    unmount()
  })
})
