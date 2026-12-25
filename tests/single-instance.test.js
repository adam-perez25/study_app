// Only one copy of the app runs: a second one can't read the saved data and would lose work.
import { describe, it, expect } from 'vitest';
import { loadMain } from './helpers/loadMain.js';

describe('single instance', () => {
  it('a second copy quits without opening a window', async () => {
    const main = loadMain({ lock: false });
    await main.ready();
    expect(main.calls.quit).toBe(1);
    expect(main.windows).toHaveLength(0);
  });

  it('starting the app again brings up the window already open', async () => {
    const main = loadMain();
    await main.ready();
    const [win] = main.windows;
    win.minimized = true;
    main.app.emit('second-instance');
    expect(win.minimized).toBe(false);
    expect(win.shown).toBe(1);
    expect(win.focused).toBe(1);
    expect(main.windows).toHaveLength(1);
  });
});
