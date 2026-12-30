import { describe, expect, it } from 'vitest';
import { normalizeEgyptianMobilePhone } from './phone';

describe('normalizeEgyptianMobilePhone', () => {
  it.each([
    ['01012345678', '+201012345678'],
    ['+20 10 1234 5678', '+201012345678'],
    ['00201012345678', '+201012345678'],
    ['201012345678', '+201012345678'],
    ['٠١٠١٢٣٤٥٦٧٨', '+201012345678'],
    ['۰۱۰۱۲۳۴۵۶۷۸', '+201012345678'],
  ])('normalizes %s to E.164', (input, expected) => {
    expect(normalizeEgyptianMobilePhone(input)).toBe(expected);
  });

  it.each(['02012345678', '123456789', '+20101234567x', '+201312345678'])(
    'rejects invalid Egyptian mobile number %s',
    (input) => {
      expect(normalizeEgyptianMobilePhone(input)).toBeNull();
    },
  );
});
