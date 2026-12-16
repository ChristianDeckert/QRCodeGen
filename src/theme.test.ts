import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyTheme, parseThemePreference } from './theme.ts';

describe('theme', () => {
  it('reads only known preferences and treats anything else as automatic', () => {
    assert.equal(parseThemePreference('dark'), 'dark');
    assert.equal(parseThemePreference('bright'), 'bright');
    assert.equal(parseThemePreference('auto'), 'auto');
    assert.equal(parseThemePreference(null), 'auto');
    assert.equal(parseThemePreference('light'), 'auto');
  });

  it('pins a theme with data-theme and removes it for automatic', () => {
    const root = { dataset: {} as DOMStringMap } as HTMLElement;
    applyTheme('dark', root);
    assert.equal(root.dataset.theme, 'dark');
    applyTheme('bright', root);
    assert.equal(root.dataset.theme, 'bright');
    applyTheme('auto', root);
    assert.equal('theme' in root.dataset, false);
  });
});
