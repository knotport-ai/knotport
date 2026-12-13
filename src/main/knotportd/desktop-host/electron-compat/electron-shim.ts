// `electron` inside knotportd. Electron main's IPC modules run unchanged for the local Tauri window:
// ipcMain registers on the desktop host, the window is one BrowserWindow whose sends are broadcasts,
// and dialogs, notifications, the Dock and menus run as the Tauri shell's native commands.
import { BaseWindow, BrowserWindow, ipcMain, webContents, webFrameMain } from './shim-ipc-window'
import { app, dialog, Notification, shell } from './shim-app-shell'
import { clipboard, Menu, MenuItem, Tray } from './shim-clipboard-menus'
import {
  autoUpdater,
  crashReporter,
  desktopCapturer,
  globalShortcut,
  MessageChannelMain,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  systemPreferences,
  utilityProcess,
  WebContentsView
} from './shim-system'

export * from './shim-ipc-window'
export * from './shim-app-shell'
export * from './shim-clipboard-menus'
export * from './shim-system'

export default {
  ipcMain,
  BrowserWindow,
  BaseWindow,
  webContents,
  webFrameMain,
  app,
  shell,
  dialog,
  Notification,
  clipboard,
  Menu,
  MenuItem,
  Tray,
  nativeTheme,
  nativeImage,
  powerMonitor,
  powerSaveBlocker,
  screen,
  systemPreferences,
  safeStorage,
  net,
  session,
  protocol,
  crashReporter,
  autoUpdater,
  utilityProcess,
  MessageChannelMain,
  WebContentsView,
  globalShortcut,
  desktopCapturer
}
