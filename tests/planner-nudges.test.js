// "Behind by 40 min": time planned on past days that you haven't studied.
import { describe, it, expect } from 'vitest';
import { loadApp, dayKeyOffset as day, MIN } from './helpers/loadApp.js';

const plan = (extra = {}) => ({ id: 'p1', name: 'Exam', type: 'Exam', subjectId: 's1', created: day(-10), deadline: day(3), needMin: 600, ...extra });
const saved = ({ planned = {}, studied = {}, plans = [plan()], ...rest } = {}) => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
  subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }],
  plans,
  planned: Object.fromEntries(Object.entries(planned).map(([offset, min]) => [day(Number(offset)), { p1: min }])),
  planHistory: Object.fromEntries(Object.entries(studied).map(([offset, min]) => [day(Number(offset)), { p1: min * MIN }])),
  ...rest,
});
const nudge = (data) => loadApp({ saved: saved(data) }).run('planNudge(state.plans[0])');

describe('how far behind a plan is', () => {
  it('is what was planned on past days and not studied', () => {
    expect(nudge({ planned: { '-2': 60, '-1': 30 }, studied: { '-2': 50 } }).behind).toBe(40);
  });
  it('is nothing when you studied what you planned, on any past day', () => {
    expect(nudge({ planned: { '-2': 60 }, studied: { '-1': 90 } }).behind).toBe(0);
  });
  it('today’s plan is not late yet, but time beyond it catches up', () => {
    expect(nudge({ planned: { '-1': 60, 0: 30 } }).behind).toBe(60);
    expect(nudge({ planned: { '-1': 60, 0: 30 }, studied: { 0: 20 } }).behind).toBe(60);
    expect(nudge({ planned: { '-1': 60, 0: 30 }, studied: { 0: 75 } }).behind).toBe(15);
  });
  it('counts the days left', () => {
    expect(nudge({}).daysLeft).toBe(3);
  });
  it('a done plan or a passed deadline is not behind', () => {
    expect(nudge({ planned: { '-1': 60 }, studied: { '-3': 600 } }).behind).toBe(0);
    expect(nudge({ planned: { '-2': 60 }, plans: [plan({ deadline: day(-1) })] }).behind).toBe(0);
  });
  it('ignores days from before stats were reset', () => {
    expect(nudge({ planned: { '-5': 60, '-1': 30 }, progressSince: day(-2) }).behind).toBe(30);
  });
});

describe('where it shows', () => {
  const data = saved({ planned: { '-1': 40, 0: 60 } });

  it('on the Today’s plan card, with the days left', () => {
    const app = loadApp({ saved: data });
    const row = app.$('todayPlanList').textContent;
    expect(row).toContain('behind by 40 min');
    expect(row).toContain('3 days left');
  });
  it('on the plan in the Planner', () => {
    const app = loadApp({ saved: data });
    app.$('planBtn').click();
    expect(app.$('planList').textContent).toContain('behind by 40 min');
  });
  it('says nothing about being behind when you are not', () => {
    const app = loadApp({ saved: saved({ planned: { 0: 60 } }) });
    app.$('planBtn').click();
    expect(app.$('planList').textContent + app.$('todayPlanList').textContent).not.toContain('behind');
  });
  it('Reset stats starts the count again', async () => {
    const app = loadApp({ saved: data });
    app.$('resetStatsBtn').click();
    app.$('confirmYes').click();
    await new Promise((r) => setImmediate(r));
    expect(app.state.progressSince).toBe(day(0));
    expect(app.run('planNudge(state.plans[0]).behind')).toBe(0);
  });
});

// A balanced plan moves missed time to later days, so past days add up to more than the plan needs.
describe('how far behind a balanced plan is', () => {
  const balanced = (extra) => plan({ auto: true, weekends: true, needMin: 600, ...extra });

  it('does not count the same missed hours again every time they move on', () => {
    // 10 h over 10 days, two days missed: the second day already carried part of the first.
    const planned = { '-2': 60, '-1': 67, 0: 67, 1: 67, 2: 67, 3: 67, 4: 67, 5: 67, 6: 67, 7: 67 };
    expect(nudge({ plans: [balanced({ deadline: day(7) })], planned }).behind).toBe(120);
  });
  it('is never more than the plan itself', () => {
    const planned = { '-3': 200, '-2': 300, '-1': 600, 0: 600 };
    expect(nudge({ plans: [balanced({ deadline: day(0) })], planned }).behind).toBeLessThanOrEqual(600);
  });
  it('takes off what you did study', () => {
    const planned = { '-2': 60, '-1': 60, 0: 60, 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 };
    expect(nudge({ plans: [balanced({ deadline: day(7) })], planned, studied: { '-2': 60 } }).behind).toBe(60);
  });
});
describe('a balanced plan you did not open for some days', () => {
  it('owes each of those days, since nothing was moved', () => {
    const planned = { '-3': 60, '-2': 60, '-1': 60 };
    expect(nudge({ plans: [plan({ auto: true, weekends: true, deadline: day(6) })], planned }).behind).toBe(180);
  });
});

describe('the day of a stats reset', () => {
  it('is not counted as missed the day after, what you studied then was erased', () => {
    expect(nudge({ planned: { '-1': 60 }, progressSince: day(-1) }).behind).toBe(0);
  });
});
