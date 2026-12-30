// Link a project's picker in Settings › Skills when its scan of this computer's projects is refused: it
// keeps its size, says the failure once with one Try again that the keyboard presses too, and says a
// later refusal in full beside a whole search field in every language.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { catalogWord, LANGUAGES } from './catalog-words'
import { measureAsync, openDesktop } from './click-geometry'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 900, height: 1400 } })

const POPUP = { popup: '[data-slot="popover-content"]' }

/** Link a project's picker, on a computer with no projects or with three. */
const PICKERS = {
  'no projects': { fixture: 'settings-failed-answers:botSkills', choice: null },
  'three projects': { fixture: 'settings-failed-answers:botSkillProjects', choice: 'handbook' }
}

for (const [projects, spec] of Object.entries(PICKERS)) {
  for (const visit of ['first', 'later'] as const) {
    test(`the project picker with ${projects} keeps its size when its ${visit} scan fails`, async ({
      page
    }, info) => {
      const logged: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('(every project) failed')) {
          logged.push(message.text())
        }
      })
      const section = page.locator('[data-page]')
      const popup = page.locator(POPUP.popup)
      const link = section.getByText('Link a project')
      await openDesktop(page, `settings/${spec.fixture}`, 'light')
      await page.locator('[data-open-page]').click()
      await expect(section.getByText('2 skills')).toBeVisible()
      if (visit === 'later') {
        await link.click()
        await expect(
          spec.choice
            ? popup.getByRole('option', { name: new RegExp(spec.choice) })
            : popup.getByText('No projects yet')
        ).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(popup).toHaveCount(0)
      }
      const held = await refuseApi(page, ['runtime.call:bots.skillProjects.scan'])
      await link.click()
      await held.untilCalled()
      await measureAsync(info, `picker ${projects} ${visit} refused`, page, POPUP, held.refuse, {
        rendered: () => expect(popup.getByText('Couldn’t load skills')).toBeVisible()
      })
      // Never a failure and an empty list at once, and one way to try again.
      await expect(popup.getByText('No projects yet')).toBeHidden()
      await expect(popup.getByRole('button', { name: 'Try again' })).toHaveCount(1)
      // The choices read before stay usable; with none read, none is offered.
      await (spec.choice && visit === 'later'
        ? expect(popup.getByRole('option', { name: new RegExp(spec.choice) })).toBeEnabled()
        : expect(popup.getByRole('option')).toHaveCount(0))
      await expect.poll(() => logged.length).toBe(1)
    })
  }
}

const SCAN = 'runtime.call:bots.skillProjects.scan'

/** Opens Link a project once, so its scan has answered, and closes it again. */
async function scanOnce(page: Page, link: Locator): Promise<void> {
  const popup = page.locator(POPUP.popup)
  await link.click()
  await expect(popup.getByRole('option', { name: /handbook/ })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
}

// Enter and Space press Try again in either place the picker says a refused scan, and choose no project.
for (const visit of ['first', 'later'] as const) {
  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} on Try again reads a ${visit} refused scan again and links no project`, async ({
      page
    }) => {
      const linked: string[] = []
      page.on('console', (message) => {
        if (message.text().startsWith('[fixture] linked projects')) {
          linked.push(message.text())
        }
      })
      const popup = page.locator(POPUP.popup)
      const link = page.locator('[data-page]').getByText('Link a project')
      await openDesktop(page, 'settings/settings-failed-answers:botSkillProjects', 'light')
      await page.locator('[data-open-page]').click()
      if (visit === 'later') {
        await scanOnce(page, link)
      }
      const held = await refuseApi(page, [SCAN])
      await link.click()
      await held.untilCalled()
      await held.refuse()
      await expect(popup.getByText('Couldn’t load skills')).toBeVisible()
      if (visit === 'later') {
        // A search leaves one project highlighted, which Enter in the menu chooses.
        await page.keyboard.type('handbook')
        await expect(popup.getByRole('option')).toHaveCount(1)
      }
      await page.keyboard.press('Tab')
      await expect(popup.getByRole('button', { name: 'Try again' })).toBeFocused()
      await page.keyboard.press(key)
      await expect.poll(held.calls).toBe(2)
      await expect(popup.getByText('Couldn’t load skills')).toBeHidden()
      expect(linked).toEqual([])
    })
  }
}

// The notice beside the search field after a later refused scan is read whole in every language, the
// field keeps its placeholder's width, and the choices stay where they were.
for (const language of LANGUAGES) {
  test(`the project picker says a later refused scan in full beside a whole search field in ${language}`, async ({
    page
  }, info) => {
    const words = (key: string): string => catalogWord(language, key)
    const popup = page.locator(POPUP.popup)
    const link = page.locator('[data-page]').getByText(words('settings.bots.skills.link'))
    // The fixture reads its language from the address, after its name.
    await openDesktop(
      page,
      `settings/settings-failed-answers:botSkillProjects&language=${language}`,
      'light'
    )
    await page.locator('[data-open-page]').click()
    await scanOnce(page, link)
    const held = await refuseApi(page, [SCAN])
    await link.click()
    await held.untilCalled()
    const anchors = { ...POPUP, choice: `${POPUP.popup} [cmdk-item]` }
    await measureAsync(info, `picker ${language} later refused`, page, anchors, held.refuse, {
      rendered: () =>
        expect(popup.getByRole('status')).toHaveText(words('emptyState.settings.skillsLoadFailed'))
    })
    const fit = await popup.locator('[data-cmdk-input-wrapper]').evaluate((row) => {
      const field = row.querySelector('input')
      const said = row.querySelector('[role="status"]')
      const again = row.querySelector('button')
      if (!field || !said || !again) {
        return null
      }
      const within = (inner: DOMRect, outer: DOMRect): boolean =>
        inner.left >= outer.left - 0.5 &&
        inner.right <= outer.right + 0.5 &&
        inner.top >= outer.top - 0.5 &&
        inner.bottom <= outer.bottom + 0.5
      // Every line its words take, wherever they run, not only the part its box shows.
      const words = document.createRange()
      words.selectNodeContents(said)
      const placeholder = document.createElement('span')
      placeholder.style.font = getComputedStyle(field).font
      placeholder.style.whiteSpace = 'nowrap'
      placeholder.style.position = 'absolute'
      placeholder.textContent = field.placeholder
      document.body.append(placeholder)
      const placeholderWidth = placeholder.getBoundingClientRect().width
      placeholder.remove()
      const shown = said.getBoundingClientRect()
      const place = row.getBoundingClientRect()
      return {
        wordsShown: [...words.getClientRects()].every(
          (line) => within(line, shown) && within(line, place)
        ),
        retryShown: within(again.getBoundingClientRect(), place),
        placeholderWhole: field.getBoundingClientRect().width >= placeholderWidth - 0.5
      }
    })
    expect(fit).toEqual({ wordsShown: true, retryShown: true, placeholderWhole: true })
    await expect(popup.getByRole('button', { name: words('emptyState.retry') })).toHaveCount(1)
    await expect(popup.getByRole('option', { name: /handbook/ })).toBeEnabled()
  })
}
