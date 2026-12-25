// After an import, the data it replaced can be brought back.
import { describe, it, expect } from 'vitest';
import { loadApp, STORAGE_KEY } from './helpers/loadApp.js';

const BEFORE = `${STORAGE_KEY}-before-import`;
const data = (name) => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
  subjects: [{ id: 's1', name, color: 0, hidden: false }],
});
const flush = () => new Promise((resolve) => setImmediate(resolve));
function start(before) {
  const app = loadApp({ saved: data('Now') });
  if (before !== undefined) app.window.localStorage.setItem(BEFORE, before);
  app.window.__reload = () => { app.reloads = (app.reloads || 0) + 1; };
  app.run('reloadApp = () => window.__reload()');
  app.$('settingsBtn').click();
  return app;
}
async function undo(app, answer = 'confirmYes') {
  app.$('undoImportBtn').click();
  await flush();
  if (app.$('confirmDialog').open) app.$(answer).click();
  await flush();
}

describe('undo the last import', () => {
  it('is only offered when there is something to go back to', () => {
    expect(start().$('undoImportBtn').hidden).toBe(true);
    expect(start(JSON.stringify(data('Old'))).$('undoImportBtn').hidden).toBe(false);
  });
  it('brings the old data back, and can be undone in turn', async () => {
    const app = start(JSON.stringify(data('Old')));
    await undo(app);
    expect(app.saved().subjects[0].name).toBe('Old');
    expect(JSON.parse(app.window.localStorage.getItem(BEFORE)).subjects[0].name).toBe('Now');
    expect(app.reloads).toBe(1);
  });
  it('asks first', async () => {
    const app = start(JSON.stringify(data('Old')));
    await undo(app, 'confirmNo');
    expect(app.saved().subjects[0].name).toBe('Now');
    expect(app.reloads).toBeUndefined();
  });
  it('is refused while a session is running', async () => {
    const app = start(JSON.stringify(data('Old')));
    app.run('startSession()');
    await undo(app);
    expect(app.state.subjects[0].name).toBe('Now');
    expect(app.$('dataStatus').textContent).toContain('session');
  });
});

describe('a second import', () => {
  const backup = JSON.stringify({ app: 'study-timer', version: 1, data: data('File') });
  async function ask(app) {
    app.run(`restoreBackup(${JSON.stringify(backup)})`);
    await flush();
    return app.$('confirmDialog').textContent;
  }
  it('warns that it replaces the copy "Undo last import" holds', async () => {
    expect(await ask(start(JSON.stringify(data('Old'))))).toContain('export it first');
  });
  it('says nothing about it the first time', async () => {
    expect(await ask(start())).not.toContain('export it first');
  });
});
