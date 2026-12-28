// What the macOS packages leave out to keep the download small, and the checks that each cut
// happened without losing the copy the app still needs. All of it runs before code signing.
const { execFileSync } = require('node:child_process')
const { existsSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

// Chromium's locale folders for each Knotport UI language; a new UI language needs a row here.
// Other system languages fall back to English in Chromium's own menus and dialogs.
const CHROMIUM_LOCALES_BY_UI_LANGUAGE = {
  en: ['en', 'en_GB'],
  zh: ['zh_CN'],
  'zh-Hant': ['zh_TW'],
  ja: ['ja'],
  ko: ['ko'],
  de: ['de'],
  es: ['es', 'es_419'],
  fr: ['fr'],
  pt: ['pt_BR', 'pt_PT'],
  tr: ['tr'],
  ru: ['ru']
}
const CHROMIUM_LOCALES = Object.values(CHROMIUM_LOCALES_BY_UI_LANGUAGE).flat()
// Chromium ships each locale again for every grammatical gender it can address the user in.
const LOCALE_VARIANTS = ['', '_FEMININE', '_MASCULINE', '_NEUTER']
// Underscores, as in the .lproj names: the builder does not match en-GB against en_GB.
const macElectronLanguages = CHROMIUM_LOCALES.flatMap((locale) =>
  LOCALE_VARIANTS.map((variant) => `${locale}${variant}`)
)

// The builder turns this into Contents/Resources/icon.icns, so the app needs no copy of its own.
const MAC_APP_ICON_INPUT = 'resources/build/icon.icns'

const MOBILE_WEB_PREFIX = 'out/mobile-web/'
const LIPO_ARCH = { arm64: 'arm64', x64: 'x86_64' }

function failure(message) {
  return new Error(`[macos-package-trimming] ${message}`)
}

/**
 * Leaves the phone page only in app.asar.unpacked, where the desktop serves it. The deployment
 * template then names that copy, and a server package gets every file back when it is assembled.
 */
function shareMobileWebBundle(resourcesDir, target) {
  // Loaded here so that reading the packaging config does not need the template tooling.
  const {
    compactPackagedKnotportdTemplate
  } = require('../../knotportd-distribution/template/compact-packaged-knotportd-template.cjs')
  compactPackagedKnotportdTemplate(resourcesDir, [target], [MOBILE_WEB_PREFIX])
  const duplicate = join(resourcesDir, 'knotportd-template', 'out', 'mobile-web')
  if (existsSync(duplicate)) {
    throw failure(
      `${duplicate} differs from the app's own out/mobile-web; build the template again from the same page`
    )
  }
}

/** The builder only warns when its language list matches nothing, so check what it left. */
function verifyPackagedLocales(contentsDir) {
  const frameworkResources = join(
    contentsDir,
    'Frameworks',
    'Electron Framework.framework',
    'Resources'
  )
  const wanted = new Set(macElectronLanguages.map((language) => `${language}.lproj`))
  for (const directory of [join(contentsDir, 'Resources'), frameworkResources]) {
    const extra = readdirSync(directory).filter(
      (name) => name.endsWith('.lproj') && !wanted.has(name)
    )
    if (extra.length > 0) {
      throw failure(`unsupported locales left in ${directory}: ${extra.sort().join(', ')}`)
    }
  }
  const missing = [
    ...CHROMIUM_LOCALES.map((locale) => join(`${locale}.lproj`, 'locale.pak')),
    'icudtl.dat'
  ].filter((file) => !existsSync(join(frameworkResources, file)))
  if (missing.length > 0) {
    throw failure(`missing from ${frameworkResources}: ${missing.join(', ')}`)
  }
}

function verifyPackagedAppIcon(contentsDir) {
  const icon = join(contentsDir, 'Resources', 'icon.icns')
  if (!existsSync(icon)) {
    throw failure(`missing app icon at ${icon}`)
  }
  const duplicate = join(contentsDir, 'Resources', 'app.asar.unpacked', MAC_APP_ICON_INPUT)
  if (existsSync(duplicate)) {
    throw failure(`duplicate app icon at ${duplicate}`)
  }
}

/** Knotport's own helpers only; serve-sim keeps both slices for simulators that run under Rosetta. */
function verifyHelperArchitecture(executables, arch) {
  for (const file of executables) {
    const found = execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8' }).trim()
    if (found !== LIPO_ARCH[arch]) {
      throw failure(
        `${file} must hold only ${LIPO_ARCH[arch]}, found ${found}; build it with --single-arch`
      )
    }
  }
}

/** `helpers` names the executables staged beside the app's own in Contents/MacOS. */
function verifyTrimmedMacPackage(appPath, { arch, helpers }) {
  const contentsDir = join(appPath, 'Contents')
  verifyPackagedLocales(contentsDir)
  verifyPackagedAppIcon(contentsDir)
  const menuBar = join(
    contentsDir,
    'Resources/Knotport Menu Bar.app/Contents/MacOS/knotport-menu-bar'
  )
  verifyHelperArchitecture(
    [
      ...helpers.map((name) => join(contentsDir, 'MacOS', name)),
      // An inventory may leave the menu bar app out.
      ...(existsSync(menuBar) ? [menuBar] : [])
    ],
    arch
  )
}

module.exports = {
  CHROMIUM_LOCALES_BY_UI_LANGUAGE,
  MAC_APP_ICON_INPUT,
  macElectronLanguages,
  shareMobileWebBundle,
  verifyTrimmedMacPackage
}
