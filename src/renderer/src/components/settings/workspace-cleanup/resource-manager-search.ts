import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'

export const getResourceManagerSearch = createLocalizedCatalog(() => ({
  title: translate('statusBar.resources.resourceManager', 'Resource Manager'),
  keywords: [
    translate('resourceManager.cleanup.swap', 'High swap usage'),
    translate('resourceManager.cleanup.disk', 'Low disk space'),
    translate('resourceManager.cleanup.caches', 'Build caches'),
    translate('resourceManager.cleanup.temporary', 'Temporary files'),
    translate('resourceManager.cleanup.clearCaches', 'Clear caches'),
    translate('resourceManager.cleanup.clearFiles', 'Clear files')
  ]
}))
