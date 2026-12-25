// Export and import: the whole saved data as a file, and only real backups get back in.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import { EventEmitter } from 'events';
import path from 'path';
import { loadApp, dayKeyOffset, STORAGE_KEY } from './helpers/loadApp.js';
import { loadMain } from './helpers/loadMain.js';

const sample = () => ({
  settings: { hours: 2, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4, theme: 'dark' },
  tasks: [{ id: 1.5, text: 'Read', done: false }],
  session: null,
  history: { [dayKeyOffset(-1)]: { s1: 3600000 } },
  sessionCount: 1,
  sessionLog: [dayKeyOffset(-1)],
  subjects: [{ id: 's1', name: 'Maths', color: 2, hidden: false }],
  achievements: {},
  records: { tasksDone: 0, earlyStarts: 0, lateStarts: 0, longestSessionMs: 0 },
  plans: [{ id: 'p1', name: 'Exam', type: 'Exam', subjectId: 's1', created: dayKeyOffset(-3), deadline: dayKeyOffset(10), needMin: 600 }],
  daysOff: [],
  planned: { [dayKeyOffset(1)]: { p1: 60 } },
  planHistory: {},
});
const wrap = (data) => JSON.stringify({ app: 'study-timer', version: 1, exportedAt: '2026-10-28T10:00:00.000Z', data });

describe('backup file', () => {
  it('holds all the data, and reading it back gives the same', () => {
    const app = loadApp({ saved: sample() });
    const text = app.run('makeBackup()');
    const result = app.run(`parseBackup(${JSON.stringify(text)})`);
    expect(result.error).toBeUndefined();
    expect(JSON.parse(JSON.stringify(result.data))).toEqual(app.saved() ?? JSON.parse(JSON.stringify(app.state)));
  });

  const bad = [
    ['not JSON', 'hello'],
    ['another app’s file', JSON.stringify({ data: {} })],
    ['no data', JSON.stringify({ app: 'study-timer', version: 1 })],
    ['a newer format', JSON.stringify({ app: 'study-timer', version: 2, data: sample() })],
    ['subjects that are not a list', wrap({ ...sample(), subjects: {} })],
    ['a subject colour that does not exist', wrap({ ...sample(), subjects: [{ id: 's1', name: 'M', color: '2;x', hidden: false }] })],
    ['an id with markup', wrap({ ...sample(), plans: [{ ...sample().plans[0], id: 'p"><img>' }] })],
    ['an unknown plan type', wrap({ ...sample(), plans: [{ ...sample().plans[0], type: '<b>' }] })],
    ['a deadline that is not a date', wrap({ ...sample(), plans: [{ ...sample().plans[0], deadline: 'soon' }] })],
    ['study time that is not a number', wrap({ ...sample(), history: { [dayKeyOffset(-1)]: { s1: 'x' } } })],
    ['a task without text', wrap({ ...sample(), tasks: [{ id: 1, done: false }] })],
    ['a plan named __proto__ by id', wrap({ ...sample(), plans: [{ ...sample().plans[0], id: '__proto__' }] })],
  ];
  it.each(bad)('rejects %s', (_name, text) => {
    const app = loadApp();
    const result = app.run(`parseBackup(${JSON.stringify(text)})`);
    expect(result.error).toBeTruthy();
    expect(result.data).toBeUndefined();
  });

  it('accepts data from an older version, with fields missing and old day totals', () => {
    const app = loadApp();
    const old = { settings: { hours: 1 }, tasks: [], session: null, history: { '2026-01-05': 60000 } };
    expect(app.run(`parseBackup(${JSON.stringify(wrap(old))})`).error).toBeUndefined();
  });

  it('never brings a running session back', () => {
    const app = loadApp();
    const data = { ...sample(), session: { blocks: [] } };
    expect(app.run(`parseBackup(${JSON.stringify(wrap(data))})`).data.session).toBeNull();
  });
});

const flush = () => new Promise((resolve) => setImmediate(resolve));
function desktop(overrides = {}) {
  return {
    updateTimer() {}, toggleMini() {}, onCommand() {}, answerClose() {}, toggleFullScreen() {},
    exitFullScreen() {}, onFullScreen() {}, openDndSettings() {}, copyImage() {}, copyText() {},
    saveImage: async () => true, saveBackup: async () => true, openBackup: async () => null,
    ...overrides,
  };
}

describe('export and import buttons', () => {
  it('export hands the file to the app to save', async () => {
    let saved;
    const app = loadApp({ saved: sample(), desktop: desktop({ saveBackup: async (text, name) => { saved = { text, name }; return true; } }) });
    app.$('exportDataBtn').click();
    await flush();
    expect(saved.name).toBe(`study-timer-backup-${dayKeyOffset(0)}.json`);
    expect(JSON.parse(saved.text).data.subjects[0].name).toBe('Maths');
    expect(app.$('dataStatus').textContent).toBe('Data exported.');
  });

  async function importing(text, answer = 'confirmYes', saved = null) {
    const app = loadApp({ saved, desktop: desktop({ openBackup: async () => ({ text }) }) });
    let reloads = 0;
    app.window.__reload = () => { reloads++; };
    app.run('reloadApp = () => window.__reload()');
    app.$('importDataBtn').click();
    await flush();
    if (app.$('confirmDialog').open) app.$(answer).click();
    await flush();
    return { app, reloads: () => reloads };
  }

  it('import replaces the data after asking, keeping a copy of the old one', async () => {
    const mine = { ...sample(), subjects: [{ id: 's9', name: 'History', color: 0, hidden: false }] };
    const { app, reloads } = await importing(wrap(sample()), 'confirmYes', mine);
    expect(app.saved().subjects[0].name).toBe('Maths');
    expect(JSON.parse(app.window.localStorage.getItem(`${STORAGE_KEY}-before-import`)).subjects[0].name).toBe('History');
    expect(reloads()).toBe(1);
  });

  it('import does nothing if you cancel', async () => {
    const { app, reloads } = await importing(wrap(sample()), 'confirmNo');
    expect(app.state.subjects).toEqual([]);
    expect(app.saved()?.subjects ?? []).toEqual([]);
    expect(reloads()).toBe(0);
  });

  it('import says what is wrong with a file that is not a backup', async () => {
    const { app, reloads } = await importing('nope');
    expect(app.$('confirmDialog').open).toBeFalsy();
    expect(app.$('dataStatus').textContent).toContain('backup');
    expect(reloads()).toBe(0);
  });

  it('import is refused while a session is running', async () => {
    const app = loadApp({ desktop: desktop({ openBackup: async () => { throw new Error('must not be asked'); } }) });
    app.run('startSession()');
    app.$('importDataBtn').click();
    await flush();
    expect(app.$('dataStatus').textContent).toContain('session');
  });
});

describe('backup files on disk (main process)', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'study-backup-'));

  it('writes the export where you choose', async () => {
    const file = path.join(dir(), 'b.json');
    const main = loadMain({ dialog: { showSaveDialog: async () => ({ canceled: false, filePath: file }) } });
    await main.ready();
    expect(await main.invoke('backup:save', '{"a":1}', 'x.json')).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"a":1}');
  });

  it('reads the chosen file', async () => {
    const file = path.join(dir(), 'b.json');
    fs.writeFileSync(file, '{"a":2}');
    const main = loadMain({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) } });
    await main.ready();
    expect((await main.invoke('backup:open')).text).toBe('{"a":2}');
  });

  it('refuses a file far too big to be a backup', async () => {
    const file = path.join(dir(), 'big.json');
    fs.writeFileSync(file, Buffer.alloc(11 * 1024 * 1024, 32));
    const main = loadMain({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) } });
    await main.ready();
    expect((await main.invoke('backup:open')).error).toBeTruthy();
  });

  it('gives nothing back when you cancel', async () => {
    const main = loadMain({ dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } });
    await main.ready();
    expect(await main.invoke('backup:open')).toBeNull();
  });
});

describe('starting again after an import', () => {
  const navigate = (main, to) => {
    const contents = Object.assign(new EventEmitter(), {
      getURL: () => 'file:///app/src/index.html', setWindowOpenHandler() {},
    });
    main.app.emit('web-contents-created', {}, contents);
    let blocked = false;
    contents.emit('will-navigate', { preventDefault: () => { blocked = true; } }, to);
    return blocked;
  };

  it('the page may reload itself, and go nowhere else', async () => {
    const main = loadMain();
    await main.ready();
    expect(navigate(main, 'file:///app/src/index.html')).toBe(false);
    expect(navigate(main, 'https://example.com/')).toBe(true);
    expect(navigate(main, 'file:///C:/other.html')).toBe(true);
  });
});

describe('settings in a backup', () => {
  it.each([
    ['volume', { sound: { volume: 'loud' } }],
    ['mute', { sound: { muted: 'no' } }],
    ['daily goal', { dailyGoal: 'x' }],
    ['focus length', { focusLen: null, hours: '<' }],
    ['breaks', { noBreaks: 'yes' }],
  ])('a broken %s is refused', (_name, extra) => {
    const data = sample();
    Object.assign(data.settings, extra);
    expect(loadApp().run(`parseBackup(${JSON.stringify(wrap(data))})`).error).toBeTruthy();
  });
});

describe('a backup with an absurd deadline', () => {
  it('is refused, filling years day by day would freeze the app', () => {
    const app = loadApp();
    const file = { app: 'study-timer', version: 1, data: {
      settings: {}, tasks: [], plans: [{ id: 'p1', name: 'x', type: 'Exam', subjectId: 's1',
        created: '2026-01-01', deadline: '9999-12-31', needMin: 60, auto: true }] } };
    expect(app.run(`parseBackup(${JSON.stringify(JSON.stringify(file))}).error`)).toContain('plans');
  });
});
