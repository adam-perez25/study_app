// Saved data that can't be read is put aside before anything overwrites it, and you're told.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, STORAGE_KEY } from './helpers/loadApp.js';

let app;
afterEach(() => app?.close());

const backups = () => Object.keys(app.window.localStorage).filter((k) => k.startsWith(`${STORAGE_KEY}-corrupt-`));

describe('unreadable saved data', () => {
  it.each([['cut off', '{"history":{"2026-10-01":'], ['not an object', '"oops"']])('is kept in a copy (%s)', (_name, raw) => {
    app = loadApp({ rawSaved: raw });
    app.run('updatePreview()'); // anything that saves
    expect(backups()).toHaveLength(1);
    expect(app.window.localStorage.getItem(backups()[0])).toBe(raw);
    expect(app.$('dataNotice').hidden).toBe(false);
    expect(app.$('dataNotice').textContent).toContain(backups()[0]);
    expect(app.saved().tasks).toEqual([]); // the app starts fresh
  });

  it('says nothing about data it can read, or a first start', () => {
    app = loadApp();
    expect(app.$('dataNotice').hidden).toBe(true);
    expect(backups()).toHaveLength(0);
    app.close();
    app = loadApp({ saved: { settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null } });
    expect(app.$('dataNotice').hidden).toBe(true);
    expect(backups()).toHaveLength(0);
  });

  it('is left untouched when the copy can\'t be written', () => {
    app = loadApp({ rawSaved: '{broken', fullStorage: true });
    app.run('updatePreview()');
    expect(app.window.localStorage.getItem(STORAGE_KEY)).toBe('{broken');
    expect(app.$('dataNotice').textContent).toContain('nothing you do now will be saved');
  });
});
