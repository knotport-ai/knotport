// The servers page when its SSH hosts can't be read: the failure slides open in the notice slot as one row
// with one Try again, and reading again keeps or shuts it without moving anything else.
import { expect, test, type Page } from '@playwright/test'
import { catalogWord, LANGUAGES } from './catalog-words'
import { measureAsync, openDesktop, recordAsync } from './click-geometry'
import { deferApi } from './deferred-api'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 900, height: 1400 } })

const ANCHORS = { page: '[data-page]', below: '[data-below]' }
const FAILED = 'Couldn’t load SSH hosts and unfinished moves'
const TARGETS = 'ssh.listTargets'
const MOVES = 'runtimeEnvironments.managedKnotportd.listPendingMigrations'

/** Two frames, long enough for what was just done to have laid out. */
const nextFrames = (page: Page) => () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )

// The SSH hosts on the servers page: a refused read slides open in its notice slot as one row with one Try
// again, said once, and the slide is the only motion. Try again reads again and is busy until it answers;
// refused, the row stays as it was; answered, the slot slides shut and everything below is back in place.
test('a refused SSH hosts read slides open in its slot, and Try again reads it again', async ({
  page
}, info) => {
  const section = page.locator('[data-page]')
  const toggle = page.locator('[data-open-page]')
  const failed = section.getByText(FAILED, { exact: true })
  const said = section
    .locator('[role="status"], [role="alert"], [aria-live]')
    .filter({ hasText: FAILED })
  const row = section
    .locator('[data-empty-state]')
    .filter({ has: page.getByText(FAILED, { exact: true }) })
  const retry = row.getByRole('button', { name: 'Try again' })
  const below = page.locator('[data-below]')
  await openDesktop(page, 'settings/settings-failed-answers:sshHosts', 'light')
  await toggle.click()
  await expect(section.getByText('No servers yet', { exact: true })).toBeVisible()
  const read = await refuseApi(page, ['ssh.listTargets'])
  await nextFrames(page)()
  const unfailed = (await below.boundingBox())?.y
  await expect(failed).toHaveCount(0)

  await toggle.click()
  await toggle.click()
  await read.untilCalled()
  // The slide is seen with motion on; the row itself doesn't fade or rise as well.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const opening = await recordAsync(info, 'SSH hosts refused', page, ANCHORS, read.refuse, {
    rendered: () => expect(failed).toBeVisible()
  })
  expect(
    new Set(opening.frames.map(({ boxes }) => Math.round(boxes.below.y))).size
  ).toBeGreaterThan(2)
  await expect(row).not.toHaveClass(/empty-state-enter/)
  await expect(said).toHaveCount(1)
  await expect(retry).toHaveCount(1)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  const again = await refuseApi(page, ['ssh.listTargets'])
  await measureAsync(info, 'SSH hosts read again', page, ANCHORS, () => retry.click(), {
    rendered: () => expect(retry).toHaveAttribute('aria-busy', 'true')
  })
  await again.untilCalled()
  await measureAsync(info, 'SSH hosts refused again', page, ANCHORS, again.refuse, {
    rendered: () => expect(retry).toBeEnabled()
  })
  await expect(said).toHaveCount(1)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const closing = await recordAsync(
    info,
    'SSH hosts answered',
    page,
    ANCHORS,
    () => retry.click(),
    {
      rendered: () => expect(failed).toHaveCount(0)
    }
  )
  expect(
    new Set(closing.frames.map(({ boxes }) => Math.round(boxes.below.y))).size
  ).toBeGreaterThan(2)
  expect((await below.boundingBox())?.y).toBe(unfailed)
})

// Only the unfinished moves are refused on the first read. With those unknown, the server list doesn't say
// it has none: its line keeps its place unseen and unsaid, and the row beneath names both lists the read
// could not bring. Try again reads those two
// lists and not the servers, so the list above keeps what it shows. It is busy until both lists have
// answered, whichever is slower, and a press in between starts nothing. The failure is logged once.
for (const held of [TARGETS, MOVES]) {
  const other = held === TARGETS ? MOVES : TARGETS
  const slower = held === TARGETS ? 'the SSH hosts' : 'the unfinished moves'
  test(`Try again on SSH hosts stays busy until ${slower} answer while the other list is refused`, async ({
    page
  }) => {
    const section = page.locator('[data-page]')
    const toggle = page.locator('[data-open-page]')
    const row = section
      .locator('[data-empty-state]')
      .filter({ has: page.getByText(FAILED, { exact: true }) })
    const retry = row.getByRole('button', { name: 'Try again' })
    const noServers = section.getByText('No servers yet', { exact: true })
    const logged: string[] = []
    page.on('console', (message) => {
      if (message.text().startsWith('[managed-servers]')) {
        logged.push(message.text())
      }
    })
    await openDesktop(page, 'settings/settings-failed-answers:sshHosts', 'light')
    await toggle.click()
    await expect(noServers).toBeVisible()
    const first = await refuseApi(page, [MOVES])
    await toggle.click()
    await toggle.click()
    await first.untilCalled()
    await first.refuse()
    await expect(row).toBeVisible()
    await expect(row).toContainText('Nothing was lost.')
    await expect(noServers).toBeHidden()
    await expect.poll(() => logged.length).toBe(1)
    const places = async () => ({
      noServers: await noServers.boundingBox(),
      row: await row.boundingBox(),
      below: await page.locator('[data-below]').boundingBox()
    })
    const before = await places()

    const servers = await refuseApi(page, ['runtimeEnvironments.list'])
    const refused = await refuseApi(page, [other])
    const slow = await deferApi(page, held)
    await retry.click()
    await slow.untilCalled()
    await refused.untilCalled()
    await refused.refuse()
    // One list has answered and the other has not, so Try again is still busy, and pressing it reads nothing.
    await expect(retry).toHaveAttribute('aria-busy', 'true')
    await expect(retry).toBeDisabled()
    await retry.click({ force: true })
    await nextFrames(page)()
    await expect(section.locator('[data-slot="skeleton"]')).toHaveCount(0)
    await expect(noServers).toBeHidden()
    expect(await refused.calls()).toBe(1)
    expect(await places()).toEqual(before)

    await slow.release()
    await slow.untilAnswered()
    await expect(retry).toBeEnabled()
    await expect(retry).not.toHaveAttribute('aria-busy', 'true')
    expect(await places()).toEqual(before)
    // Refused again before anything answered: still the one failure, logged once.
    expect(logged).toHaveLength(1)

    // Both lists answer: the row goes and the servers above are as they were.
    await retry.click()
    await expect(row).toHaveCount(0)
    await expect(noServers).toBeVisible()
    expect((await noServers.boundingBox())?.y).toBe(before.noServers?.y)
    expect(await servers.calls()).toBe(0)
    expect(logged).toHaveLength(1)
  })
}

/** Holds every read of the unfinished moves until `answer` gives them all the same rows. */
async function holdMoves(page: Page) {
  const handle = await page.evaluateHandle(() => {
    const api: unknown = Reflect.get(window.api.runtimeEnvironments, 'managedKnotportd')
    if (typeof api !== 'object' || api === null) {
      throw new Error('The managed server API is missing')
    }
    const held: ((rows: unknown[]) => void)[] = []
    Reflect.set(api, 'listPendingMigrations', () => new Promise((resolve) => held.push(resolve)))
    return {
      heldCalls: () => held.length,
      answer: (rows: unknown[]) => held.splice(0).forEach((resolve) => resolve(rows))
    }
  })
  return {
    untilCalled: () =>
      expect
        .poll(() => handle.evaluate((moves) => moves.heldCalls()), {
          message: 'the moves are read'
        })
        .toBeGreaterThan(0),
    answer: (rows: unknown[]) => handle.evaluate((moves, answer) => moves.answer(answer), rows)
  }
}

const PAUSED = {
  migrationId: 'move-1',
  environmentId: 'env-1',
  name: 'Build box',
  sshTargetId: 'host-a',
  phase: 'source-fenced',
  startedAt: '2026-12-20T09:00:00.000Z'
}

// While the first read of the unfinished moves is out, with no servers and no SSH hosts, the list can't
// know it is empty: it neither shows nor says "No servers yet". A paused move that arrives takes its place;
// an empty answer says it once.
for (const language of LANGUAGES) {
  test(`the server list says nothing about being empty until the moves are read, in ${language}`, async ({
    page
  }) => {
    const words = (key: string): string => catalogWord(language, key)
    const section = page.locator('[data-page]')
    const toggle = page.locator('[data-open-page]')
    const emptyWords = words('emptyState.servers.empty')
    const empty = section.getByText(emptyWords, { exact: true })
    const saidEmpty = section.getByRole('status').filter({ hasText: emptyWords })
    await openDesktop(
      page,
      `settings/settings-failed-answers:sshHostsTranslated&language=${language}`,
      'light'
    )
    const first = await holdMoves(page)
    await toggle.click()
    await first.untilCalled()
    await expect(section.locator('[aria-busy="true"]')).toHaveCount(0)
    await page.waitForTimeout(550)
    await expect(empty).toBeHidden()
    await expect(saidEmpty).toHaveCount(0)
    await first.answer([PAUSED])
    await expect(
      section.getByText(words('auto.components.settings.serverList.movePaused'), { exact: true })
    ).toBeVisible()
    await expect(
      section.getByRole('button', {
        name: words('auto.components.settings.managedServers.pending.resume')
      })
    ).toBeVisible()
    await expect(empty).toHaveCount(0)
    await expect(saidEmpty).toHaveCount(0)

    await toggle.click()
    const second = await holdMoves(page)
    await toggle.click()
    await second.untilCalled()
    await expect(empty).toBeHidden()
    await expect(saidEmpty).toHaveCount(0)
    await second.answer([])
    await expect(empty).toBeVisible()
    await expect(saidEmpty).toHaveCount(1)
  })
}

// With no servers saved, the server list and the unfinished moves are read side by side. A refused server
// list is said with its own Try again whichever answers first, and a paused move that arrives keeps its row
// and Resume beside it: the move doesn't hide the failure, nor the failure the move. Try again reads the
// servers again, and once they answer the failure goes and the move stays.
for (const first of ['servers', 'moves'] as const) {
  test(`a refused server list is said beside a paused move when the ${first} settle first`, async ({
    page
  }) => {
    const section = page.locator('[data-page]')
    const toggle = page.locator('[data-open-page]')
    const failedWords = 'Couldn’t load servers'
    const said = section
      .locator('[role="status"], [role="alert"], [aria-live]')
      .filter({ hasText: failedWords })
    const row = section
      .locator('[data-empty-state]')
      .filter({ has: page.getByText(failedWords, { exact: true }) })
    const retry = row.getByRole('button', { name: 'Try again' })
    const resume = section.getByRole('button', { name: 'Resume' })
    await openDesktop(page, 'settings/settings-failed-answers:sshHosts', 'light')
    const moves = await holdMoves(page)
    const servers = await refuseApi(page, ['runtimeEnvironments.list'])
    await toggle.click()
    await moves.untilCalled()
    await servers.untilCalled()
    if (first === 'servers') {
      await servers.refuse()
      await expect(row).toBeVisible()
      await moves.answer([PAUSED])
    } else {
      await moves.answer([PAUSED])
      await expect(resume).toBeVisible()
      await expect(row).toHaveCount(0)
      await servers.refuse()
    }
    await expect(resume).toBeVisible()
    await expect(row).toBeVisible()
    await expect(said).toHaveCount(1)
    await expect(retry).toHaveCount(1)
    await expect(section.getByText('No servers yet', { exact: true })).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

    const reads = await servers.calls()
    await retry.click()
    await expect(row).toHaveCount(0)
    expect(await servers.calls()).toBe(reads + 1)
    await expect(resume).toBeVisible()
  })
}
