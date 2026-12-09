import { describe, expect, it } from 'vitest';
import { isNewerVersion, parseSemver } from './updateChecker';

describe('updateChecker semver comparison', () => {
  it('parses standard and v-prefixed semver strings', () => {
    expect(parseSemver('1.14.0')).toEqual([1, 14, 0]);
    expect(parseSemver('v1.15.2')).toEqual([1, 15, 2]);
    expect(parseSemver('v2.0.0-beta.1')).toEqual([2, 0, 0]);
    expect(parseSemver('invalid')).toBeNull();
  });

  it('detects newer versions accurately', () => {
    expect(isNewerVersion('1.14.0', 'v1.14.1')).toBe(true);
    expect(isNewerVersion('1.14.0', 'v1.15.0')).toBe(true);
    expect(isNewerVersion('1.14.0', 'v2.0.0')).toBe(true);
    expect(isNewerVersion('1.14.0', 'v1.14.0')).toBe(false);
    expect(isNewerVersion('1.14.0', 'v1.13.9')).toBe(false);
  });
});
