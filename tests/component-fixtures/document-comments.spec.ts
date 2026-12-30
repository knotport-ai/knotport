import { expect, test, type Page } from '@playwright/test'
import { openDesktop } from './click-geometry'

// The column beside a doc, the narrowest width at which every language says a refused post whole in
// two lines, and the narrower panels a small window or a split pane gives it.
const WIDTHS = [288, 280, 264, 200, 160]
// Steps of half a pixel or more count as moving.
const STILL_PX = 0.5
const COMMENT = 'Can we move the launch review to Friday?'
const EDIT = ' Or Monday'

type Places = {
  width: number
  comment: number[]
  box: number[]
  firstRow: number
  firstComment: number | null
  column: number
  below: number
}

/**
 * At each width: Comment, the comment box, the first row shown below the form, the first comment, the
 * column's height and the line under the column.
 */
const places = (page: Page): Promise<Places[]> =>
  page.evaluate((widths) => {
    const column = document.querySelector<HTMLElement>('[data-page]')
    const form = column?.querySelector('form')
    const comment = form?.querySelector('button[type="submit"]')
    const box = form?.querySelector('textarea')
    const below = document.querySelector('[data-below]')
    if (!column || !form || !comment || !box || !below) {
      throw new Error('The comments column is missing a part')
    }
    const edges = (el: Element) => {
      const r = el.getBoundingClientRect()
      return [r.x, r.y, r.width, r.height]
    }
    const at = widths.map((width) => {
      column.style.width = `${width}px`
      const firstRow = [...column.querySelectorAll('form ~ *')].find(
        (row) => row.getBoundingClientRect().height > 0
      )
      const firstComment = column.querySelector('[data-document-comment]')
      if (!firstRow) {
        throw new Error('Nothing is shown below the form')
      }
      return {
        width,
        comment: edges(comment),
        box: edges(box),
        firstRow: firstRow.getBoundingClientRect().y,
        firstComment: firstComment ? firstComment.getBoundingClientRect().y : null,
        column: column.getBoundingClientRect().height,
        below: below.getBoundingClientRect().y
      }
    })
    column.style.width = ''
    return at
  }, WIDTHS)

/** The first value of a place, or each of a box's edges, as a list. */
const values = (value: number | number[] | null): (number | null)[] =>
  Array.isArray(value) ? value : [value]

/** Every place that differs from where it was by half a pixel or more, named by width and part. */
function moves(now: Places[], then: Places[]): string[] {
  const found: string[] = []
  now.forEach((at, i) => {
    const was = then[i]
    for (const part of ['comment', 'box', 'firstRow', 'firstComment', 'column', 'below'] as const) {
      const a = values(at[part])
      const b = values(was[part])
      const moved = a.some((value, k) => {
        const old = b[k] ?? null
        return value === null || old === null ? value !== old : Math.abs(value - old) >= STILL_PX
      })
      if (moved) {
        found.push(
          `${at.width}px ${part}: ${JSON.stringify(was[part])} -> ${JSON.stringify(at[part])}`
        )
      }
    }
  })
  return found
}

const posts = (page: Page, step: 'hold' | 'refuse') =>
  page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('fixture-comment-posts', { detail }))
  }, step)

/** Sets the column to a width, or back to its own with an empty one. */
const widen = (page: Page, width: string) =>
  page.evaluate((to) => {
    const column = document.querySelector<HTMLElement>('[data-page]')
    if (column) {
      column.style.width = to
    }
  }, width)

const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  )

for (const { language, suffix, sentence } of [
  { language: 'English', suffix: '', sentence: 'Couldn’t post comment. Try again.' },
  {
    language: 'German',
    suffix: 'German',
    sentence: 'Kommentar konnte nicht gesendet werden. Versuche es erneut.'
  },
  {
    language: 'Russian',
    suffix: 'Russian',
    sentence: 'Не удалось отправить комментарий. Попробуйте снова.'
  }
]) {
  for (const { list, fixture } of [
    { list: 'no comments', fixture: 'noComments' },
    { list: 'three comments', fixture: 'threeComments' }
  ]) {
    test(`a refused comment moves nothing at any width, in ${language} with ${list}`, async ({
      page
    }) => {
      const column = page.locator('[data-page]')
      const box = column.locator('textarea')
      const comment = column.locator('form button[type="submit"]')
      const refusal = column.locator('form [role="status"]')
      const shown = column.locator('[data-document-comment]')
      const open = async () => {
        await openDesktop(
          page,
          `collaboration/documents/DocumentComments:${fixture}${suffix}`,
          'light'
        )
        await expect(column.locator('[data-load-area="loading"]')).toHaveCount(0)
        await expect(column.locator('[data-load-area="ready"]')).toHaveCount(1)
      }

      // The same comment posted at once, for where everything ends up.
      await open()
      const before = await shown.count()
      await box.fill(COMMENT + EDIT)
      await comment.click()
      await expect(shown).toHaveCount(before + 1)
      const postedAtOnce = await places(page)

      await open()
      await box.fill(COMMENT)
      const idle = await places(page)
      const unmoved = async (step: string) =>
        expect(moves(await places(page), idle), step).toEqual([])

      await posts(page, 'hold')
      await comment.click()
      await expect(comment).toBeDisabled()
      await unmoved('posting')
      await posts(page, 'refuse')
      await expect(refusal).toHaveCount(1)
      await expect(refusal).toHaveText(sentence)
      await unmoved('refused')

      // Where two lines cut the sentence short, the keyboard reaches it and the tooltip says it whole.
      await expect(refusal).not.toHaveAttribute('tabindex')
      await widen(page, '160px')
      await settle(page)
      await expect(refusal).toHaveAttribute('tabindex', '0')
      await box.focus()
      await page.keyboard.press('Tab')
      await expect(refusal).toBeFocused()
      await expect(page.getByRole('tooltip')).toHaveText(sentence)
      await page.keyboard.press('Escape')
      await box.focus()
      await widen(page, '')
      await unmoved('refused, after the tooltip')

      await box.press('End')
      await box.pressSequentially(EDIT)
      await expect(refusal).toHaveCount(0)
      await unmoved('the first edit after a refusal')

      await posts(page, 'hold')
      await comment.click()
      await expect(comment).toBeDisabled()
      await unmoved('a held retry')
      await posts(page, 'refuse')
      await expect(refusal).toHaveCount(1)
      await unmoved('refused again')

      await comment.click()
      await expect(shown).toHaveCount(before + 1)
      await expect(refusal).toHaveCount(0)
      const posted = await places(page)
      expect(moves(posted, postedAtOnce), 'posted, against a comment posted at once').toEqual([])
      expect(
        posted.map(({ width, firstComment }) => ({ width, firstComment })),
        'the new comment takes the place of the first row below the form'
      ).toEqual(idle.map(({ width, firstRow }) => ({ width, firstComment: firstRow })))
    })
  }
}
