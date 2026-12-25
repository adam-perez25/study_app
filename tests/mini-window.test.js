// The mini timer window: closing one and opening the next must not lose track of the new one.
import { describe, it, expect } from 'vitest';
import { loadMain } from './helpers/loadMain.js';

describe('mini timer window', () => {
  it('keeps the new window when the old one finishes closing late', async () => {
    const main = loadMain();
    await main.ready();
    const toggle = () => main.ipcMain.emit('mini:toggle');
    toggle(); // open
    toggle(); // close
    toggle(); // open again, before the first one has reported 'closed'
    main.flush();
    expect(main.windows).toHaveLength(3); // the app, the old mini timer and the new one
    let closed = false;
    main.windows[2].on('closed', () => { closed = true; });
    toggle(); // must close the new one, not open another
    main.flush();
    expect(closed).toBe(true);
    expect(main.windows).toHaveLength(3);
  });
});
