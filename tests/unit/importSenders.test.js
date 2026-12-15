import { describe, expect, it } from 'vitest';
import { parseImportSender } from '../../src/lib/importSenders.js';

describe('parseImportSender', () => {
  it('lower-cases and trims the address and audience', () => {
    expect(parseImportSender(' You.Bank@Gmail.com ', ' 123.apps ')).toEqual({
      email: 'you.bank@gmail.com',
      audience: '123.apps',
    });
  });

  it('rejects a missing or malformed address', () => {
    for (const bad of ['', 'you', 'you@gmail', 'a b@gmail.com', 'a/b@x.com']) {
      expect(parseImportSender(bad, '123.apps')).toHaveProperty('error');
    }
  });

  it('rejects a missing audience', () => {
    expect(parseImportSender('you@gmail.com', ' ')).toHaveProperty('error');
    expect(parseImportSender('you@gmail.com', 'a b')).toHaveProperty('error');
  });
});
