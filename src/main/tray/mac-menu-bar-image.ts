import { nativeImage, type NativeImage } from 'electron'
import {
  buildMenuBarTemplateBitmaps,
  MENU_BAR_ICON_SIZE_1X,
  MENU_BAR_ICON_SIZE_2X
} from './mac-menu-bar-glyph'

/** The Knotport pretzel as a 22pt template image with a 44px Retina representation. */
export function createMacMenuBarImage(): NativeImage | null {
  const { bitmap1x, bitmap2x } = buildMenuBarTemplateBitmaps()
  const image = nativeImage.createFromBitmap(bitmap1x, {
    width: MENU_BAR_ICON_SIZE_1X,
    height: MENU_BAR_ICON_SIZE_1X
  })
  const { width, height } = image.getSize()
  if (width <= 0 || height <= 0) {
    console.warn('[system-tray] macOS menu bar icon could not be created')
    return null
  }

  const retinaImage = nativeImage.createFromBitmap(bitmap2x, {
    width: MENU_BAR_ICON_SIZE_2X,
    height: MENU_BAR_ICON_SIZE_2X
  })
  const retinaSize = retinaImage.getSize()
  if (retinaSize.width > 0 && retinaSize.height > 0) {
    try {
      image.addRepresentation({
        scaleFactor: 2,
        dataURL: retinaImage.toDataURL()
      })
    } catch (error) {
      // Bad 2x data may blur Retina but must not abort tray creation.
      console.warn('[system-tray] macOS retina menu bar icon could not be added', error)
    }
  } else {
    console.warn('[system-tray] macOS retina menu bar icon could not be created')
  }
  // AppKit tints template images to suit light, dark and tinted menu bars.
  image.setTemplateImage(true)
  return image
}
