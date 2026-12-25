// Space pauses and resumes a session, except when it is meant for something else.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp } from './helpers/loadApp.js';

let app;
afterEach(() => app?.close());

function start() {
  app = loadApp();
  app.run('startSession()');
  return app;
}
function space(target = app.window.document.body, extra = {}) {
  const e = new app.window.KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(e);
  return e;
}
const paused = () => app.state.session.pausedRemaining != null;

describe('the Space key', () => {
  it('pauses and resumes', () => {
    start();
    expect(space().defaultPrevented).toBe(true);
    expect(paused()).toBe(true);
    space();
    expect(paused()).toBe(false);
  });

  it('held down, only counts once', () => {
    start();
    space();
    const again = space(undefined, { repeat: true });
    expect(paused()).toBe(true);
    expect(again.defaultPrevented).toBe(true); // and doesn't scroll the page
  });

  it('on a focused button presses that button instead', () => {
    start();
    expect(space(app.$('skipBtn')).defaultPrevented).toBe(false);
    expect(paused()).toBe(false);
  });

  it('does nothing to the session while a popup is open', () => {
    start();
    app.$('endBtn').click();
    expect(app.$('confirmDialog').open).toBe(true);
    space();
    expect(paused()).toBe(false);
  });

  it('still pauses after a session button was clicked with the mouse', () => {
    start();
    const btn = app.$('pauseBtn');
    btn.focus();
    btn.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(app.window.document.activeElement).not.toBe(btn);
  });

  // A popup gives the focus back to whatever had it when it opened.
  it('lets the focus go before a popup opened by a mouse click takes note of it', () => {
    start();
    const btn = app.$('endBtn');
    let focusedAtOpen = null;
    app.$('confirmDialog').showModal = function () { focusedAtOpen = app.window.document.activeElement; this.open = true; };
    btn.focus();
    btn.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(app.$('confirmDialog').open).toBe(true);
    expect(focusedAtOpen).not.toBe(btn);
  });

  it('keeps the focus on a button pressed with the keyboard', () => {
    start();
    const btn = app.$('pauseBtn');
    btn.focus();
    btn.click(); // detail 0, as when pressed with Enter or Space
    expect(app.window.document.activeElement).toBe(btn);
  });
});
