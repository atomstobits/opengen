import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyScopes } from '@media-router/contracts';
import { AccountGovernanceStore } from '../packages/engine/src/account-governance.js';
import { governanceFixture } from './governance-fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('private account governance adapter', () => {
  it('uses current admin authority; keeps caps and stable identity through rotation; never lists secrets', async () => {
    const f = await governanceFixture();
    const store = new AccountGovernanceStore(f.pool);
    try {
      const adminKey = await f.accounts.createKey(f.workspaceId, {
        name: 'Admin',
        scopes: [...keyScopes],
      });
      const admin = (await f.accounts.authenticate(adminKey.token))!;
      await store.updateKey(admin, f.key.id, { name: 'Production', monthlyCapMicros: 100 });
      const before = (await store.listKeys(admin)).find((k) => k.id === f.key.id)!;
      expect(before).toMatchObject({
        name: 'Production',
        monthlyCapMicros: 100,
        secretVersion: 1,
        grossDebitMicros: 0,
        heldMicros: 0,
        legacyCoverage: 'since_cutover',
      });
      const rotated = await store.rotateKey(admin, f.key.id, 1);
      expect(rotated.id).toBe(f.key.id);
      expect(rotated.secretVersion).toBe(2);
      expect(await f.accounts.authenticate(f.key.token)).toBeNull();
      expect(await f.accounts.authenticate(rotated.token)).toMatchObject({
        keyId: f.key.id,
        monthlyCapMicros: 100,
        keySecretVersion: 2,
      });
      const keys = await store.listKeys(admin);
      expect(JSON.stringify(keys)).not.toMatch(/token|hash/);
      expect(keys.find((k) => k.id === f.key.id)).toMatchObject({
        secretVersion: 2,
        monthlyCapMicros: 100,
        name: 'Production',
      });
      await expect(store.rotateKey(admin, f.key.id, 1)).rejects.toMatchObject({
        code: 'key_rotation_conflict',
      });
      await store.updateKey(admin, adminKey.id, { monthlyCapMicros: 0 });
      // The earlier unrestricted principal is stale: cap cannot be bypassed by
      // administering keys after an administrator restricts that credential.
      await expect(
        store.updateKey(admin, adminKey.id, { monthlyCapMicros: null }),
      ).rejects.toMatchObject({ code: 'policy_denied' });
      await expect(
        store.createKey(admin, { name: 'Bypass', scopes: ['read', 'generate'] }),
      ).rejects.toMatchObject({ code: 'policy_denied' });
    } finally {
      await f.close();
    }
  });

  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day).toISOString();
  async function administered() {
    const f = await governanceFixture();
    const store = new AccountGovernanceStore(f.pool);
    const adminKey = await f.accounts.createKey(f.workspaceId, {
      name: 'Admin',
      scopes: [...keyScopes],
    });
    const admin = (await f.accounts.authenticate(adminKey.token))!;
    const listed = async () => (await store.listKeys(admin)).find((key) => key.id === f.key.id)!;
    return { f, store, admin, listed };
  }

  it('extends a key in place, keeping its secret, name and cap', async () => {
    const { f, store, admin, listed } = await administered();
    try {
      await store.updateKey(admin, f.key.id, { monthlyCapMicros: 100, expiresAt: at(0.01) });
      const later = at(90);
      expect(await store.updateKey(admin, f.key.id, { expiresAt: later })).toEqual({
        id: f.key.id,
        name: 'Fixture key',
        monthlyCapMicros: 100,
        expiresAt: later,
      });
      expect(await listed()).toMatchObject({
        name: 'Fixture key',
        monthlyCapMicros: 100,
        secretVersion: 1,
        expiresAt: later,
      });
      expect(await f.accounts.authenticate(f.key.token)).toMatchObject({ keyId: f.key.id });

      await store.updateKey(admin, f.key.id, { name: 'Renamed' });
      expect((await listed()).expiresAt).toBe(later);
      const sooner = at(1);
      await store.updateKey(admin, f.key.id, { expiresAt: sooner });
      expect((await listed()).expiresAt).toBe(sooner);
      expect(await store.updateKey(admin, f.key.id, { expiresAt: null })).toMatchObject({
        expiresAt: null,
      });
      expect((await listed()).expiresAt).toBeNull();
    } finally {
      await f.close();
    }
  });

  it('refuses an expiry that is past or unreadable and changes nothing else in that request', async () => {
    const { f, store, admin, listed } = await administered();
    try {
      const expiresAt = at(5);
      await store.updateKey(admin, f.key.id, { expiresAt });
      for (const value of [at(-1), new Date().toISOString(), 'next year', '', 7])
        await expect(
          store.updateKey(admin, f.key.id, { name: 'Changed', expiresAt: value as string }),
        ).rejects.toMatchObject({ code: 'invalid_key_update', statusCode: 400 });
      expect(await listed()).toMatchObject({ name: 'Fixture key', expiresAt });
    } finally {
      await f.close();
    }
  });

  it('never revives a key that has expired or been revoked', async () => {
    const { f, store, admin, listed } = await administered();
    try {
      await f.pool.query(
        "UPDATE mr_api_keys SET expires_at=now()-interval '1 second' WHERE id=$1",
        [f.key.id],
      );
      const ended = (await listed()).expiresAt;
      for (const expiresAt of [at(30), null])
        await expect(
          store.updateKey(admin, f.key.id, { name: 'Revived', expiresAt }),
        ).rejects.toMatchObject({ code: 'key_inactive', statusCode: 409 });
      expect(await listed()).toMatchObject({ name: 'Fixture key', expiresAt: ended });
      expect(await f.accounts.authenticate(f.key.token)).toBeNull();
      // Labels and caps on ended keys stay editable, as before.
      await store.updateKey(admin, f.key.id, { name: 'Old key' });

      await f.pool.query('UPDATE mr_api_keys SET expires_at=NULL WHERE id=$1', [f.key.id]);
      await store.revokeKey(admin, f.key.id);
      await expect(store.updateKey(admin, f.key.id, { expiresAt: at(30) })).rejects.toMatchObject({
        code: 'key_inactive',
      });
      expect(await f.accounts.authenticate(f.key.token)).toBeNull();
    } finally {
      await f.close();
    }
  });

  it('lets only an unrestricted administrator of the same workspace extend a key', async () => {
    const { f, store, admin, listed } = await administered();
    try {
      const expiresAt = at(5);
      await store.updateKey(admin, f.key.id, { expiresAt });
      const change = { expiresAt: at(300) };
      const generateOnly = (await f.accounts.authenticate(f.key.token))!;
      await expect(store.updateKey(generateOnly, f.key.id, change)).rejects.toMatchObject({
        statusCode: 403,
      });
      const capped = await store.createKey(admin, {
        name: 'Capped admin',
        scopes: [...keyScopes],
        monthlyCapMicros: 5,
      });
      await expect(
        store.updateKey((await f.accounts.authenticate(capped.token))!, f.key.id, change),
      ).rejects.toMatchObject({ code: 'policy_denied' });

      const elsewhere = `ws_${randomUUID()}`;
      await f.pool.query('INSERT INTO mr_workspaces(id,available_micros) VALUES($1,0)', [
        elsewhere,
      ]);
      const outsider = await f.accounts.createKey(elsewhere, {
        name: 'Outsider',
        scopes: [...keyScopes],
      });
      await expect(
        store.updateKey((await f.accounts.authenticate(outsider.token))!, f.key.id, change),
      ).rejects.toMatchObject({ code: 'key_unavailable', statusCode: 404 });
      expect((await listed()).expiresAt).toBe(expiresAt);
    } finally {
      await f.close();
    }
  });
});
