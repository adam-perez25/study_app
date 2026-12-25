// A finished plan says how what you studied compares with what you had planned.
import { describe, it, expect } from 'vitest';
import { loadApp, dayKeyOffset as day, MIN } from './helpers/loadApp.js';

const plan = (extra = {}) => ({ id: 'p1', name: 'Exam', type: 'Exam', subjectId: 's1', created: day(-10), deadline: day(-1), needMin: 600, ...extra });
function card({ p = plan(), planned = {}, studied = {}, ...rest } = {}) {
  const app = loadApp({ saved: {
    settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
    subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }], plans: [p],
    planned: Object.fromEntries(Object.entries(planned).map(([o, min]) => [day(Number(o)), { p1: min }])),
    planHistory: Object.fromEntries(Object.entries(studied).map(([o, min]) => [day(Number(o)), { p1: min * MIN }])),
    ...rest,
  } });
  app.$('planBtn').click();
  return app.$('planList').textContent;
}

describe('review of a finished plan', () => {
  it('compares planned with studied after the deadline', () => {
    expect(card({ planned: { '-3': 120, '-2': 60 }, studied: { '-3': 90 } })).toContain('You planned 3h and studied 1h 30m');
  });
  it('does the same for a plan you completed early', () => {
    const text = card({ p: plan({ deadline: day(5), needMin: 120 }), planned: { '-2': 60, 3: 60 }, studied: { '-2': 120 } });
    expect(text).toContain('You planned 1h and studied 2h'); // days still ahead don't count
  });
  it('says nothing when you never planned any day', () => {
    expect(card({ studied: { '-2': 60 } })).not.toContain('You planned');
  });
  it('a running plan has no review yet', () => {
    expect(card({ p: plan({ deadline: day(5) }), planned: { '-2': 60 } })).not.toContain('You planned');
  });
});

describe('review of a finished balanced plan', () => {
  it('is left out, since missed hours moved on and the days add up to more than was ever planned', () => {
    expect(card({ p: plan({ auto: true, needMin: 300 }), planned: { '-3': 300, '-2': 300 } })).not.toContain('You planned');
  });
});

describe('a plan that stopped being balanced', () => {
  it('has no review either, its old days still hold the moved hours', () => {
    expect(card({ p: plan({ wasAuto: true }), planned: { '-3': 300, '-2': 300 } })).not.toContain('You planned');
  });
  it('remembers it was balanced when you turn balancing off', () => {
    const app = loadApp({ saved: {
      settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
      subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }], plans: [plan({ auto: true, deadline: day(5) })],
    } });
    app.run("openPlanForm(state.plans[0]); $('planAutoFill').checked = false; savePlanForm({ preventDefault() {} })");
    expect(app.state.plans[0]).toMatchObject({ wasAuto: true });
  });
});
