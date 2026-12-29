// A theme import whose second file or folder choice is refused says so in the place the themes took, so the
// dialog keeps its size and its header and footer stay where they were; a refused Ghostty config file says
// so in the place its preview takes. Either says to choose the file or folder again, whole in every language.
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { catalogWord, LANGUAGES, unseenWords } from './catalog-words'
import {
  FIXTURE_THEMES,
  geometryMetrics,
  openDesktop,
  recordAsync,
  ZERO_SHIFT,
  type FixtureTheme
} from './click-geometry'
import { refuseApi } from './refused-api'

test.use({ viewport: { width: 860, height: 1300 } })

const DIALOG = '[data-slot="dialog-content"]'

type Recording = Awaited<ReturnType<typeof recordAsync>>

/** How far these anchors of a recording moved or changed size, apart from the others. */
function metricsOf(recording: Recording, ids: readonly string[]) {
  return geometryMetrics({
    ...recording,
    shifts: [],
    resizes: recording.resizes.filter(({ anchor }) => ids.includes(anchor)),
    frames: recording.frames.map((frame) => ({
      ...frame,
      boxes: Object.fromEntries(ids.map((id) => [id, frame.boxes[id]]))
    }))
  })
}

/** The dialog and the controls at its top and bottom. */
const CONTROLS = {
  dialog: DIALOG,
  title: `${DIALOG} [data-slot="dialog-title"]`,
  chooseFile: `${DIALOG} button:has(.lucide-file-up)`,
  chooseFolder: `${DIALOG} button:has(.lucide-folder-open)`,
  cancel: `${DIALOG} [data-slot="dialog-footer"] button:first-child`,
  apply: `${DIALOG} [data-slot="dialog-footer"] button:last-child`
}

/** The words each choice is made with, and the words its refused card says to choose it again. */
const CHOICES = {
  file: {
    button: 'auto.components.settings.WarpThemeImportModal.77f3e3d390',
    again: 'emptyState.settings.chooseFileAgain'
  },
  folder: {
    button: 'auto.components.settings.WarpThemeImportModal.00aaf588da',
    again: 'emptyState.settings.chooseFolderAgain'
  }
} as const

/** Imports themes from YAML, then has the next file or folder chosen refused. */
async function refuseThemeChoice(
  page: Page,
  info: TestInfo,
  {
    theme,
    language,
    choice
  }: { theme: FixtureTheme; language: string; choice: keyof typeof CHOICES }
): Promise<void> {
  const words = (key: string): string => catalogWord(language, key)
  const dialog = page.getByRole('dialog')
  // The fixture reads its language from the address, after its name.
  await openDesktop(
    page,
    `settings/terminal/themes/TerminalThemeSections:importable&language=${language}`,
    theme
  )
  await page
    .getByRole('button', { name: words('auto.components.settings.YamlThemeImportButton.label') })
    .click()
  await expect(dialog.getByRole('button', { name: /Nord \(Warp\)/ })).toBeVisible()
  const held = await refuseApi(page, ['settings.previewWarpThemeImport'])
  // Exact, as one language's word for a file starts its word for a folder.
  await dialog.getByRole('button', { name: words(CHOICES[choice].button), exact: true }).click()
  await held.untilCalled()
  const name = `${theme} ${choice} refused in ${language}`
  const recording = await recordAsync(info, name, page, CONTROLS, held.refuse, {
    rendered: () =>
      expect(dialog.getByText(words('emptyState.settings.warpThemesLoadFailed'))).toBeVisible()
  })
  expect(recording.error).toBe('')
  // The dialog and everything at its top keep their exact places and sizes.
  expect
    .soft(metricsOf(recording, ['dialog', 'title', 'chooseFile', 'chooseFolder']), name)
    .toEqual(ZERO_SHIFT)
  // Its foot stays at its height. Import now says nothing is chosen, a label of its own width, and
  // Cancel keeps its distance from it.
  const foot = metricsOf(recording, ['cancel', 'apply'])
  expect.soft({ y: foot.maxDeltaY, height: foot.maxHeightDelta }, name).toEqual({ y: 0, height: 0 })
  const [first, last] = [recording.frames[0].boxes, recording.frames.at(-1)?.boxes ?? {}]
  expect
    .soft(last.cancel.x - first.cancel.x, name)
    .toBeCloseTo(first.apply.width - last.apply.width, 1)
  // It says to choose it again, read whole in its card and in the place the themes took.
  const said = dialog.getByText(words(CHOICES[choice].again), { exact: true })
  await expect(said).toBeVisible()
  expect.soft(await unseenWords(said, dialog.locator('[data-empty-state]')), name).toEqual({})
  expect
    .soft(await unseenWords(said, dialog.locator('.grid:has([data-empty-state]) > [inert]')), name)
    .toEqual({})
  // Only the failure shows, with nothing left to import, and the button that chose is how to try again.
  await expect(dialog.getByRole('button', { name: /Nord \(Warp\)/ })).toHaveCount(0)
  await expect(
    dialog.getByRole('button', {
      name: words('auto.components.settings.WarpThemeImportModal.1bceb1553d')
    })
  ).toBeDisabled()
  await expect(dialog.getByRole('button', { name: words('emptyState.retry') })).toHaveCount(0)
  for (const { button } of Object.values(CHOICES)) {
    await expect(dialog.getByRole('button', { name: words(button), exact: true })).toBeEnabled()
  }
}

for (const theme of FIXTURE_THEMES) {
  for (const choice of ['file', 'folder'] as const) {
    test(`a refused second ${choice} choice keeps the theme import's place in the ${theme} theme`, async ({
      page
    }, info) => {
      await refuseThemeChoice(page, info, { theme, language: 'en', choice })
    })
  }
}

for (const language of LANGUAGES.filter((language) => language !== 'en')) {
  for (const choice of ['file', 'folder'] as const) {
    test(`a refused second ${choice} choice says to choose it again, whole and in place, in ${language}`, async ({
      page
    }, info) => {
      await refuseThemeChoice(page, info, { theme: 'light', language, choice })
    })
  }
}

/** The Ghostty import's dialog, its title and choice, the place its preview takes, and its foot. */
const CONFIG_CONTROLS = {
  dialog: DIALOG,
  title: `${DIALOG} [data-slot="dialog-title"]`,
  chooseFile: `${DIALOG} button:has(.lucide-file-up)`,
  preview: `${DIALOG} .h-64`,
  cancel: `${DIALOG} [data-slot="dialog-footer"] button:first-child`
}

/** Opens the Ghostty import with no config found, then has the config file chosen refused. */
async function refuseConfigFile(
  page: Page,
  info: TestInfo,
  { theme, language }: { theme: FixtureTheme; language: string }
): Promise<void> {
  const words = (key: string): string => catalogWord(language, key)
  const dialog = page.getByRole('dialog')
  await openDesktop(
    page,
    `settings/terminal/configuration/TerminalConfigImportModal:nothingFound&language=${language}`,
    theme
  )
  await page.locator('[data-open-import]').click()
  await expect(
    dialog.getByText(words('auto.components.settings.GhosttyImportModal.not_found_choose_file'))
  ).toBeVisible()
  const choose = dialog.getByRole('button', {
    name: words('auto.components.settings.GhosttyImportModal.80e9b42a86')
  })
  const held = await refuseApi(page, ['settings.previewGhosttyImport'])
  await choose.click()
  await held.untilCalled()
  const name = `${theme} config file refused in ${language}`
  const recording = await recordAsync(info, name, page, CONFIG_CONTROLS, held.refuse, {
    rendered: () =>
      expect(dialog.getByText(words('emptyState.settings.importSettingsFailed'))).toBeVisible()
  })
  expect(recording.error).toBe('')
  // The dialog, its controls and the preview's place keep their exact places and sizes.
  expect.soft(metricsOf(recording, Object.keys(CONFIG_CONTROLS)), name).toEqual(ZERO_SHIFT)
  // It says to choose the file again, read whole in its row and in the preview's place, which doesn't
  // scroll; the button that chose is how to try again.
  const said = dialog.getByText(words('emptyState.settings.chooseFileAgain'), { exact: true })
  await expect(said).toBeVisible()
  expect.soft(await unseenWords(said, dialog.locator('[data-empty-state]')), name).toEqual({})
  expect.soft(await unseenWords(said, page.locator(CONFIG_CONTROLS.preview)), name).toEqual({})
  await expect(dialog.getByRole('button', { name: words('emptyState.retry') })).toHaveCount(0)
  await expect(choose).toBeEnabled()
}

for (const theme of FIXTURE_THEMES) {
  test(`a refused Ghostty config file keeps the import's place in the ${theme} theme`, async ({
    page
  }, info) => {
    await refuseConfigFile(page, info, { theme, language: 'en' })
  })
}

for (const language of LANGUAGES.filter((language) => language !== 'en')) {
  test(`a refused Ghostty config file says to choose it again, whole and in place, in ${language}`, async ({
    page
  }, info) => {
    await refuseConfigFile(page, info, { theme: 'light', language })
  })
}
