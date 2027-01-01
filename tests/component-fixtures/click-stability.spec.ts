import { expect, test, type Page } from '@playwright/test'
import type { PeopleAccountProfilePatch } from '../../src/shared/conversations/people'
import {
  FIXTURE_THEMES,
  geometryMetrics,
  measure,
  openDesktop,
  recordAsync,
  ZERO_SHIFT
} from './click-geometry'
import {
  expectScrollbarsTakeRoom,
  showScrollbarLanes,
  testWithScrollbars
} from './visible-scrollbars'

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

/** Every entry of the settings list, so a label that turns bold may not move or re-wrap any of them. */
const navItems = Object.fromEntries(
  panes.map(([, id]) => [`nav-${id}`, `[data-settings-nav-item="${id}"]`])
)

for (const theme of FIXTURE_THEMES) {
  test(`settings navigation and preference changes preserve the ${theme} desktop chrome`, async ({
    page
  }, info) => {
    await openDesktop(page, 'app-shell/AppSettingsNavigation:navigation', theme)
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
    const navShell = {
      ...shell,
      header: '[data-settings-card] > :first-child',
      search: '[data-settings-sidebar] [role="combobox"]',
      tips: '[data-settings-sidebar] button:has(> [data-slot="weight-stable-label"]):not([data-settings-nav-item])',
      ...navItems
    }
    for (const [label, id, toggle] of panes) {
      const link = nav
        .locator('button')
        .filter({ has: page.getByText(label, { exact: true }) })
        .first()
      await measure(info, `Navigate ${label}`, link, navShell)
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
}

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

const CONTROLS = 'settings/form-controls/settings-shared-controls'
const LANES = 'ui/scroll-lanes'

/** Every match of `selector` as its own anchor, labelled in the page so each stays the same element. */
async function everyAnchor(page: Page, name: string, selector: string) {
  const count = await page.locator(selector).evaluateAll((elements, label) => {
    elements.forEach((element, index) => element.setAttribute(`data-anchor-${label}`, `${index}`))
    return elements.length
  }, name)
  expect(count, selector).toBeGreaterThan(0)
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `${name}-${index}`,
      `[data-anchor-${name}="${index}"]`
    ])
  )
}

for (const theme of FIXTURE_THEMES) {
  test(`picking a segment or a tab moves no other in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${CONTROLS}:controls`, theme)
    for (const [name, control, item] of [
      ['plain', '[data-segments="plain"] [role="radiogroup"]', '[role="radio"]'],
      ['equal', '[data-segments="equal"] [role="radiogroup"]', '[role="radio"]'],
      ['icons', '[data-segments="icons"] [role="radiogroup"]', '[role="radio"]'],
      ['pill', '[data-segments="pill"] [data-slot="toggle-group"]', '[role="radio"]'],
      ['tabs', '[role="tablist"]', '[role="tab"]']
    ]) {
      const items = page.locator(`${control} > ${item}`)
      const count = await items.count()
      const anchors = Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `item-${index + 1}`,
          `${control} > :nth-child(${index + 1})`
        ])
      )
      // The first item is picked already, so end on it.
      for (const index of [...Array(count).keys()].map((step) => (step + 1) % count)) {
        await measure(
          info,
          `${theme} ${name} ${index + 1}`,
          items.nth(index),
          { control, ...anchors },
          undefined,
          { includeRecentInput: true }
        )
        await expect(items.nth(index)).toHaveAttribute(
          name === 'tabs' ? 'aria-selected' : 'aria-checked',
          'true'
        )
        if (name === 'pill') {
          // Touching segments keep all four corners, wherever the picked one sits.
          await expect(items.nth(index)).toHaveCSS('border-radius', '6px')
        }
      }
    }
  })

  test(`Items and Goals stay put on the panel's content edge in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, 'bots/goals/BotGoalsView:items', theme)
    const view = '[data-bot-panel-view]'
    const left = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => {
          const words = document.createRange()
          words.selectNodeContents(el)
          return words.getBoundingClientRect().x
        })
    const edge = await left('[data-bot-panel-sticky-header] button')
    expect(await left(`${view} [data-slot="weight-stable-label"] > span`)).toBe(edge)
    expect(await left('p[role="status"]')).toBe(edge)
    // What waits still waits once Goals is open: its count stays, and only its tone changes.
    const waiting = page.locator(`${view} [aria-hidden]`)
    await expect(waiting).toHaveText('1')
    for (const name of ['Goals', 'Items']) {
      await measure(info, `${theme} show ${name}`, page.getByRole('radio', { name }), {
        band: '[data-bot-panel-sticky-header]',
        view,
        items: `${view} > :nth-child(1)`,
        goals: `${view} > :nth-child(2)`
      })
      await expect(waiting).toHaveText('1')
    }
  })

  test(`the settings list keeps every label in place in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${CONTROLS}:navigation`, theme)
    const item = (id: string) => `[data-settings-nav-item="${id}"]`
    const ids = ['agents', 'appearance', 'workspace-cleanup', 'terminal']
    const anchors = Object.fromEntries(
      ids.flatMap((id) => [
        [id, item(id)],
        [`${id}-label`, `${item(id)} [data-slot="weight-stable-label"]`]
      ])
    )
    const progress = page.locator('[data-workspace-cleanup-progress]')
    const list = {
      ...anchors,
      progress: '[data-workspace-cleanup-progress]',
      badge: `${item('terminal')} [data-slot="status-badge"]`
    }
    for (const id of ['appearance', 'workspace-cleanup', 'terminal', 'agents']) {
      await measure(info, `${theme} open ${id}`, page.locator(item(id)), list)
      await expect(page.locator(item(id))).toHaveAttribute('aria-current', 'page')
    }
    // A cleanup run starts, counts from 9 to 10 of 12, and ends beside its own entry.
    const next = page.locator('[data-step="cleanup"]')
    await expect(progress).toHaveAttribute('aria-hidden', 'true')
    for (const count of ['0/12', '9/12', '10/12', null]) {
      await measure(info, `${theme} cleanup ${count}`, next, list)
      await (count
        ? expect(progress).toHaveText(count)
        : expect(progress).toHaveAttribute('aria-hidden', 'true'))
    }
  })

  test(`late errors, values and host names push nothing in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${CONTROLS}:controls`, theme)
    const rows = await everyAnchor(page, 'row', '[data-settings-row]')
    const labels = {
      website: '[data-settings-row]:has([aria-label="Website"]) label',
      handle: '[data-settings-row]:has([aria-label="Handle"]) label'
    }
    const error = page.locator('[data-step="error"]')
    for (const shown of [true, false]) {
      await measure(info, `${theme} error ${shown}`, error, { ...rows, ...labels })
      await expect(page.getByRole('alert')).toHaveCount(shown ? 2 : 0)
    }
    const values = await everyAnchor(page, 'value', '[data-settings-row-value]')
    await expect(page.locator('[data-settings-row][aria-busy="true"]')).toHaveCount(1)
    await measure(info, `${theme} values`, page.locator('[data-step="value"]'), {
      ...rows,
      ...values
    })
    await expect(page.getByText('3 env, 2 secrets')).toBeVisible()
    const picker = page.getByRole('combobox', { name: 'Host' })
    const host = page.locator('[data-step="host"]')
    for (const name of ['Mini', 'A build machine with a name that never fits']) {
      await measure(info, `${theme} host ${name}`, host, {
        picker: '[data-host-header] [role="combobox"]',
        next: '[data-step="host"]'
      })
      await expect(picker).toHaveText(name)
    }
  })
}

for (const theme of FIXTURE_THEMES) {
  test(`a panel whose code is still loading has its full height in the ${theme} theme`, async ({
    page
  }, info) => {
    await openDesktop(page, `${CONTROLS}:lazyPanels`, theme)
    for (const [panel, module, open, settled] of [
      ['emoji', 'RepositoryIconEmojiPicker', '[role="tab"]:last-child', '.EmojiPickerReact'],
      [
        'terminal',
        'OnboardingInlineCommandTerminal',
        'button:first-child',
        '[aria-label="ZCode sign-in terminal"]'
      ]
    ]) {
      const scene = page.locator(`[data-lazy="${panel}"]`)
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      let requested = false
      await page.route(`**/${module}*`, async (route) => {
        requested = true
        await held
        await route.continue()
      })
      // Pointing at the control starts the download; pressing it shows the placeholder.
      await scene.locator(open).first().hover()
      await expect.poll(() => requested, { message: `${panel} preloads` }).toBe(true)
      await scene.locator(open).first().click()
      await expect(scene.locator('[data-slot="skeleton"], [role="status"]').first()).toBeVisible()
      await expect(scene.locator(settled)).toHaveCount(0)
      // Let the slide that opens the panel end, so only the arrival is measured.
      await scene.evaluate((element) =>
        Promise.allSettled(
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
            .map((animation) => animation.finished)
        )
      )
      const recording = await recordAsync(
        info,
        `${panel} arrives`,
        page,
        { scene: `[data-lazy="${panel}"]`, after: `[data-lazy="${panel}"] [data-after]` },
        async () => {
          release()
          await expect(scene.locator(settled)).toBeVisible({ timeout: 60_000 })
        }
      )
      expect.soft(recording.error).toBe('')
      const metrics = geometryMetrics(recording)
      // The emoji library lays out its own categories twice inside its fixed box, which Chromium counts.
      expect
        .soft(panel === 'emoji' ? { ...metrics, cls: 0 } : metrics, `${panel} arrives`)
        .toEqual(ZERO_SHIFT)
    }
  })

  testWithScrollbars(
    `a shared scroller that starts to overflow keeps its column in the ${theme} theme`,
    async ({ page }, info) => {
      for (const [name, scroller] of [
        ['dialog', '[data-slot="dialog-content"]'],
        ['disclosure', '.max-h-44'],
        ['statusDisclosure', '.max-h-44'],
        ['popover', '[data-slot="popover-content"]'],
        ['menu', '[data-slot="dropdown-menu-content"]'],
        ['submenu', '[data-slot="dropdown-menu-sub-content"]'],
        ['contextMenu', '[data-slot="context-menu-content"]'],
        ['workspaceDetails', '[data-slot="hover-card-content"]'],
        ['peek', '[data-slot="hover-card-content"]'],
        ['rowDetails', '[data-slot="hover-card-content"]'],
        // A select's viewport hides its scrollbar, so nothing may take room beside the options.
        ['select', '[data-radix-select-viewport]'],
        ['selectBelow', '[data-radix-select-viewport]'],
        ['settingsRows', '[data-settings-scroller]'],
        ['searchResults', '.scroll-stable']
      ]) {
        await openDesktop(page, `${LANES}:${name}`, theme)
        await showScrollbarLanes(page)
        const row = name === 'searchResults' ? '#lane-option-1' : '[data-lane-row="1"]'
        await expect(page.locator(row)).toBeVisible()
        const recording = await recordAsync(info, name, page, { row }, () =>
          page.evaluate(() => window.dispatchEvent(new Event('fixture-fill-rows')))
        )
        const list = page.locator(scroller).first()
        await (name.startsWith('select')
          ? expect(page.locator('[data-slot="select-content"]')).toHaveCSS('overflow-y', 'hidden')
          : expectScrollbarsTakeRoom(list))
        expect(
          await page
            .locator(scroller)
            .first()
            .evaluate((el) => el.scrollHeight > el.clientHeight),
          `${name} overflows`
        ).toBe(true)
        const { maxWidthDelta } = geometryMetrics(recording)
        expect(maxWidthDelta, name).toBe(0)
      }
    }
  )
}
