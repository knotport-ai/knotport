import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

function errorText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).toLowerCase()
}

export function pluginInstallErrorMessage(cause: unknown): string {
  const detail = errorText(cause)
  if (detail.includes('knotport-plugin.json') && /(missing|unreadable|no )/.test(detail)) {
    return translate(
      'auto.components.settings.pluginError.installManifestMissing',
      "No readable knotport-plugin.json was found. Choose the plugin's root folder."
    )
  }
  if (detail.includes('invalid manifest')) {
    return translate(
      'auto.components.settings.pluginError.installManifestInvalid',
      'knotport-plugin.json is invalid. Ask the plugin author to fix the manifest.'
    )
  }
  if (detail.includes('requires knotport')) {
    return translate(
      'auto.components.settings.pluginError.incompatible',
      'This plugin requires a different Knotport version.'
    )
  }
  if (/(symlink|outside|absolute|path traversal|drive prefix)/.test(detail)) {
    return translate(
      'auto.components.settings.pluginError.installUnsafePath',
      'The plugin contains an unsafe file path or symlink and was not installed.'
    )
  }
  if (/(exceeds|too many)/.test(detail)) {
    return translate(
      'auto.components.settings.pluginError.installLimit',
      "The plugin exceeds Knotport's install size or file-count limits."
    )
  }
  if (detail.includes('moved after it was checked')) {
    return translate(
      'auto.components.settings.pluginError.installGitMoved',
      'The repository changed after Knotport checked it. Try again.'
    )
  }
  // Why: a fork of an official template keeps its reserved id/publisher, and this refusal used to
  // fall through to a generic failure with no hint to rename (#12598). Checked before the Git
  // heuristic because a reserved key such as `github.x` contains "git".
  if (detail.includes('reserved for official knotport plugins')) {
    return translate(
      'auto.components.settings.pluginError.installReservedIdentity',
      'This plugin uses a name reserved for official Knotport plugins, which install only from Knotport’s catalog. For your own copy or fork, change "id" in knotport-plugin.json so it doesn’t start with "knotport-", and set "publisher" to your own name.'
    )
  }
  if (/(git|repository|fetch|clone|checkout|remote)/.test(detail)) {
    return translate(
      'auto.components.settings.pluginError.installGit',
      "Couldn't fetch this Git revision. Check the URL, #ref, and access."
    )
  }
  return translate(
    'auto.components.settings.PluginInstallDialog.installFailed',
    'Plugin installation failed. Check the source and try again.'
  )
}

/** `installed`: a copy Knotport installed, so its user can't edit the manifest; dev folders can. */
export function invalidPluginErrorMessage(
  detailValue: string,
  installed = false,
  t: Translate = translate
): string {
  const detail = detailValue.toLowerCase()
  // Why everything but a version gap: the user of an installed copy can't fix its files.
  if (installed && !detail.includes('requires knotport')) {
    return t(
      'auto.components.settings.pluginError.installedManifestUnloadable',
      "This version can't load in this Knotport. Update or reinstall it."
    )
  }
  if (detail.includes('missing knotport-plugin.json')) {
    return t(
      'auto.components.settings.pluginError.invalidManifestMissing',
      'The plugin root is missing knotport-plugin.json. Add it, then refresh plugins.'
    )
  }
  if (detail.includes('invalid manifest')) {
    return t(
      'auto.components.settings.pluginError.invalidManifest',
      'knotport-plugin.json is invalid. Fix it, then refresh plugins.'
    )
  }
  if (detail.includes('artifact')) {
    return t(
      'auto.components.settings.pluginError.invalidArtifact',
      'A worker or panel file is missing or unsafe. Fix it, then refresh.'
    )
  }
  if (detail.includes('requires knotport')) {
    return t(
      'auto.components.settings.pluginError.incompatible',
      'This plugin requires a different Knotport version.'
    )
  }
  return t(
    'auto.components.settings.PluginSettingsRow.invalidPluginError',
    "This plugin's files are invalid. Fix them, then refresh."
  )
}

export function pluginConsentErrorMessage(cause: unknown): string {
  const detail = errorText(cause)
  if (/(changed|fingerprint|current|stale|review)/.test(detail)) {
    return translate(
      'auto.components.settings.pluginError.consentChanged',
      'This plugin changed while you were reviewing it. Review it again.'
    )
  }
  return translate(
    'auto.components.settings.PluginConsentDialog.decisionFailed',
    'Could not save the permission decision. Try again.'
  )
}
