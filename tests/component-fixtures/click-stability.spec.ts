import { expect, test, type Page } from '@playwright/test'
import type { PeopleAccountProfilePatch } from '../../src/shared/conversations/people'
import { measure, openDesktop } from './click-geometry'

test.use({ viewport: { width: 1440, height: 1040 }, reducedMotion: 'no-preference' })
test.describe.configure({ timeout: 150_000 })

const card = '#knotport-account-profile'
const row = `${card} [data-settings-row]`
const shell = {
  shell: '.settings-view-shell',
  sidebar: '[data-settings-sidebar]',
  pane: '[data-settings-card]'
}
const profile = {
  ...shell,
  scroll: '[data-settings-card] > .overflow-y-auto',
  heading: `[data-settings-group]:has(> ${card}) [data-settings-group-heading]`,
  card,
  avatar: `${card} img`,
  identity: `${row} p`,
  contact: `${row} div:has(>span>button)`,
  name: `${row}:has([id$="-display-name"])`,
  handle: `${row}:has([id$="-knotport-id"])`,
  about: `${row}:has([id$="-about"])`,
  save: '[data-save-profile]',
  nextCard: '#knotport-account-profile-card'
}

async function openProfile(page: Page) {
  await openDesktop(
    page,
    'settings/accounts/knotport/KnotportAccountSettingsPane:accountSettingsShell'
  )
  await expect(page.locator('[id$="-display-name"]').first()).toHaveValue('Ada Moss')
  await page.evaluate(async () => {
    const people = window.api.people
    const initial = await people.accountProfile()
    if (!initial.ok) {
      throw new Error('Expected a signed-in profile')
    }
    let value = initial.value
    people.accountProfile = async () => ({ ok: true, value })
    people.updateAccountProfile = async ({
      avatarMutation,
      ...fields
    }: PeopleAccountProfilePatch) => {
      await new Promise((resolve) => setTimeout(resolve, 220))
      value = { ...value, ...fields }
      if (avatarMutation) {
        value.avatar =
          avatarMutation.mode === 'uploaded'
            ? { source: 'uploaded', uploadedAsset: avatarMutation.uploadedAsset }
            : {
                source: 'generated',
                seed: avatarMutation.mode === 'generated' ? avatarMutation.seed : 'removed'
              }
      }
      return { ok: true, value }
    }
  })
}

test('profile mutations keep the entire form anchored', async ({ page }, info) => {
  await openProfile(page)
  const dice = page.locator('[data-randomize-avatar]')
  const camera = page.locator('[data-upload-avatar]')
  const save = page.locator('[data-save-profile]')
  const avatar = page.locator(profile.avatar).first()
  await page.locator(profile.scroll).evaluate((el) => {
    el.scrollTop = 60
  })
  for (let i = 1; i <= 3; i++) {
    const src = await avatar.getAttribute('src')
    await measure(info, `Randomize ${i}`, dice, profile)
    await expect(avatar).not.toHaveAttribute('src', src!)
    await expect(dice).toBeEnabled()
  }
  const image = await avatar.screenshot()
  for (const mode of ['Cancel', 'Apply', 'Invalid'] as const) {
    await measure(info, `${mode} upload`, camera, profile, async () => {
      const chooser = page.waitForEvent('filechooser')
      await camera.click()
      await (
        await chooser
      ).setFiles(
        mode === 'Cancel'
          ? []
          : {
              name: 'photo.png',
              mimeType: 'image/png',
              buffer: mode === 'Invalid' ? Buffer.from('bad') : image
            }
      )
    })
    if (mode === 'Cancel') {
      await expect(page.locator('[data-remove-avatar]')).toBeHidden()
    }
    if (mode === 'Invalid') {
      await expect(page.getByText('Could not update avatar.', { exact: true })).toBeVisible()
    }
    if (mode === 'Apply') {
      const remove = page.locator('[data-remove-avatar]')
      await expect(remove).toBeVisible()
      await measure(info, 'Remove photo', remove, profile)
      await expect(remove).toBeHidden()
    }
  }
  for (const [field, value] of [
    ['display-name', 'Ada Jones'],
    ['knotport-id', 'adajones'],
    ['about', 'Builds tools.'],
    ['display-name', '']
  ]) {
    const input = page.locator(`${card} [id$="-${field}"]`)
    const label = value ? field : 'invalid name'
    const type = async () => {
      await input.click()
      await input.fill(value)
    }
    // The card repeats the name and ID as they are typed.
    await measure(info, `Edit ${label}`, input, profile, type, {
      freeWidth: ['identity', 'contact']
    })
    await measure(info, `Save ${label}`, save, profile)
    await (value
      ? expect(save).toBeDisabled()
      : expect(input).toHaveAttribute('aria-invalid', 'true'))
  }
})

test('narrow profile keeps space for photo removal and wrapped hints', async ({ page }, info) => {
  await page.setViewportSize({ width: 800, height: 1200 })
  await openProfile(page)
  // Resize only the fixture frame. The production settings container handles the breakpoint.
  await page.locator('#component-fixture-frame').evaluate((el) => {
    el.style.width = '100vw'
  })
  const camera = page.locator('[data-upload-avatar]')
  const image = await page.locator(profile.avatar).first().screenshot()
  await measure(info, 'Narrow upload', camera, profile, async () => {
    const chooser = page.waitForEvent('filechooser')
    await camera.click()
    await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: image })
  })
  const remove = page.locator('[data-remove-avatar]')
  await expect(remove).toBeVisible()
  await measure(info, 'Narrow removal', remove, profile)
  await expect(remove).toBeHidden()
  const input = page.locator(`${card} textarea`).first()
  await input.fill('Testing wrapped hints')
  await measure(info, 'Narrow save', page.locator(profile.save), profile)
  await expect(page.locator(profile.save)).toBeDisabled()
})

const panes: [string, string, string?][] = [
  ['Agents', 'agents'],
  ['MCP servers', 'mcp-servers'],
  ['AI Provider', 'accounts'],
  ['Orchestration', 'orchestration', 'Auto-close finished workers'],
  ['Computer Use', 'computer-use'],
  ['Voice', 'voice', 'Enable Voice'],
  ['Knotport Account', 'knotport-account'],
  ['General', 'general', 'Preview tabs'],
  ['Workspace Cleanup', 'workspace-cleanup'],
  ['Connections', 'integrations'],
  ['Bots', 'bots', 'Ask before a new Home Chat'],
  ['Phone & Gateways', 'mobile', 'Show Knotport Mobile button'],
  ['Automations', 'automations', 'Show automations button'],
  ['Network', 'artifacts', 'Show Network button'],
  ['Agent Session Search', 'session-history'],
  ['Git & Source Control', 'git', 'Auto-rename branch & worktree'],
  ['Task Sources', 'tasks'],
  ['Terminal', 'terminal', 'Bold text in bright colors'],
  ['Quick Commands', 'quick-commands'],
  ['Browser', 'browser'],
  ['Mobile Emulator', 'mobile-emulator'],
  ['Appearance', 'appearance', 'Match Claude Code to terminal theme'],
  ['Chat UI', 'chat', 'Turn diffs'],
  ['Input & Editing', 'input', 'Middle-click paste'],
  ['Notifications', 'notifications', 'Task complete'],
  ['Shortcuts', 'shortcuts'],
  ['Stats & Usage', 'stats'],
  ['SSH Hosts', 'ssh'],
  ['Remote Knotport Servers', 'servers'],
  ['macOS Permissions', 'developer-permissions'],
  ['Privacy and security', 'privacy'],
  ['Advanced', 'advanced'],
  ['Experimental', 'experimental']
]

test('settings navigation and preference changes preserve the desktop chrome', async ({
  page
}, info) => {
  await openDesktop(page, 'app-shell/AppSettingsNavigation:navigation')
  await page.evaluate(async () => {
    let settings = await window.api.settings.get()
    window.api.settings.set = async (updates) => (settings = { ...settings, ...updates })
    // The fixture proxy wraps objects on read. Keep the managed server API stable across renders.
    const runtimeEnvironments = { ...window.api.runtimeEnvironments, list: async () => [] }
    window.api = Object.assign(Object.create(window.api), { runtimeEnvironments })
    window.dispatchEvent(new Event('fixture-open-settings'))
  })
  const nav = page.locator(shell.sidebar)
  await expect(nav).toBeVisible()
  for (const [label, id, toggle] of panes) {
    const link = nav
      .locator('button')
      .filter({ has: page.getByText(label, { exact: true }) })
      .first()
    await measure(info, `Navigate ${label}`, link, shell)
    const section = page.locator(`[data-settings-section="${id}"]`)
    await expect(section).toBeVisible()
    if (id === 'general') {
      const check = section.getByRole('button', { name: 'Check', exact: true })
      await measure(info, 'Check for updates', check, {
        ...shell,
        scroll: profile.scroll,
        control: '[data-settings-section="general"] div[class*="container/about-status"]'
      })
    }
    if (toggle) {
      const control = section.getByRole('switch', { name: toggle, exact: true })
      const checked = await control.getAttribute('aria-checked')
      const selector = `[role="switch"][aria-label="${toggle}"]`
      await measure(info, `Toggle ${toggle}`, control, {
        ...shell,
        scroll: profile.scroll,
        heading: '[data-settings-page-heading]',
        control: selector,
        row: `[data-settings-section="${id}"] :has(> ${selector})`
      })
      expect.soft(await control.getAttribute('aria-checked'), toggle).not.toBe(checked)
    }
  }
})

test('sidebar, chat tools and bot panel preserve adjacent surfaces', async ({ page }, info) => {
  await openDesktop(page, 'bots/BotSidebarDisclosure:fullWindow')
  const chat = {
    transcript: '[data-native-chat-scroll]',
    composer: '[data-composer-field] [data-native-chat-dock-pinned]',
    status: '[data-status-strip]',
    rail: '[data-app-rail-item="account"]'
  }
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).first()
  await expect(page.locator(chat.composer).first()).toBeVisible({ timeout: 30000 })
  await expect(button('Unfold Home Chat')).toBeVisible()
  for (const name of [
    'Unfold Home Chat',
    'Fold Home Chat',
    'Copy message',
    'Model and effort',
    'Chat settings',
    'Control center'
  ]) {
    if (name === 'Copy message') {
      await page.locator('[data-native-chat-message-author="agent"]').last().hover()
    }
    await measure(
      info,
      name,
      name === 'Copy message'
        ? page.getByRole('button', { name, exact: true }).last()
        : button(name),
      chat
    )
    if (!name.includes('Home Chat') && name !== 'Copy message') {
      await page.keyboard.press('Escape')
    }
  }
  await measure(info, 'Account menu', page.locator(chat.rail), chat)
  await page.keyboard.press('Escape')
  for (const name of ['Connectors', 'History', /^Files /, /^Home, /, 'Bot settings…']) {
    const anchors = { ...chat, header: '.right-sidebar-header-no-drag button' }
    // Only the open tab spells out its name.
    await measure(info, `Panel ${String(name)}`, button(name), anchors, undefined, {
      freeWidth: ['header']
    })
  }
  for (const name of ['Dream', 'Mute notifications', 'Task complete']) {
    const control = page.getByRole('switch', { name, exact: true })
    await measure(info, `Bot ${name}`, control, {
      ...chat,
      control: `[role=switch][aria-label="${name}"]`
    })
  }
})

test('connector consent preserves chat while updating the offer', async ({ page }, info) => {
  await openDesktop(page, 'bots/AppleConnectors:fullWindow')
  const chat = {
    transcript: '[data-native-chat-scroll]',
    composer: '[data-composer-field] [data-native-chat-dock-pinned]',
    message: '[data-native-chat-message-author="user"]'
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const connect = button('Connect Apple Calendar')
  await expect(connect).toBeVisible({ timeout: 30000 })
  for (const decision of ['Cancel', 'Continue']) {
    await measure(info, `Connector offer before ${decision}`, connect, chat)
    const dialog = page.getByRole('dialog', { name: 'Apple Calendar' })
    await measure(
      info,
      `Connector ${decision}`,
      dialog.getByRole('button', { name: decision }),
      chat
    )
    await expect(dialog).toBeHidden()
  }
  const disconnect = page
    .locator('[data-connector-card]')
    .getByRole('button', { name: 'Disconnect' })
  await measure(info, 'Connector disconnect', disconnect, chat)
  await expect(connect).toBeVisible()
})
