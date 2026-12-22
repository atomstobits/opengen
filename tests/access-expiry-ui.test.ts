import { describe, expect, it } from 'vitest';
import { connectionExpiry } from '../apps/web/app/dashboard/connection-expiry';
import { keyExpiryFromForm } from '../apps/web/app/governance/form-values';

const now = Date.parse('2026-12-21T12:00:00Z');
const day = 86_400_000;
const at = (days: number) => new Date(now + days * day).toISOString();
const format = (value: string) => value.slice(0, 10);

describe('connection expiry wording', () => {
  it('says an active connection only ends if it goes unused', () => {
    expect(connectionExpiry({ created_at: at(-20), expires_at: at(10) }, now, format)).toBe(
      'Expires 2026-12-31 if not used',
    );
  });
  it('gives a firm date once use can no longer move it', () => {
    for (const approved of [-150, -170])
      expect(
        connectionExpiry({ created_at: at(approved), expires_at: at(approved + 180) }, now, format),
      ).toBe(`Reconnect by ${at(approved + 180).slice(0, 10)}`);
    expect(connectionExpiry({ created_at: at(-1), expires_at: at(400) }, now, format)).toBe(
      `Reconnect by ${at(400).slice(0, 10)}`,
    );
  });
  it('names the API key when the key ends before the connection would', () => {
    const grant = { created_at: at(-20), expires_at: at(10), ends_with_key: true };
    expect(connectionExpiry(grant, now, format)).toBe('Ends 2026-12-31 with its API key');
    expect(connectionExpiry({ ...grant, expires_at: at(-1) }, now, format)).toBe(
      'Expired 2026-12-20',
    );
  });
  it('says when a connection has already ended', () => {
    expect(connectionExpiry({ created_at: at(-31), expires_at: at(-1) }, now, format)).toBe(
      'Expired 2026-12-20',
    );
  });
});

describe('key expiry form', () => {
  it('leaves the expiry out of the change unless a new one was chosen', () => {
    expect(keyExpiryFromForm('keep', '', now)).toBeUndefined();
    expect(keyExpiryFromForm('keep', '2020-01-01T00:00', now)).toBeUndefined();
  });
  it('counts whole days from now, or takes an exact local time', () => {
    expect(keyExpiryFromForm('30', '', now)).toBe(at(30));
    expect(keyExpiryFromForm('90', '', now)).toBe(at(90));
    expect(keyExpiryFromForm('custom', '2027-03-04T05:06', now)).toBe(
      new Date(2027, 2, 4, 5, 6).toISOString(),
    );
  });
  it('refuses an empty, unreadable or past date', () => {
    for (const value of ['', 'soon', '2020-01-01T00:00'])
      expect(() => keyExpiryFromForm('custom', value, now)).toThrow('Choose an expiry date');
  });
});
