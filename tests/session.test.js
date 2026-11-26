// A running session: blocks switching, pause, skip, ending, and resuming after the app closed.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, dayKeyOffset, DEFAULT_NOW, MIN } from './helpers/loadApp.js';

const TODAY = dayKeyOffset(0);

// 1 hour plan: focus 25, short 5, focus 30.
function startOneHour(saved) {
  const app = loadApp({ saved });
  app.run('startSession()');
  return app;
}
const focusToday = (app) => (app.state.history[TODAY] || {}).none || 0;

let app;
afterEach(() => app?.close());

describe('starting a session', () => {
  it('starts on the first focus block and saves the session', () => {
    app = startOneHour();
    const s = app.state.session;
    expect(s.index).toBe(0);
    expect(s.endsAt).toBe(DEFAULT_NOW + 25 * MIN);
    expect(app.saved().session).not.toBeNull();
    expect(app.$('session').classList.contains('hidden')).toBe(false);
    expect(app.$('timeLeft').textContent).toBe('25:00');
  });
});

describe('blocks switching over time', () => {
  it('moves to the break when the focus block ends and credits its time to today', () => {
    app = startOneHour();
    app.advance(25 * MIN);
    expect(app.state.session.index).toBe(1);
    expect(app.state.session.blocks[1].type).toBe('short');
    expect(focusToday(app)).toBe(25 * MIN);
    expect(app.state.session.focusedMs).toBe(25 * MIN);
  });

  it('does not count break time as focus', () => {
    app = startOneHour();
    app.advance(30 * MIN); // through focus and the 5 min break
    expect(app.state.session.index).toBe(2);
    expect(focusToday(app)).toBe(25 * MIN);
  });

  it('catches up on several blocks at once (e.g. after the laptop slept) and finishes the session', () => {
    app = startOneHour();
    app.advance(2 * 60 * MIN);
    expect(app.state.session).toBeNull();
    expect(focusToday(app)).toBe(60 * MIN);
    expect(app.state.sessionCount).toBe(1);
    expect(app.state.sessionLog).toEqual([TODAY]);
    expect(app.$('done').classList.contains('hidden')).toBe(false);
  });

  it('with auto-start off, holds the next focus block after a break until "I\'m back"', () => {
    app = loadApp();
    app.state.settings.autoStartFocus = false;
    app.run('startSession()');
    app.advance(30 * MIN + 10 * MIN); // break ended 10 minutes ago
    const s = app.state.session;
    expect(s.index).toBe(2);
    expect(s.waiting).toBe(true);
    expect(s.pausedRemaining).toBe(25 * MIN); // nothing of the focus block used up while away
    expect(app.$('pauseBtn').textContent).toBe('I’m back');

    app.run('togglePause()'); // "I'm back"
    expect(app.state.session.waiting).toBe(false);
    expect(app.state.session.endsAt).toBe(app.now() + 25 * MIN);
  });
});

describe('pause and resume', () => {
  it('freezes the remaining time while paused', () => {
    app = startOneHour();
    app.advance(10 * MIN);
    app.run('togglePause()');
    expect(app.state.session.pausedRemaining).toBe(15 * MIN);
    app.advance(60 * MIN); // an hour away while paused
    expect(app.state.session.index).toBe(0);
    expect(app.$('timeLeft').textContent).toBe('15:00');
    expect(app.$('pauseBtn').textContent).toBe('Resume');
  });

  it('continues from where it was paused', () => {
    app = startOneHour();
    app.advance(10 * MIN);
    app.run('togglePause()');
    app.advance(60 * MIN);
    app.run('togglePause()');
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.state.session.endsAt).toBe(app.now() + 15 * MIN);
    app.advance(15 * MIN);
    expect(app.state.session.index).toBe(1);
    expect(focusToday(app)).toBe(25 * MIN);
  });
});

describe('skipping a block', () => {
  it('credits only the minutes actually focused before skipping', () => {
    app = startOneHour();
    app.advance(10 * MIN);
    app.run('skipBlock()');
    expect(app.state.session.index).toBe(1);
    expect(focusToday(app)).toBe(10 * MIN);
    expect(app.state.session.endsAt).toBe(app.now() + 5 * MIN);
  });

  it('skipping a break gives no focus time', () => {
    app = startOneHour();
    app.advance(25 * MIN);
    app.advance(2 * MIN);
    app.run('skipBlock()');
    expect(app.state.session.index).toBe(2);
    expect(focusToday(app)).toBe(25 * MIN);
  });

  it('skipping while paused keeps the next block paused at its full length', () => {
    app = startOneHour();
    app.advance(10 * MIN);
    app.run('togglePause()');
    app.run('skipBlock()');
    expect(app.state.session.pausedRemaining).toBe(5 * MIN);
    expect(focusToday(app)).toBe(10 * MIN);
  });

  it('skipping the last block ends the session early', () => {
    app = startOneHour();
    app.advance(60 * MIN); // now in the last (10 min) focus block
    app.advance(5 * MIN);
    app.run('skipBlock()');
    expect(app.state.session).toBeNull();
    expect(focusToday(app)).toBe(55 * MIN);
    expect(app.$('doneSummary').textContent).toMatch(/^Session ended early\. You completed 55 min of focus/);
  });
});

describe('ending a session', () => {
  it('ending early saves the focus so far and counts the session', () => {
    app = startOneHour();
    app.advance(12 * MIN);
    app.run('finishSession(true)');
    expect(app.state.session).toBeNull();
    expect(focusToday(app)).toBe(12 * MIN);
    expect(app.state.sessionCount).toBe(1);
    expect(app.saved().session).toBeNull();
  });

  it('ending right away (no focus at all) does not count as a session', () => {
    app = startOneHour();
    app.run('finishSession(true)');
    expect(app.state.sessionCount).toBe(0);
    expect(app.state.sessionLog).toEqual([]);
  });

  it('credits the time to the subject picked for the session', () => {
    app = loadApp({ saved: {
      settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4, subjectId: 'math' },
      tasks: [], session: null,
      subjects: [{ id: 'math', name: 'Maths', color: 0, hidden: false }],
    } });
    app.run('startSession()');
    app.advance(25 * MIN);
    expect(app.state.history[TODAY]).toEqual({ math: 25 * MIN });
  });

  it('a hidden subject is not used for a new session', () => {
    app = loadApp({ saved: {
      settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4, subjectId: 'math' },
      tasks: [], session: null,
      subjects: [{ id: 'math', name: 'Maths', color: 0, hidden: true }],
    } });
    app.run('startSession()');
    expect(app.state.session.subjectId).toBeNull();
  });

  it('the summary mentions completed tasks', () => {
    app = startOneHour({
      settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 },
      tasks: [{ id: 1, text: 'a', done: true }, { id: 2, text: 'b', done: false }],
      session: null,
    });
    app.advance(70 * MIN);
    expect(app.$('doneSummary').textContent).toBe('You completed 1 h of focus and 1 of 2 tasks.');
  });
});

describe('reopening the app with a saved session', () => {
  const savedSession = (session) => ({
    settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 },
    tasks: [],
    session: {
      blocks: [{ type: 'focus', min: 25 }, { type: 'short', min: 5 }, { type: 'focus', min: 30 }],
      index: 0, pausedRemaining: null, focusedMs: 0, subjectId: null, ...session,
    },
  });

  it('after a crash, stops the clock where the app was last seen and reopens paused', () => {
    const start = DEFAULT_NOW - 3 * 60 * MIN; // started 3 hours ago...
    app = loadApp({ saved: savedSession({
      startedAt: start, endsAt: start + 25 * MIN,
      lastSeen: start + 10 * MIN, // ...but the app died 10 minutes in
    }) });
    const s = app.state.session;
    expect(s.index).toBe(0);
    expect(s.pausedRemaining).toBe(15 * MIN);
    expect(focusToday(app)).toBe(0); // the 3 hours with the app closed aren't study time
  });

  it('a session that was simply running (seen moments ago) keeps running', () => {
    app = loadApp({ saved: savedSession({
      startedAt: DEFAULT_NOW - 10 * MIN, endsAt: DEFAULT_NOW + 15 * MIN, lastSeen: DEFAULT_NOW - 2000,
    }) });
    expect(app.state.session.pausedRemaining).toBeNull();
    expect(app.$('timeLeft').textContent).toBe('15:00');
  });

  it('a paused session stays paused with the same time left', () => {
    app = loadApp({ saved: savedSession({
      startedAt: DEFAULT_NOW - 5 * 60 * MIN, endsAt: DEFAULT_NOW - 4 * 60 * MIN,
      pausedRemaining: 7 * MIN, lastSeen: DEFAULT_NOW - 4 * 60 * MIN,
    }) });
    expect(app.state.session.pausedRemaining).toBe(7 * MIN);
    expect(app.state.session.index).toBe(0);
  });
});

describe('full screen and Do not disturb', () => {
  // Records what the app asks the desktop app to do, and lets the test send the full-screen state back.
  function fakeDesktop() {
    const calls = [];
    let fullScreenCb = null;
    const record = (name) => () => calls.push(name);
    return {
      calls,
      setFullScreen: (on) => fullScreenCb(on),
      updateTimer: () => {}, toggleMini: record('toggleMini'), onCommand: () => {}, answerClose: () => {},
      toggleFullScreen: record('toggleFullScreen'), exitFullScreen: record('exitFullScreen'),
      onFullScreen: (cb) => { fullScreenCb = cb; }, openDndSettings: record('openDndSettings'),
    };
  }
  const press = (key) => app.window.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key }));

  it('hides the buttons in a plain browser', () => {
    app = loadApp();
    for (const id of ['fullscreenBtn', 'dndBtn', 'dndHint']) expect(app.$(id).hidden).toBe(true);
  });

  it('the buttons ask the desktop app for full screen and the Windows notification settings', () => {
    const desktop = fakeDesktop();
    app = loadApp({ desktop });
    app.run('startSession()');
    expect(app.$('fullscreenBtn').hidden).toBe(false);
    app.$('fullscreenBtn').click();
    app.$('dndBtn').click();
    expect(desktop.calls).toEqual(['toggleFullScreen', 'openDndSettings']);
  });

  it('the button label follows the full-screen state, and Esc exits', () => {
    const desktop = fakeDesktop();
    app = loadApp({ desktop });
    app.run('startSession()');
    press('Escape');
    expect(desktop.calls).toEqual([]); // not in full screen: nothing to exit
    desktop.setFullScreen(true);
    expect(app.$('fullscreenBtn').textContent).toContain('Exit full screen');
    expect(app.window.document.body.classList.contains('fullscreen')).toBe(true);
    press('Escape');
    expect(desktop.calls).toEqual(['exitFullScreen']);
    desktop.setFullScreen(false);
    expect(app.$('fullscreenBtn').textContent).toContain('Full screen');
    expect(app.window.document.body.classList.contains('fullscreen')).toBe(false);
  });

  it('Esc closes an open popup instead of leaving full screen', () => {
    const desktop = fakeDesktop();
    app = loadApp({ desktop });
    app.run('startSession()');
    desktop.setFullScreen(true);
    app.$('endBtn').click();
    expect(app.$('confirmDialog').open).toBe(true);
    press('Escape');
    expect(desktop.calls).toEqual([]);
  });
});

describe('no breaks', () => {
  const tickNoBreaks = (a) => {
    a.$('noBreaks').checked = true;
    a.$('noBreaks').dispatchEvent(new a.window.Event('change'));
  };

  it('ticking "No breaks" shows one focus block in the preview and greys out the break settings', () => {
    app = loadApp();
    expect(app.$('noBreaks').checked).toBe(false);
    expect(app.$('planPreview').children.length).toBe(5); // 1 h: focus, break, focus, break, focus
    tickNoBreaks(app);
    expect(app.$('planSummary').textContent).toBe('1 focus block · 1 h of focus · no breaks');
    expect(app.$('planPreview').children.length).toBe(1);
    expect(app.$('planPreview').children[0].classList.contains('focus')).toBe(true);
    for (const id of ['focusLen', 'shortLen', 'longLen', 'longEvery']) expect(app.$(id).disabled).toBe(true);
    expect(app.$('noBreaksNote').classList.contains('hidden')).toBe(false);
  });

  it('unticking it brings back the normal plan', () => {
    app = loadApp();
    tickNoBreaks(app);
    app.$('noBreaks').checked = false;
    app.$('noBreaks').dispatchEvent(new app.window.Event('change'));
    expect(app.$('planPreview').children.length).toBe(5);
    expect(app.$('planSummary').textContent).toMatch(/of breaks$/);
    expect(app.$('focusLen').disabled).toBe(false);
    expect(app.$('noBreaksNote').classList.contains('hidden')).toBe(true);
  });

  it('is remembered after the app is reopened', () => {
    app = loadApp();
    tickNoBreaks(app);
    const saved = app.saved();
    expect(saved.settings.noBreaks).toBe(true);
    app.close();
    app = loadApp({ saved });
    expect(app.$('noBreaks').checked).toBe(true);
    expect(app.$('planPreview').children.length).toBe(1);
  });

  it('runs the session as one focus block and credits the full time', () => {
    app = loadApp();
    tickNoBreaks(app);
    app.run('startSession()');
    expect(app.state.session.blocks).toEqual([{ type: 'focus', min: 60 }]);
    expect(app.$('timeLeft').textContent).toBe('1:00:00');
    app.advance(60 * MIN);
    expect(app.state.session).toBeNull();
    expect(focusToday(app)).toBe(60 * MIN);
    expect(app.state.sessionCount).toBe(1);
    expect(app.$('done').classList.contains('hidden')).toBe(false);
  });
});

describe('session finish time', () => {
  const left = () => app.$('totalLeft').textContent;
  const totalMin = () => app.state.session.blocks.reduce((a, b) => a + b.min, 0);
  const clock = (min) => `${String(12 + Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

  it('shows when the session ends next to the time left', () => {
    app = startOneHour(); // starts at 12:00
    expect(left()).toMatch(new RegExp(`left in the session · ends at ${clock(totalMin())}$`));
  });

  it('moves later while paused and says it counts from resuming', () => {
    app = startOneHour();
    const total = totalMin();
    app.run('togglePause()');
    app.advance(10 * MIN);
    expect(left()).toMatch(new RegExp(`ends at ${clock(total + 10)} if you resume now$`));
    app.run('togglePause()');
    app.advance(1000);
    expect(left()).toMatch(new RegExp(`ends at ${clock(total + 10)}$`));
  });

  it('moves earlier when a block is skipped', () => {
    app = startOneHour();
    const total = totalMin();
    app.run('skipBlock()'); // drops the 25 min focus block
    app.advance(1000);
    expect(left()).toMatch(new RegExp(`ends at ${clock(total - 25)}$`));
  });

  it('sessionFinish adds the later blocks to the current one (pure)', () => {
    app = startOneHour();
    const f = app.run(`sessionFinish({ blocks: [{min: 25}, {min: 5}, {min: 30}], index: 1, endsAt: ${DEFAULT_NOW + 2 * MIN}, pausedRemaining: null }, ${DEFAULT_NOW})`);
    expect(f).toEqual({ leftMs: 32 * MIN, endsAt: DEFAULT_NOW + 32 * MIN, stopped: false });
  });
});
