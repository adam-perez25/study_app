// Electron entry point: opens the app in its own desktop window, plus the floating mini timer.
const { app, BrowserWindow, screen, ipcMain, shell, clipboard, nativeImage, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

// Default window size, never larger than the screen's free space (minus the title bar).
const WIDTH = 1000;
const HEIGHT = 850;
const MINI_WIDTH = 280;
const MINI_HEIGHT = 112;

let mainWin = null;
let miniWin = null;
let miniAuto = false;   // true when the mini timer opened because the app was minimized
let miniPos = null;     // where the user last dragged the mini timer
let timer = null;       // latest timer snapshot from the app, or null when no session is running

const preload = path.join(__dirname, 'preload.js');

function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  mainWin = new BrowserWindow({
    width: Math.min(WIDTH, area.width - 40),
    height: Math.min(HEIGHT, area.height - 60),
    useContentSize: true, // width/height are the page area, not counting the window frame
    minWidth: 420,
    minHeight: 560,
    title: 'Study Timer',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      preload,
      backgroundThrottling: false, // keep blocks switching on time while minimized
    },
  });
  mainWin.loadFile(path.join(__dirname, 'src', 'index.html'));
  // Icon and name Windows uses for this window's taskbar button (and when pinning it)
  mainWin.setAppDetails({
    appId: 'study-timer',
    // Installed app: its own exe (which has the icon built in; Windows can't read files
    // inside app.asar). Dev (`npm start`): electron.exe plus the project folder.
    appIconPath: app.isPackaged ? process.execPath : path.join(__dirname, 'assets', 'icon.ico'),
    relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${__dirname}"`,
    relaunchDisplayName: 'Study Timer',
  });

  // During a session the mini timer pops up whenever the app isn't the active window
  // (minimized, or you clicked another window) and goes away when you come back to it.
  const autoOpenMini = () => { if (timer && !miniWin) openMini(true); };
  const autoCloseMini = () => { if (miniAuto) closeMini(); };
  mainWin.on('blur', autoOpenMini);
  mainWin.on('minimize', autoOpenMini);
  mainWin.on('focus', autoCloseMini);
  mainWin.on('restore', autoCloseMini);
  // Closing during a session: the app asks (in its own silent popup) whether to end the
  // session, saving the time studied, or keep going. It answers through 'close:answer'.
  let allowClose = false;
  mainWin.on('close', (e) => {
    if (allowClose || !timer) return;
    e.preventDefault();
    showMain();
    mainWin.webContents.send('command', 'confirm-close');
  });
  ipcMain.on('close:answer', (_e, endAndClose) => {
    if (!endAndClose || !mainWin) return;
    allowClose = true;
    mainWin.close();
  });
  // Lets the session screen switch its button between "Full screen" and "Exit full screen".
  mainWin.on('enter-full-screen', () => mainWin.webContents.send('fullscreen', true));
  mainWin.on('leave-full-screen', () => mainWin.webContents.send('fullscreen', false));
  mainWin.on('closed', () => {
    mainWin = null;
    closeMini();
  });
}

function openMini(auto) {
  if (miniWin) return miniWin.focus();
  miniAuto = auto;
  const area = screen.getPrimaryDisplay().workArea;
  miniWin = new BrowserWindow({
    width: MINI_WIDTH,
    height: MINI_HEIGHT,
    // Bottom-right corner by default, or wherever it was dragged last time
    x: miniPos ? miniPos.x : area.x + area.width - MINI_WIDTH - 16,
    y: miniPos ? miniPos.y : area.y + area.height - MINI_HEIGHT - 16,
    frame: false,
    thickFrame: false, // no invisible resize border around the frameless window
    resizable: false,
    minWidth: MINI_WIDTH, maxWidth: MINI_WIDTH,
    minHeight: MINI_HEIGHT, maxHeight: MINI_HEIGHT,
    maximizable: false,
    minimizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: 'Study Timer',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { contextIsolation: true, preload },
    show: false,
  });
  // Appear without taking focus, so the window you just switched to stays active
  miniWin.once('ready-to-show', () => miniWin?.showInactive());
  miniWin.setAlwaysOnTop(true, 'floating');
  miniWin.loadFile(path.join(__dirname, 'src', 'mini.html'));
  miniWin.webContents.on('did-finish-load', () => miniWin?.webContents.send('timer', timer));
  // Stop at the screen edges while dragging, instead of sliding off screen
  miniWin.on('will-move', (e, newBounds) => {
    const fitted = fitOnScreen(newBounds);
    if (fitted.x !== newBounds.x || fitted.y !== newBounds.y) {
      e.preventDefault();
      miniWin.setBounds(fitted);
    }
  });
  miniWin.on('moved', () => {
    miniPos = fitOnScreen(miniWin.getBounds());
    miniWin.setBounds(miniPos);
  });
  miniWin.setBounds(fitOnScreen(miniWin.getBounds())); // in case the screen changed since last time
  // 'closed' arrives late: by then a new mini timer may be open, which must not be forgotten.
  const win = miniWin;
  win.on('closed', () => { if (miniWin === win) miniWin = null; });
}

// Pushes bounds back inside the free area (not under the taskbar) of the screen the
// mouse is on, so the mini timer can still be dragged across to a second monitor.
// Always returns the fixed size too: on scaled displays, reusing the reported size
// makes the window grow a little with every move.
function fitOnScreen(b) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  return {
    x: Math.round(Math.min(Math.max(b.x, area.x), area.x + area.width - MINI_WIDTH)),
    y: Math.round(Math.min(Math.max(b.y, area.y), area.y + area.height - MINI_HEIGHT)),
    width: MINI_WIDTH,
    height: MINI_HEIGHT,
  };
}

function closeMini() {
  if (miniWin) miniWin.close();
  miniWin = null;
  miniAuto = false;
}

function showMain() {
  if (!mainWin) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}

// The app sends a snapshot whenever the timer changes (new block, pause, skip, end).
ipcMain.on('timer:update', (_e, snapshot) => {
  timer = snapshot;
  if (!timer) {
    if (mainWin?.isFullScreen()) mainWin.setFullScreen(false); // full screen is only for sessions
    return closeMini();
  }
  miniWin?.webContents.send('timer', timer);
});

ipcMain.on('mini:toggle', () => (miniWin ? closeMini() : openMini(false)));

ipcMain.on('fullscreen:toggle', () => mainWin?.setFullScreen(!mainWin.isFullScreen()));
ipcMain.on('fullscreen:exit', () => mainWin?.setFullScreen(false));

// Windows has no supported way for apps to switch Do not disturb on, so open the
// Notifications page of Windows Settings, where its switch is at the top.
ipcMain.on('dnd:open', () => shell.openExternal('ms-settings:notifications'));

// Share cards: the page draws the card and sends it as a PNG data URL.
const isPng = (url) => typeof url === 'string' && url.startsWith('data:image/png;base64,');
ipcMain.on('share:copy-image', (_e, url) => {
  if (isPng(url)) clipboard.writeImage(nativeImage.createFromDataURL(url));
});
ipcMain.on('share:copy-text', (_e, text) => {
  if (typeof text === 'string') clipboard.writeText(text);
});
ipcMain.handle('share:save-image', async (_e, url, name) => {
  if (!isPng(url) || !mainWin) return false;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWin, {
    defaultPath: path.join(app.getPath('pictures'), path.basename(String(name))),
    filters: [{ name: 'PNG image', extensions: ['png'] }],
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, nativeImage.createFromDataURL(url).toPNG());
  return true;
});

// Export and import of the app's data as a file. A real backup is far below the size limit.
const BACKUP_MAX_BYTES = 10 * 1024 * 1024;
const BACKUP_FILTERS = [{ name: 'Study Timer backup', extensions: ['json'] }];
ipcMain.handle('backup:save', async (_e, text, name) => {
  if (typeof text !== 'string' || !mainWin) return false;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWin, {
    defaultPath: path.join(app.getPath('documents'), path.basename(String(name))),
    filters: BACKUP_FILTERS,
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, text, 'utf8');
  return true;
});
ipcMain.handle('backup:open', async () => {
  if (!mainWin) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: BACKUP_FILTERS });
  if (canceled || !filePaths?.[0]) return null;
  if (fs.statSync(filePaths[0]).size > BACKUP_MAX_BYTES) return { error: 'That file is too big to be a Study Timer backup.' };
  return { text: fs.readFileSync(filePaths[0], 'utf8') };
});

// Buttons on the mini timer.
ipcMain.on('mini:command', (_e, cmd) => {
  if (cmd === 'open') {
    closeMini();
    showMain();
  } else if (cmd === 'close') {
    closeMini();
  } else {
    mainWin?.webContents.send('command', cmd); // pause / skip are handled by the app
  }
});

// The windows only show the app's own pages: no going elsewhere (reloading the page it's on is fine,
// as after importing data) and no new windows.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e, url) => { if (url !== contents.getURL()) e.preventDefault(); });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

// Lets Windows group the taskbar button under the app's own name and icon.
app.setAppUserModelId('study-timer');

// When it shows a notification, Electron writes its own Start Menu shortcut "Electron.lnk"
// (Electron's name and icon) with this app's ID, and Windows then shows "Electron" on the
// notifications. An empty hidden folder with that name stops it from being written, so
// Windows uses the "Study Timer" shortcut instead.
function blockElectronShortcut() {
  if (process.platform !== 'win32' || path.basename(process.execPath).toLowerCase() !== 'electron.exe') return;
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  try {
    const stat = fs.existsSync(link) ? fs.statSync(link) : null;
    if (stat?.isDirectory()) return;
    if (stat) {
      if (shell.readShortcutLink(link).appUserModelId !== 'study-timer') return; // not ours
      fs.unlinkSync(link);
    }
    fs.mkdirSync(link);
    require('child_process').execFile('attrib', ['+h', link], () => {});
  } catch { /* not critical: only affects the notification's name and icon */ }
}

// Saved data has always lived in %APPDATA%\study-timer; keep it there now that the app
// has a display name ("Study Timer"), which would otherwise pick a new, empty folder.
if (path.basename(app.getPath('userData')) === app.getName()) {
  app.setPath('userData', path.join(app.getPath('appData'), 'study-timer'));
}

// Only one copy at a time: a second one can't read the saved data while the first holds it,
// so it would look empty and whatever you did in it would be lost. Starting the app again
// shows the window that is already open. (Asked after userData is set: the lock lives there.)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.whenReady().then(() => {
    blockElectronShortcut();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
