// Pasting a list (say, a syllabus) into the new topic box adds one topic per line.
import { describe, it, expect } from 'vitest';
import { loadApp } from './helpers/loadApp.js';

function form() {
  const app = loadApp({ saved: {
    settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 }, tasks: [], session: null,
    subjects: [{ id: 's1', name: 'Maths', color: 0, hidden: false }],
  } });
  app.$('planBtn').click();
  app.$('newPlanBtn').click();
  return app;
}
function paste(app, text) {
  const e = new app.window.Event('paste', { cancelable: true });
  e.clipboardData = { getData: () => text };
  app.$('planTopicNew').dispatchEvent(e);
  return e;
}
const names = (app) => [...app.$('planTopics').querySelectorAll('input[type="text"]')].map((i) => i.value);

describe('pasting topics', () => {
  it('adds one per line, without list marks or blank lines', () => {
    const app = form();
    const e = paste(app, '- Atoms\r\n\r\n• Bonds\n  2. Acids\n3) Unit 3 - Waves\n');
    expect(e.defaultPrevented).toBe(true);
    expect(names(app)).toEqual(['Atoms', 'Bonds', 'Acids', 'Unit 3 - Waves']);
  });
  it('keeps a number that is part of the name', () => {
    const app = form();
    paste(app, '1984 by Orwell\n2.5 Vectors');
    expect(names(app)).toEqual(['1984 by Orwell', '2.5 Vectors']);
  });
  it('cuts very long lines to what a topic can hold', () => {
    const app = form();
    paste(app, `${'a'.repeat(200)}\nb`);
    expect(names(app)[0]).toHaveLength(80);
  });
  it('leaves an ordinary one-line paste to the box', () => {
    const app = form();
    expect(paste(app, 'Atoms').defaultPrevented).toBe(false);
    expect(names(app)).toEqual([]);
  });
});
