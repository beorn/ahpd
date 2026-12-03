import { describe, expect, it } from 'vitest';
import { folderKeyOf } from '../src/resources/fileuri.js';

/*
 * The key VS Code derives for a working directory, which this host publishes
 * under `vscode.workingDirectoryKeyPolicy: 'matchCase'`.
 *
 * The expected strings are VS Code's own: `URI.parse(uri).toString()`, where
 * `encodeURIComponentFast` writes every character that is not unreserved,
 * keeps `/` in a path, and `_asFormatted` prints a drive letter in lower case
 * with its colon encoded. They are not `folderKeyOf` answering itself.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/base/common/uri.ts#L544-L568
 */
describe('folderKeyOf', () => {
  it('prints a plain path as VS Code does', () => {
    expect(folderKeyOf('file:///github/ahpd')).toBe('file:///github/ahpd');
  });

  it('encodes each path character that is not unreserved', () => {
    expect(folderKeyOf('file:///github/my%20dir')).toBe('file:///github/my%20dir');
    expect(folderKeyOf('file:///github/a%23b')).toBe('file:///github/a%23b');
    expect(folderKeyOf('file:///github/a(1)')).toBe('file:///github/a%281%29');
    expect(folderKeyOf('file:///github/a@b')).toBe('file:///github/a%40b');
    expect(folderKeyOf('file:///github/a:b')).toBe('file:///github/a%3Ab');
  });

  it('keeps the path\'s case and the unreserved characters as they are', () => {
    expect(folderKeyOf('file:///GitHub/AhpD/a-b_c.d~e')).toBe('file:///GitHub/AhpD/a-b_c.d~e');
  });

  it('prints a Windows drive in lower case with its colon encoded', () => {
    expect(folderKeyOf('file:///C:/x')).toBe('file:///c%3A/x');
    expect(folderKeyOf('file:///C:/Users/Me/a(1)')).toBe('file:///c%3A/Users/Me/a%281%29');
  });
});
