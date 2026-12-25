// A Windows notification about the plans that need attention: at start, or at a time you choose.
import { describe, it, expect } from 'vitest';
import { loadApp, dayKeyOffset as day, MIN, DEFAULT_NOW } from './helpers/loadApp.js';

const plan = (extra = {}) => ({ id: 'p1', name: 'Chemistry', type: 'Exam', subjectId: 's1', created: day(-10), deadline: day(3), needMin: 600, ...extra });
const saved = ({ plans = [plan()], planned = {}, reminder, ...rest } = {}) => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4, ...(reminder && { reminder }) },
  tasks: [], session: null, subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }], plans,
  planned: Object.fromEntries(Object.entries(planned).map(([offset, min]) => [day(Number(offset)), { p1: min }])),
  planHistory: {}, ...rest,
});
function start(data, now = DEFAULT_NOW) {
  const sent = [];
  const app = loadApp({ saved: data, notifications: sent, now });
  return { app, sent };
}
const atStart = { mode: 'start', time: '18:00' };
const atSix = { mode: 'time', time: '18:00' };
const at = (hours, minutes = 0, offset = 0) => new Date(2026, 9, 28 + offset, hours, minutes).getTime();

describe('planner reminders', () => {
  it('are off unless you turn them on', () => {
    expect(start(saved()).sent).toEqual([]);
  });
  it('at start: says which plan, when it is due and how far behind you are', () => {
    const { sent } = start(saved({ reminder: atStart, planned: { '-1': 120 } }));
    expect(sent).toEqual([{ title: 'Study Timer', body: 'Chemistry in 3 days, you’re 2 h behind' }]);
  });
  it('words today and tomorrow', () => {
    const plans = [plan({ deadline: day(0) }), plan({ id: 'p2', name: 'Essay', deadline: day(1) })];
    expect(start(saved({ reminder: atStart, plans })).sent[0].body).toBe('Chemistry is due today\nEssay is due tomorrow');
  });
  it('leaves out plans that are done, past, or far off and on track', () => {
    const plans = [plan({ deadline: day(-1) }), plan({ id: 'p2', deadline: day(30) })];
    const done = plan({ id: 'p3' });
    const { sent } = start(saved({ reminder: atStart, plans: [...plans, done], planHistory: { [day(-2)]: { p3: 600 * MIN } } }));
    expect(sent).toEqual([]);
  });
  it('includes a far-off plan you are behind on', () => {
    const { sent } = start(saved({ reminder: atStart, plans: [plan({ deadline: day(30) })], planned: { '-1': 30 } }));
    expect(sent[0].body).toBe('Chemistry in 30 days, you’re 30 min behind');
  });
  it('lists the soonest three and counts the rest', () => {
    const plans = [5, 1, 4, 2, 3].map((n) => plan({ id: `p${n}`, name: `P${n}`, deadline: day(n) }));
    const lines = start(saved({ reminder: atStart, plans })).sent[0].body.split('\n');
    expect(lines).toEqual(['P1 is due tomorrow', 'P2 in 2 days', 'P3 in 3 days', 'and 2 more']);
  });
  it('only once a day, also after reopening the app', () => {
    const first = start(saved({ reminder: atStart }));
    expect(first.sent).toHaveLength(1);
    expect(start(first.app.saved()).sent).toEqual([]);
    expect(start(first.app.saved(), at(9, 0, 1)).sent).toHaveLength(1);
  });

  it('at a time: waits for it, then sends once', () => {
    const { app, sent } = start(saved({ reminder: atSix }));
    expect(sent).toEqual([]);
    app.setNow(at(17, 59)); app.run('checkReminder()');
    expect(sent).toEqual([]);
    app.setNow(at(18, 0)); app.run('checkReminder()'); app.run('checkReminder()');
    expect(sent).toHaveLength(1);
    app.setNow(at(18, 5, 1)); app.run('checkReminder()');
    expect(sent).toHaveLength(2);
  });
  it('at a time: opening the app after it sends right away', () => {
    expect(start(saved({ reminder: atSix }), at(21)).sent).toHaveLength(1);
  });
  it('with nothing to say today, a plan added later can still be announced', () => {
    const { app, sent } = start(saved({ reminder: atSix, plans: [] }), at(19));
    app.run(`state.plans.push(${JSON.stringify(plan())}); checkReminder()`);
    expect(sent).toHaveLength(1);
  });
});

describe('reminder setting', () => {
  it('is chosen in Settings, and the time only shows for “at a time”', () => {
    const { app } = start(saved());
    app.$('settingsBtn').click();
    expect(app.$('reminderMode').value).toBe('off');
    expect(app.$('reminderTimeRow').hidden).toBe(true);
    app.$('reminderMode').value = 'time';
    app.$('reminderMode').dispatchEvent(new app.window.Event('change'));
    expect(app.$('reminderTimeRow').hidden).toBe(false);
    app.$('reminderTime').value = '07:30';
    app.$('reminderTime').dispatchEvent(new app.window.Event('change'));
    expect(app.saved().settings.reminder).toEqual({ mode: 'time', time: '07:30' });
  });
  it('turning on a time already gone today sends it now', () => {
    const { app, sent } = start(saved());
    app.$('settingsBtn').click();
    app.$('reminderTime').value = '09:00';
    app.$('reminderTime').dispatchEvent(new app.window.Event('change'));
    app.$('reminderMode').value = 'time';
    app.$('reminderMode').dispatchEvent(new app.window.Event('change'));
    expect(sent).toHaveLength(1);
  });
  it('an emptied time keeps the old one', () => {
    const { app } = start(saved({ reminder: atSix }));
    app.$('settingsBtn').click();
    app.$('reminderTime').value = '';
    app.$('reminderTime').dispatchEvent(new app.window.Event('change'));
    expect(app.saved().settings.reminder.time).toBe('18:00');
    expect(app.$('reminderTime').value).toBe('18:00');
  });
  it('a backup with a broken reminder is refused', () => {
    const { app } = start(saved({ reminder: atSix }));
    const text = app.run('makeBackup()').replace('"mode": "time"', '"mode": 7');
    expect(app.run(`parseBackup(${JSON.stringify(text)})`).error).toBeTruthy();
  });
});

describe('a reminder that could not be shown', () => {
  it('is not counted as sent', () => {
    const app = loadApp({ saved: saved({ reminder: atStart }) }); // this page can't notify
    expect(app.state.reminderShown).toBeUndefined();
  });
});
