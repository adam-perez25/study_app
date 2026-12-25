// Time is credited to the day it was studied, not to the day the app got round to saving it.
// The clock moves in small steps here (a timer tick each time), like the running app.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, dayKeyOffset, MIN } from './helpers/loadApp.js';

const DAY1 = dayKeyOffset(0), DAY2 = dayKeyOffset(1);
const at = (offset, h, m = 0) => new Date(2026, 9, 28 + offset, h, m).getTime();
const studied = (app, k) => (app.state.history[k] || {}).none || 0;

let app;
afterEach(() => app?.close());

function start(now, extra) {
  app = loadApp({ now, ...extra });
  if (!extra?.saved) app.run('startSession()'); // 1 hour: focus 25, short 5, focus 30
  return app;
}
function run(ms) {
  for (let left = ms; left > 0; left -= 5000) {
    app.setNow(app.now() + Math.min(left, 5000));
    app.run('tick()');
  }
}
const later = (ms) => app.setNow(app.now() + ms);
const endNow = () => app.run('finishSession(true)');

describe('which day study time belongs to', () => {
  it('splits a focus block that crosses midnight', () => {
    start(at(0, 23, 50));
    run(25 * MIN);
    expect(studied(app, DAY1)).toBe(10 * MIN);
    expect(studied(app, DAY2)).toBe(15 * MIN);
    expect(app.state.session.focusedMs).toBe(25 * MIN);
  });

  it('keeps time paused before midnight on that day when the session ends the next day', () => {
    start(at(0, 23, 0));
    run(20 * MIN);
    app.run('togglePause()');
    later(120 * MIN);
    endNow();
    expect(studied(app, DAY1)).toBe(20 * MIN);
    expect(studied(app, DAY2)).toBe(0);
    expect(app.state.sessionLog).toEqual([DAY1]);
  });

  it('gives each side of an overnight pause its own day', () => {
    start(at(0, 23, 0));
    run(10 * MIN);
    app.run('togglePause()');
    later(120 * MIN); // 01:10
    app.run('togglePause()');
    run(15 * MIN);
    expect(studied(app, DAY1)).toBe(10 * MIN);
    expect(studied(app, DAY2)).toBe(15 * MIN);
    expect(app.state.sessionLog).toEqual([]);
  });

  it('a skip while paused credits the day of the pause', () => {
    start(at(0, 23, 0));
    run(12 * MIN);
    app.run('togglePause()');
    later(120 * MIN);
    app.run('skipBlock()');
    expect(studied(app, DAY1)).toBe(12 * MIN);
    expect(studied(app, DAY2)).toBe(0);
  });

  it('logs a session on the day it was finished studying, even if the app only notices the next day', () => {
    start(at(0, 22, 0));
    run(10 * MIN);
    later(4 * 60 * MIN);
    app.run('tick()'); // the blocks all ended before midnight
    app.run('if (state.session) finishSession(true)');
    expect(studied(app, DAY2)).toBe(0);
    expect(app.state.sessionLog).toEqual([DAY1]);
  });

  it('a session restored after the app quit credits the day the app was last running', () => {
    const blocks = [{ type: 'focus', min: 25 }, { type: 'short', min: 5 }, { type: 'focus', min: 30 }];
    const session = { blocks, index: 0, endsAt: at(0, 23, 25), pausedRemaining: null, startedAt: at(0, 23, 0), focusedMs: 0, lastSeen: at(0, 23, 18) };
    start(at(1, 9, 0), { saved: { settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session } });
    endNow();
    expect(studied(app, DAY1)).toBe(18 * MIN);
    expect(studied(app, DAY2)).toBe(0);
    expect(app.state.sessionLog).toEqual([DAY1]);
  });

  it('a paused session saved by an older version still ends normally', () => {
    const blocks = [{ type: 'focus', min: 25 }];
    const session = { blocks, index: 0, endsAt: at(0, 12, 25), pausedRemaining: 15 * MIN, startedAt: at(0, 12, 0), focusedMs: 0 };
    start(at(0, 13, 0), { saved: { settings: { hours: 0, minutes: 25, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session } });
    endNow();
    expect(studied(app, DAY1)).toBe(10 * MIN);
    expect(app.state.sessionLog).toEqual([DAY1]);
  });
});
