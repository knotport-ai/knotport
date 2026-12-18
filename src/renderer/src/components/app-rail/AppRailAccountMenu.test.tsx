// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useHelpMenuController } from '@/components/sidebar/chrome/help-menu-controller'
import { useAppStore } from '@/store'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type {
  KnotportProfileAuthStatus,
  KnotportProfileCloudSummary,
  SavedKnotportAccountSummary
} from '../../../../shared/knotport-profiles/knotport-profiles'
import { AppRailAccountMenu, appRailAccount } from './AppRailAccountMenu'
import { AppRailAccountMenuContent } from './AppRailAccountMenuContent'
import { DropdownMenu } from '@/components/ui/dropdown-menu'

const CLOUD: KnotportProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'u1',
  email: 'alex@example.com',
  displayName: 'Alex Chen',
  linkedAt: 1
}

const SAVED: SavedKnotportAccountSummary[] = [
  {
    userId: 'u1',
    cloudProfileId: 'c1',
    email: 'alex@example.com',
    displayName: 'Alex Chen',
    knotportId: 'alexchen',
    avatar: { source: 'generated', style: 'glass', seed: 'seed-alex' },
    lastActiveAt: 200,
    isActive: true
  },
  {
    userId: 'u2',
    cloudProfileId: 'c2',
    email: 'lin@example.com',
    displayName: 'Lin Varga',
    knotportId: 'linvarga',
    avatar: { source: 'generated', style: 'glass', seed: 'seed-lin' },
    lastActiveAt: 100,
    isActive: false
  }
]

const AUTH_CONNECTED: KnotportProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: CLOUD
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('appRailAccount and multi-account rail menu', () => {
  it('prefers the display name, then the email, then the fallback', () => {
    expect(appRailAccount(CLOUD, 'Knotport account')).toEqual({
      name: 'Alex Chen',
      email: 'alex@example.com',
      initial: 'A'
    })
    expect(appRailAccount({ ...CLOUD, displayName: '  ' }, 'Knotport account').name).toBe(
      'alex@example.com'
    )
    expect(appRailAccount(undefined, 'Knotport account')).toEqual({
      name: 'Knotport account',
      email: undefined,
      initial: 'K'
    })
  })

  it('renders a rounded-square DiceBear glass avatar on the rail trigger and switches saved accounts in 1 click', async () => {
    const switchKnotportAccount = vi.fn(async () => null)
    const connectAnotherKnotportAccount = vi.fn(async () => null)
    const openSettingsTarget = vi.fn()

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: AUTH_CONNECTED,
        savedKnotportAccounts: SAVED,
        switchKnotportAccount,
        connectAnotherKnotportAccount,
        openSettingsTarget
      })
    })

    const help = { items: <div data-testid="help-items" /> }

    const { container } = render(
      <TooltipProvider>
        <AppRailAccountMenu
          help={help}
          milestones={null}
          settingsActive={false}
          onOpenSettings={() => {}}
          tabStop
        />
      </TooltipProvider>
    )

    const avatarTile = container.querySelector('[data-app-rail-item="account"] [class*="17%"]')
    expect(avatarTile).not.toBeNull()
    expect(avatarTile?.querySelector('img')?.getAttribute('src')).toContain('data:image/svg+xml')

    render(
      <TooltipProvider>
        <DropdownMenu open>
          <AppRailAccountMenuContent
            account={appRailAccount(CLOUD, 'Knotport account')}
            help={help}
            milestones={null}
            settingsActive={false}
            settingsLabel="Settings"
            onOpenSettings={() => {}}
            onRequestSignOut={() => {}}
            triggerRef={{ current: null }}
            viewAtOpenRef={{ current: 'terminal' }}
          />
        </DropdownMenu>
      </TooltipProvider>
    )

    expect(await screen.findByText('Alex Chen')).toBeTruthy()
    expect(screen.getByText('Lin Varga')).toBeTruthy()
    expect(screen.getByText('Add another account')).toBeTruthy()
    expect(screen.getByText('Account settings')).toBeTruthy()

    fireEvent.click(screen.getByText('Lin Varga'))
    await waitFor(() => expect(switchKnotportAccount).toHaveBeenCalledWith('u2'))
  })

  it('renders the full help menu deterministically without Suspense disappearance and supports My Card and Invite link', async () => {
    const writeClipboardText = vi.fn(async () => {})
    const originalApi = window.api
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ...originalApi,
        ui: { ...originalApi?.ui, writeClipboardText }
      }
    })
    const toastSuccess = vi.spyOn(toast, 'success')
    const onOpenMyCard = vi.fn()

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: AUTH_CONNECTED,
        savedKnotportAccounts: SAVED
      })
    })

    function Harness(): React.JSX.Element {
      const help = useHelpMenuController(null, 'grouped')
      return (
        <TooltipProvider>
          <DropdownMenu open>
            <AppRailAccountMenuContent
              account={appRailAccount(CLOUD, 'Knotport account')}
              help={help}
              milestones={{ done: 3, total: 7 }}
              settingsActive={false}
              settingsLabel="Settings"
              onOpenSettings={() => {}}
              onOpenMyCard={onOpenMyCard}
              onRequestSignOut={() => {}}
              triggerRef={{ current: null }}
              viewAtOpenRef={{ current: 'terminal' }}
            />
          </DropdownMenu>
        </TooltipProvider>
      )
    }

    try {
      render(<Harness />)

      for (const label of [
        'My Card',
        'Invite link',
        'Account settings',
        'Quick tips',
        '3/7',
        'Settings',
        'Keyboard Shortcuts',
        'Check for Updates',
        'Restart Knotport',
        'Sign out'
      ]) {
        expect(screen.getByText(label)).toBeTruthy()
      }
      for (const omitted of ['Milestones', 'Onboarding', 'GitHub', 'Discord', 'X']) {
        expect(screen.queryByText(omitted)).toBeNull()
      }

      fireEvent.click(screen.getByText('My Card'))
      expect(onOpenMyCard).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByText('Invite link'))
      await waitFor(() =>
        expect(writeClipboardText).toHaveBeenCalledWith('https://knotport.com/invite/alexchen')
      )
      expect(toastSuccess).toHaveBeenCalledWith('Invite link copied', {
        description: 'https://knotport.com/invite/alexchen'
      })
    } finally {
      toastSuccess.mockRestore()
      Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
    }
  })

  it('opens the My Card profile dialog when My Card is selected from AppRailAccountMenu', async () => {
    const accountProfile = vi.fn(async () => ({
      ok: true as const,
      value: {
        accountId: AccountIdSchema.parse('u1'),
        knotportId: 'alexchen',
        accountNumber: '204817736',
        knotportIdChangeAvailableAt: null,
        displayName: 'Alex Chen',
        primaryEmail: 'alex@example.com',
        primaryEmailVerified: true,
        about: 'Building multi-agent workflows.',
        location: 'San Francisco',
        timeZone: 'America/Los_Angeles',
        website: 'https://alex.dev',
        avatar: { source: 'generated' as const, style: 'glass' as const, seed: 'seed-alex' }
      }
    }))
    const originalApi = window.api
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ...originalApi,
        people: { ...originalApi?.people, accountProfile }
      }
    })

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: AUTH_CONNECTED,
        savedKnotportAccounts: SAVED
      })
    })

    function MenuHarness(): React.JSX.Element {
      const help = useHelpMenuController(null, 'grouped')
      return (
        <TooltipProvider>
          <AppRailAccountMenu
            help={help}
            milestones={{ done: 2, total: 5 }}
            settingsActive={false}
            onOpenSettings={() => {}}
            tabStop
          />
        </TooltipProvider>
      )
    }

    try {
      const { container } = render(<MenuHarness />)
      const trigger = container.querySelector<HTMLElement>('[data-app-rail-item="account"]')
      expect(trigger).not.toBeNull()
      fireEvent.keyDown(trigger!, { key: 'Enter', bubbles: true })

      const myCardItem = await screen.findByText('My Card')
      fireEvent.click(myCardItem)

      expect(await screen.findByText('Building multi-agent workflows.')).toBeTruthy()
      expect(screen.getByText('San Francisco')).toBeTruthy()
      expect(screen.getByText('alex.dev').getAttribute('title')).toBe('https://alex.dev')
    } finally {
      Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
    }
  })
})
