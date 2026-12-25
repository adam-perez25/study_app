// Runs main.js against a fake Electron, so its window handling can be tested without a screen.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..', '..');

// lock: what requestSingleInstanceLock() answers (false = another copy is already running).
function loadMain({ lock = true, dialog = {} } = {}) {
  const handlers = {};
  const windows = [];
  const pending = []; // window events Electron would deliver later
  const calls = { quit: 0 };

  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.shown = 0;
      this.focused = 0;
      this.minimized = false;
      this.webContents = Object.assign(new EventEmitter(), { send: () => {} });
      windows.push(this);
    }
    loadFile() {}
    setAppDetails() {}
    setAlwaysOnTop() {}
    setBounds() {}
    getBounds() { return { x: 0, y: 0, width: 280, height: 112 }; }
    showInactive() {}
    show() { this.shown++; }
    focus() { this.focused++; }
    restore() { this.minimized = false; }
    isMinimized() { return this.minimized; }
    isFullScreen() { return false; }
    close() { pending.push(() => this.emit('closed')); } // 'closed' is not immediate in Electron
    static getAllWindows() { return windows; }
  }

  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => lock,
    quit: () => { calls.quit++; },
    whenReady: () => Promise.resolve(),
    setPath: () => {},
    getPath: () => path.join('C:', 'fake', 'userData'),
    getName: () => 'Study Timer',
    setAppUserModelId: () => {},
  });
  const ipcMain = Object.assign(new EventEmitter(), { handle: (name, fn) => { handlers[name] = fn; } });
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const electron = {
    app,
    BrowserWindow: FakeWindow,
    ipcMain,
    screen: {
      getPrimaryDisplay: () => ({ workArea: area, workAreaSize: area }),
      getDisplayNearestPoint: () => ({ workArea: area }),
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    },
    shell: {}, clipboard: {}, nativeImage: {}, dialog,
  };

  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'), {
    require: (name) => (name === 'electron' ? electron : require(name)),
    __dirname: ROOT,
    process: { platform: 'linux', execPath: '/usr/bin/electron' },
    console,
  }, { filename: 'main.js' });

  return {
    app, ipcMain, windows, calls,
    invoke: (name, ...args) => handlers[name]({}, ...args), // what ipcRenderer.invoke reaches
    ready: () => new Promise((resolve) => setImmediate(resolve)),
    flush: () => { while (pending.length) pending.shift()(); },
  };
}

module.exports = { loadMain };
