import { describe, expect, it, vi } from 'vitest';
import { parseJsonArray } from './json.js';

describe('parseJsonArray', () => {
  it('passes through already-parsed arrays and stringifies their members', () => {
    expect(parseJsonArray(['a', 1, 'b'])).toEqual(['a', '1', 'b']);
  });

  it('parses JSON-encoded string arrays', () => {
    expect(parseJsonArray('["2025-01-01","2025-01-02"]')).toEqual(['2025-01-01', '2025-01-02']);
  });

  it('returns an empty array for null, objects and non-array JSON', () => {
    expect(parseJsonArray(null)).toEqual([]);
    expect(parseJsonArray(undefined)).toEqual([]);
    expect(parseJsonArray({ a: 1 })).toEqual([]);
    expect(parseJsonArray('{"a":1}')).toEqual([]);
    expect(parseJsonArray('42')).toEqual([]);
  });

  it('treats malformed JSON as empty but warns instead of hiding it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseJsonArray('[not-json')).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
