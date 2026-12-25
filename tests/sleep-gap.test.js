// The laptop sleeps in the middle of a session: the time asleep isn't study time.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, dayKeyOffset, DEFAULT_NOW, MIN } from './helpers/loadApp.js';

const TODAY = dayKeyOffset(0);
const focusToday = (app) => (app.state.history[TODAY] || {}).none || 0;

let app;
afterEach(() => app?.close());

function start() {
  app = loadApp();
  app.run('startSession()'); // 1 hour: focus 25, short 5, focus 30
  return app;
}

describe('sleep in the middle of a session', () => {
  it('pauses where the app was last running', () => {
    start().advance(10 * MIN);
    app.sleep(2 * 60 * MIN);
    const s = app.state.session;
    expect(s).not.toBeNull();
    expect(s.index).toBe(0);
    expect(s.pausedRemaining).toBeGreaterThanOrEqual(15 * MIN);
    expect(s.pausedRemaining).toBeLessThanOrEqual(15 * MIN + 5000);
    expect(app.state.sessionCount).toBe(0);
    expect(focusToday(app)).toBe(0);
    expect(app.$('pauseBtn').textContent).toBe('Resume');
  });

  it('keeps the blocks that had finished before sleeping', () => {
    start().advance(25 * MIN);
    app.sleep(60 * MIN);
    expect(app.state.session.index).toBe(1);
    expect(focusToday(app)).toBe(25 * MIN);
  });

  it('resumes with the time that was left', () => {
    start().advance(10 * MIN);
    app.sleep(60 * MIN);
    app.run('togglePause()');
    app.advance(5 * MIN);
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.state.session.endsAt - app.now()).toBeGreaterThanOrEqual(10 * MIN);
    expect(app.state.session.endsAt - app.now()).toBeLessThanOrEqual(10 * MIN + 5000);
  });

  it('skipping before the timer has ticked after waking starts the next block in full', () => {
    start().advance(10 * MIN);
    app.setNow(app.now() + 60 * MIN);
    app.run('skipBlock()');
    expect(app.state.session.index).toBe(1);
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.state.session.endsAt - app.now()).toBe(5 * MIN);
  });

  it('a short hiccup keeps counting', () => {
    start().advance(10 * MIN);
    app.sleep(50 * 1000);
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.state.session.endsAt).toBe(DEFAULT_NOW + 25 * MIN);
  });

  it('resuming a pause before the timer has ticked after waking does not count the sleep as a gap', () => {
    start().advance(10 * MIN);
    app.run('togglePause()');
    app.setNow(app.now() + 60 * MIN);
    app.run('togglePause()');
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.state.session.endsAt - app.now()).toBe(15 * MIN);
  });
});
