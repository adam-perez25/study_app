// The app left open overnight: coming back to it shows the new day.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, dayKeyOffset, DEFAULT_NOW } from './helpers/loadApp.js';

const day = (offset) => dayKeyOffset(offset);
const DAY_MS = 24 * 3600000;
const saved = () => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
  history: { [day(0)]: { none: 20 * 60000 } },
  subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }],
  plans: [{ id: 'p1', name: 'Calculus exam', type: 'Exam', subjectId: 's1', created: day(-5), deadline: day(10), needMin: 600 }],
  planned: { [day(1)]: { p1: 90 } },
});

let app;
afterEach(() => app?.close());

describe('the day changing while the app is open', () => {
  it.each([
    ['focus', (w) => w.dispatchEvent(new w.Event('focus'))],
    ['visibility', (w) => w.document.dispatchEvent(new w.Event('visibilitychange'))],
  ])("refreshes today's plan and goal on %s", (_name, comeBack) => {
    app = loadApp({ saved: saved() });
    expect(app.$('todayPlanCard').hidden).toBe(true);
    expect(app.$('todayText').textContent).toContain('20 min /');
    app.setNow(DEFAULT_NOW + DAY_MS);
    comeBack(app.window);
    expect(app.$('todayPlanCard').hidden).toBe(false);
    expect(app.$('todayPlanList').textContent).toContain('Calculus exam');
    expect(app.$('todayText').textContent).toContain('0 min /');
  });

  it('redraws an open planner for the new day', () => {
    app = loadApp({ saved: saved() });
    app.$('planBtn').click();
    app.setNow(DEFAULT_NOW + DAY_MS);
    app.window.dispatchEvent(new app.window.Event('focus'));
    expect(app.window.document.querySelector('#calendar .today').dataset.day).toBe(day(1));
  });
});
