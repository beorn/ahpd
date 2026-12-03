/*
 * A text a plugin wrote is cleared of a URL's query, once.
 *
 * `redactSecretsInText` removes the query of an absolute URL and marks the
 * spot with `<redacted>`. A second pass over the answer must not add a second
 * marker, and a URL with no query stays as it was.
 */

import { expect, it } from 'vitest';
import { redactSecretsInText } from '../src/redaction.js';

it('replaces the query of a URL with one marker', () => {
  expect(redactSecretsInText('https://h.example.com/x?a=1')).toBe('https://h.example.com/x?<redacted>');
});

it('leaves a URL cleared once alone on a second pass', () => {
  const once = redactSecretsInText('https://h.example.com/x?a=1');
  expect(redactSecretsInText(once)).toBe(once);
});

it('leaves a URL with no query as it was', () => {
  expect(redactSecretsInText('https://h.example.com/x')).toBe('https://h.example.com/x');
});
