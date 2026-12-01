import { describe, expect, it } from 'vitest';
import { EXPORT_FORMAT, readSettingsFile } from '../src/options/DataSection';

const file = (data: unknown) => JSON.stringify({ format: EXPORT_FORMAT, version: 1, exportedAt: 'x', data });

describe('readSettingsFile', () => {
  it('keeps every well-formed section', () => {
    const data = {
      prefs: { diffMode: 'split' }, rulesGlobal: ['dist/'], rulesRepo: { r: ['a/**'] }, hiddenRepos: ['/x/.git'],
      preflight: { disabled: ['todo'], custom: [{ id: 'c', label: 'L', pattern: 'x', severity: 'error' }] },
      notes: { k: [] },
    };
    expect(readSettingsFile(file(data))).toEqual(data);
  });

  it('drops malformed sections and malformed custom checks', () => {
    expect(readSettingsFile(file({
      rulesGlobal: 'dist/', hiddenRepos: [1], rulesRepo: { r: 'a' },
      preflight: { disabled: [], custom: [{ id: 'c', label: 'L', pattern: 'x', severity: 'fatal' }, { id: 'd', label: 'M', pattern: 'y', severity: 'info' }] },
    }))).toEqual({ preflight: { disabled: [], custom: [{ id: 'd', label: 'M', pattern: 'y', severity: 'info' }] } });
  });

  it('rejects non-JSON, foreign files and files with nothing usable', () => {
    expect(() => readSettingsFile('{')).toThrow('not JSON');
    expect(() => readSettingsFile(JSON.stringify({ format: 'other', data: {} }))).toThrow('not a BranchLens settings file');
    expect(() => readSettingsFile(file({ junk: true }))).toThrow('no settings');
  });
});
