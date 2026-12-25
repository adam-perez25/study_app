// The box for typing a plan's time: clicking elsewhere must still do what was clicked, and
// closing it without a change leaves the day alone.
import { describe, it, expect, afterEach } from 'vitest';
import { loadApp, dayKeyOffset } from './helpers/loadApp.js';

const day = (offset) => dayKeyOffset(offset); // today is Wed 28 Oct 2026
const settings = { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 };
const subjects = [{ id: 's1', name: 'Maths', color: 0, hidden: false }];
const plan = (extra) => ({ id: 'p1', name: 'Calculus exam', type: 'Exam', subjectId: 's1', created: day(-5), deadline: day(10), needMin: 600, ...extra });

let app;
afterEach(() => app?.close());

function open(extra) {
  app = loadApp({ saved: { settings: { ...settings }, tasks: [], session: null, history: {}, subjects, planned: { [day(0)]: { p1: 60 } }, plans: [plan(extra)] } });
  app.$('planBtn').click();
}
const find = (sel) => app.window.document.querySelector(sel);
const mouse = (el, type) => el.dispatchEvent(new app.window.MouseEvent(type, { bubbles: true }));
const settle = () => new Promise((resolve) => app.window.setTimeout(resolve, 10));
function edit(value) {
  find('[data-edit="p1"]').click();
  const input = find('.d-time-input');
  if (value != null) input.value = value;
  return input;
}
// A real click elsewhere: the box loses focus between the mouse going down and coming up.
async function clickElsewhere(input, target) {
  mouse(target, 'mousedown');
  input.blur();
  expect(target.isConnected).toBe(true); // still there to receive the click
  mouse(target, 'mouseup');
  mouse(target, 'click');
  await settle();
}

describe('typing a time and clicking elsewhere', () => {
  it('keeps the typed time and applies the + clicked', async () => {
    open();
    await clickElsewhere(edit('2:00'), find('[data-step="15"]'));
    expect(app.state.planned[day(0)].p1).toBe(135);
    expect(find('[data-edit="p1"]').textContent).toBe('2h 15m');
  });

  it('opens the other day clicked', async () => {
    open();
    await clickElsewhere(edit('2:00'), find(`[data-day="${day(1)}"]`));
    expect(app.state.planned[day(0)].p1).toBe(120);
    expect(app.run('planner.selected')).toBe(day(1));
  });

  it('moves the box to another plan clicked, leaving no dead box behind', async () => {
    app = loadApp({ saved: { settings: { ...settings }, tasks: [], session: null, history: {}, subjects, planned: { [day(0)]: { p1: 60, p2: 30 } }, plans: [plan(), plan({ id: 'p2', name: 'Essay' })] } });
    app.$('planBtn').click();
    await clickElsewhere(edit('2:00'), find('[data-edit="p2"]'));
    const boxes = app.window.document.querySelectorAll('.d-time-input');
    expect([...boxes].map((b) => b.dataset.plan)).toEqual(['p2']);
    expect(find('[data-edit="p1"]').textContent).toBe('2h');
  });

  it('redraws after a click on nothing in particular', async () => {
    open();
    await clickElsewhere(edit('2:00'), app.$('calTitle'));
    expect(find('.d-time-input')).toBeNull();
    expect(find('[data-edit="p1"]').textContent).toBe('2h');
  });
});

describe('closing the box without a change', () => {
  it.each([['clicking away'], ['pressing Enter']])('does not pin the day (%s)', async (how) => {
    open({ auto: true });
    const before = JSON.stringify(app.state.plans[0].pinned || []);
    const input = edit();
    if (how === 'pressing Enter') input.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    else input.blur();
    await settle();
    expect(JSON.stringify(app.state.plans[0].pinned || [])).toBe(before);
    expect(find('.d-time-input')).toBeNull();
  });
});
