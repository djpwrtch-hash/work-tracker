import { describe, expect, it } from 'vitest';
import { setFormValueAt } from './appraisalForm';

describe('setFormValueAt', () => {
  it('keeps arrays when setting an indexed item field', () => {
    const prev = { proposal_report: { items: [{ done: false }, { done: false }] } };
    const next = setFormValueAt(prev, ['proposal_report', 'items', 0, 'done'], true);
    expect(Array.isArray(next.proposal_report.items)).toBe(true);
    expect(next.proposal_report.items[0].done).toBe(true);
    expect(next.proposal_report.items[1].done).toBe(false);
  });

  it('handles deeply nested array paths', () => {
    const prev = { works: { workRatings: [{ ratings: { A: null } }] } };
    const next = setFormValueAt(prev, ['works', 'workRatings', 0, 'ratings', 'A'], 9);
    expect(Array.isArray(next.works.workRatings)).toBe(true);
    expect(next.works.workRatings[0].ratings.A).toBe(9);
  });

  it('creates arrays for numeric path segments when missing', () => {
    const next = setFormValueAt({}, ['lists', 'entries', 2, 'from'], 'x');
    expect(Array.isArray(next.lists.entries)).toBe(true);
    expect(next.lists.entries[2].from).toBe('x');
  });

  it('does not mutate the input', () => {
    const prev = { a: [{ b: 1 }] };
    const next = setFormValueAt(prev, ['a', 0, 'b'], 2);
    expect(prev.a[0].b).toBe(1);
    expect(next.a[0].b).toBe(2);
  });
});
