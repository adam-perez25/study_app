// The windows only ever show the app's own two pages, and those pages only load the app's own files.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { loadMain } from './helpers/loadMain.js';

describe('window hardening', () => {
  it('refuses to navigate away or open another window', () => {
    const main = loadMain();
    let openHandler = null;
    const contents = Object.assign(new EventEmitter(), { getURL: () => 'file:///app/src/index.html', setWindowOpenHandler: (h) => { openHandler = h; } });
    main.app.emit('web-contents-created', {}, contents);
    let prevented = false;
    contents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://example.com/');
    expect(prevented).toBe(true);
    expect(openHandler({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
  });

  it.each(['index.html', 'mini.html'])('%s has a content security policy that only allows its own scripts', (page) => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', page), 'utf8');
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self';");
  });
});
