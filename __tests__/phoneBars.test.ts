/**
 * On Android the app was drawn under the clock and under the
 * phone's own buttons. The phone test measures it; this fails in seconds.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import config from '../capacitor.config';

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');

describe("the phone's own bars", () => {
  it('the app is kept between them', () => {
    expect(config.android?.adjustMarginsForEdgeToEdge).toBe('auto');
  });

  it('older Android: the top bar is not laid over the app either', () => {
    expect(read('utils/capacitorInit.ts')).toContain('setOverlaysWebView({ overlay: false })');
  });

  it('are light on dark, set in one place, with the same colour behind them', () => {
    expect(config.plugins?.StatusBar).toMatchObject({ style: 'DARK', backgroundColor: '#1e293b' });
    expect(read('android/app/src/main/res/values/colors.xml')).toContain('name="behind_phone_bars">#1e293b<');
    for (const file of ['App.tsx', 'utils/capacitorInit.ts']) expect(read(file)).not.toMatch(/setStyle|setBackgroundColor/);
  });
});
