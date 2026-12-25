// A plan's topic checklist: edit it in the plan form, tick topics off, see "1/3 topics".
import { describe, it, expect } from 'vitest';
import { loadApp, dayKeyOffset as day } from './helpers/loadApp.js';

const plan = (extra = {}) => ({ id: 'p1', name: 'Exam', type: 'Exam', subjectId: 's1', created: day(-10), deadline: day(5), needMin: 600, ...extra });
const topics = () => [{ id: 't1', text: 'Waves', done: true }, { id: 't2', text: '<b>Optics</b>', done: false }];
const saved = (p) => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
  subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }], plans: [p],
});
function planner(p = plan({ topics: topics() })) {
  const app = loadApp({ saved: saved(p) });
  app.$('planBtn').click();
  return app;
}
const edit = (app) => app.$('planList').querySelector('[data-act="edit"]').click();
const rows = (app) => [...app.$('planTopics').querySelectorAll('li')];
const names = (app) => app.saved().plans[0].topics?.map((t) => t.text);
const submit = (app) => app.$('planForm').dispatchEvent(new app.window.Event('submit', { cancelable: true }));
const typeNew = (app, text) => { app.$('planTopicNew').value = text; };
const pressEnter = (app) => app.$('planTopicNew')
  .dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }));
function retype(app, input, text) {
  input.value = text;
  input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
}

describe('topics on a plan', () => {
  it('the plan card counts them', () => {
    expect(planner().$('planList').querySelector('.pl-card').textContent).toContain('1/2 topics');
  });
  it('a plan without topics says nothing about them', () => {
    const app = planner(plan());
    expect(app.$('planList').textContent).not.toContain('topics');
    expect(app.$('planList').querySelector('.pl-topics')).toBeNull();
  });
  it('tick one off under the card, and the list stays open', () => {
    const app = planner();
    const list = app.$('planList').querySelector('.pl-topics');
    list.open = true;
    list.dispatchEvent(new app.window.Event('toggle'));
    list.querySelectorAll('input[type="checkbox"]')[1].click();
    expect(app.saved().plans[0].topics[1].done).toBe(true);
    expect(app.$('planList').querySelector('.pl-card').textContent).toContain('2/2 topics');
    expect(app.$('planList').querySelector('.pl-topics').open).toBe(true);
  });
  it('shows what you typed as text, never as HTML', () => {
    expect(planner().$('planList').querySelector('.pl-topics').textContent).toContain('<b>Optics</b>');
  });

  it('add in the form with Enter or the button, without saving the plan', () => {
    const app = planner(plan());
    edit(app);
    typeNew(app, '  Unit 1  ');
    pressEnter(app);
    typeNew(app, 'Unit 2');
    app.$('planTopicAdd').click();
    expect(app.$('planDialog').open).toBe(true);
    expect(rows(app).map((li) => li.querySelector('input[type="text"]').value)).toEqual(['Unit 1', 'Unit 2']);
    expect(app.$('planTopicNew').value).toBe('');
    submit(app);
    expect(names(app)).toEqual(['Unit 1', 'Unit 2']);
  });
  it('a topic still in the box is not lost when you save', () => {
    const app = planner(plan());
    edit(app);
    typeNew(app, 'Unit 1');
    submit(app);
    expect(names(app)).toEqual(['Unit 1']);
  });
  it('rename, remove and keep what was ticked', () => {
    const app = planner();
    edit(app);
    retype(app, rows(app)[1].querySelector('input[type="text"]'), 'Light');
    submit(app);
    expect(app.saved().plans[0].topics).toEqual([{ id: 't1', text: 'Waves', done: true }, { id: 't2', text: 'Light', done: false }]);
    edit(app);
    rows(app)[0].querySelector('button').click();
    submit(app);
    expect(names(app)).toEqual(['Light']);
  });
  it('an emptied name removes the topic, and no topics leaves no field', () => {
    const app = planner(plan({ topics: [topics()[0]] }));
    edit(app);
    retype(app, rows(app)[0].querySelector('input[type="text"]'), '  ');
    submit(app);
    expect(app.saved().plans[0]).not.toHaveProperty('topics');
  });
  it('Cancel changes nothing', () => {
    const app = planner();
    edit(app);
    rows(app)[0].querySelector('button').click();
    app.$('planCancel').click();
    expect(names(app)).toEqual(['Waves', '<b>Optics</b>']);
  });
  it('a new plan starts with none', () => {
    const app = planner();
    edit(app);
    app.$('planCancel').click();
    app.$('newPlanBtn').click();
    expect(rows(app)).toHaveLength(0);
  });
  it('a backup with a broken topic is refused', () => {
    const app = planner();
    const text = app.run('makeBackup()').replace('"id": "t1"', '"id": "t\\"<"');
    expect(app.run(`parseBackup(${JSON.stringify(text)})`).error).toBeTruthy();
  });
});
