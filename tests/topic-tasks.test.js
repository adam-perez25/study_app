// A plan's unticked topics can become session tasks; ticking the task ticks the topic off.
import { describe, it, expect } from 'vitest';
import { loadApp, dayKeyOffset as day } from './helpers/loadApp.js';

const plan = (extra = {}) => ({
  id: 'p1', name: 'Exam', type: 'Exam', subjectId: 's1', created: day(-10), deadline: day(5), needMin: 600,
  topics: [{ id: 't1', text: 'Waves', done: false }, { id: 't2', text: 'Optics', done: true }, { id: 't3', text: '<i>Heat</i>', done: false }],
  ...extra,
});
const saved = (p = plan()) => ({
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4, subjectId: 's1' }, tasks: [], session: null,
  subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }], plans: [p],
});
const open = (data = saved()) => loadApp({ saved: data });
const offered = (app) => [...app.$('topicOffer').querySelectorAll('button[data-topic]')].map((b) => b.textContent);
const tasks = (app) => app.saved().tasks.map((t) => t.text);
const offer = (app, id) => app.$('topicOffer').querySelector(`[data-topic="${id}"]`).click();
const tick = (app, list, i = 0) => app.$(list).querySelectorAll('input[type="checkbox"]')[i].click();
const topic = (app, id) => app.saved().plans[0].topics.find((t) => t.id === id);

describe('topics offered as tasks', () => {
  it('offers the unticked topics of the plan the session counts toward', () => {
    const app = open();
    expect(app.$('topicOffer').hidden).toBe(false);
    expect(offered(app)).toEqual(['+ Waves', '+ <i>Heat</i>']);
  });
  it('offers nothing with No plan, without topics, or with all ticked', () => {
    const none = open();
    none.$('planOptions').querySelector('input[value="none"]').click();
    expect(none.$('topicOffer').hidden).toBe(true);
    expect(open(saved(plan({ topics: undefined }))).$('topicOffer').hidden).toBe(true);
    expect(open(saved(plan({ topics: [{ id: 't', text: 'x', done: true }] }))).$('topicOffer').hidden).toBe(true);
  });
  it('adds one as a task and stops offering it, until the task is removed', () => {
    const app = open();
    offer(app, 't1');
    expect(tasks(app)).toEqual(['Waves']);
    expect(offered(app)).toEqual(['+ <i>Heat</i>']);
    app.$('taskListSetup').querySelector('.del').click();
    expect(offered(app)).toEqual(['+ Waves', '+ <i>Heat</i>']);
  });
  it('adds them all at once', () => {
    const app = open();
    app.$('topicOffer').querySelector('[data-all]').click();
    expect(tasks(app)).toEqual(['Waves', '<i>Heat</i>']);
    expect(app.$('topicOffer').hidden).toBe(true);
  });
  it('ticking the task in a session ticks the topic, and unticking unticks it', () => {
    const app = open();
    offer(app, 't1');
    app.$('startBtn').click();
    tick(app, 'taskListLive');
    expect(topic(app, 't1').done).toBe(true);
    tick(app, 'taskListLive');
    expect(topic(app, 't1').done).toBe(false);
  });
  it('ticking the topic in the Planner ticks its task too', () => {
    const app = open();
    offer(app, 't1');
    app.$('planBtn').click();
    app.$('planList').querySelector('.pl-topics input').click();
    expect(app.saved().tasks[0].done).toBe(true);
  });
  it('editing the plan carries a new name and tick to the task', () => {
    const app = open();
    offer(app, 't1');
    app.$('planBtn').click();
    app.$('planList').querySelector('[data-act="edit"]').click();
    const row = app.$('planTopics').querySelector('li');
    const name = row.querySelector('input[type="text"]');
    name.value = 'Sound waves';
    name.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    row.querySelector('input[type="checkbox"]').click();
    app.$('planForm').dispatchEvent(new app.window.Event('submit', { cancelable: true }));
    expect(app.saved().tasks[0]).toMatchObject({ text: 'Sound waves', done: true });
  });
  it('a task whose plan was deleted still works as a task', async () => {
    const app = open();
    offer(app, 't1');
    app.run('removePlan("p1")');
    tick(app, 'taskListSetup');
    expect(app.saved().tasks[0].done).toBe(true);
  });
  it('the data stays a valid backup', () => {
    const app = open();
    offer(app, 't1');
    expect(app.run('parseBackup(makeBackup())').error).toBeUndefined();
  });
});
