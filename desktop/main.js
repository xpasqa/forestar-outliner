// Forestar for macOS: a thin, locked-down window around the Forestar web app.
// The app itself (and its offline cache, via the service worker) comes from
// FORESTAR_URL, so every server release reaches the desktop app too.
'use strict'
const { app, BrowserWindow, Menu, shell, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const APP_URL = process.env.FORESTAR_URL || 'https://forestar.my.id/app/'
const ORIGIN = new URL(APP_URL).origin
const HOME_URL = ORIGIN + '/'
const REPO_URL = 'https://github.com/xpasqa/forestar-outliner'

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json')
function loadBounds() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) } catch { return {} }
}
function saveBounds(win) {
  if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return
  try { fs.writeFileSync(stateFile(), JSON.stringify(win.getBounds())) } catch {}
}

const isAppUrl = (u) => { try { return new URL(u).origin === ORIGIN } catch { return false } }
const openOutside = (u) => {
  try { if (['https:', 'http:', 'mailto:'].includes(new URL(u).protocol)) shell.openExternal(u) } catch {}
}

function createWindow() {
  const b = loadBounds()
  const win = new BrowserWindow({
    width: b.width || 1280,
    height: b.height || 820,
    x: b.x,
    y: b.y,
    minWidth: 420,
    minHeight: 480,
    title: 'Forestar',
    show: false,
    backgroundColor: '#151413',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  })
  win.once('ready-to-show', () => win.show())
  for (const ev of ['resize', 'move']) win.on(ev, () => saveBounds(win))
  win.on('close', () => saveBounds(win))

  // Stay on Forestar; everything else opens in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url) && !url.startsWith('file:')) {
      e.preventDefault()
      openOutside(url)
    }
  })

  // No connection and nothing cached yet: show a small retry page.
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted */ || !isAppUrl(url)) return
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: APP_URL } })
  })

  win.loadURL(APP_URL)
  return win
}

function buildMenu() {
  const template = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Back', accelerator: 'Cmd+[', click: (_m, w) => w?.webContents.navigationHistory.goBack() },
        { label: 'Forward', accelerator: 'Cmd+]', click: (_m, w) => w?.webContents.navigationHistory.goForward() },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Forestar Website', click: () => shell.openExternal(HOME_URL) },
        { label: 'Source Code (GitHub)', click: () => shell.openExternal(REPO_URL) },
        { label: 'Report an Issue', click: () => shell.openExternal(REPO_URL + '/issues') },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (w) { if (w.isMinimized()) w.restore(); w.focus() } else createWindow()
  })

  app.whenReady().then(() => {
    // Identify the desktop app to the server (logs, future tweaks).
    session.defaultSession.setUserAgent(`${session.defaultSession.getUserAgent()} ForestarDesktop/${app.getVersion()}`)
    // Forestar needs no camera, mic, location or notifications prompts.
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'))
    app.setAboutPanelOptions({
      applicationName: 'Forestar',
      applicationVersion: app.getVersion(),
      copyright: 'Grow your forest of knowledge\nAGPL-3.0',
      website: HOME_URL,
    })
    buildMenu()
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e) => e.preventDefault())
  })
}
