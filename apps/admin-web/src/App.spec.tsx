import { getDirection, translate } from '@basyta/localization';
import { beforeEach, describe, expect, it } from 'vitest';
import { isNavItemLocked } from './layouts/AdminLayout';
import { extractAdminTokenPermissions, useAdminStore } from './store/useAdminStore';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`;
}

describe('Admin Web Store, JWT Permission Extraction & RTL/LTR Foundation', () => {
  beforeEach(() => {
    useAdminStore.setState({
      locale: 'ar',
      sidebarOpen: true,
      accessToken: null,
      tokenPermissions: null,
    });
  });

  it('defaults to Arabic RTL and toggles to English LTR', () => {
    const store = useAdminStore.getState();
    expect(store.locale).toBe('ar');
    expect(getDirection(store.locale)).toBe('rtl');
    expect(translate(store.locale, 'adminWeb.title')).toBe('لوحة إدارة بسيطة');
    expect(translate(store.locale, 'adminWeb.navGroups.operations')).toBe('التشغيل');

    store.toggleLocale();
    const updated = useAdminStore.getState();
    expect(updated.locale).toBe('en');
    expect(getDirection(updated.locale)).toBe('ltr');
    expect(translate(updated.locale, 'adminWeb.title')).toBe('BASYTA Admin Dashboard');
    expect(translate(updated.locale, 'adminWeb.navGroups.operations')).toBe('Operations');
  });

  it('1 & 9. extracts valid ADMIN permissions and unlocks only matching privileged nav items', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const token = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read', 'captains:read'],
    });

    useAdminStore.getState().setAccessToken(token);
    const state = useAdminStore.getState();
    expect(state.accessToken).toBe(token);
    expect(state.tokenPermissions).toEqual(['customers:read', 'captains:read']);

    expect(isNavItemLocked({ privileged: true, requiredPermission: 'captains:read' }, state.accessToken, state.tokenPermissions)).toBe(false);
    expect(isNavItemLocked({ privileged: true, requiredPermission: 'orders:read' }, state.accessToken, state.tokenPermissions)).toBe(true);
    expect(isNavItemLocked({ privileged: false }, state.accessToken, state.tokenPermissions)).toBe(false);
  });

  it('2. rejects malformed or invalid JWT strings and keeps sections locked', () => {
    useAdminStore.getState().setAccessToken('not-a-valid-jwt');
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();

    useAdminStore.getState().setAccessToken('hdr.!!!invalid_base64!!!.sig');
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
    expect(isNavItemLocked({ privileged: true, requiredPermission: 'captains:read' }, 'hdr.bad.sig', null)).toBe(true);
  });

  it('3. rejects payload missing permissions array', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const token = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp });
    expect(extractAdminTokenPermissions(token)).toBeNull();
    useAdminStore.getState().setAccessToken(token);
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
  });

  it('4. rejects non-ADMIN roles', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const token = makeUnsignedJwt({
      sub: 'cust-1',
      role: 'CUSTOMER',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    expect(extractAdminTokenPermissions(token)).toBeNull();
    useAdminStore.getState().setAccessToken(token);
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
  });

  it('5. rejects permissions containing empty strings or non-string items', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    expect(
      extractAdminTokenPermissions(
        makeUnsignedJwt({ sub: 'a', role: 'ADMIN', exp: futureExp, permissions: ['customers:read', '   '] }),
      ),
    ).toBeNull();
    expect(
      extractAdminTokenPermissions(
        makeUnsignedJwt({ sub: 'a', role: 'ADMIN', exp: futureExp, permissions: ['customers:read', 123] }),
      ),
    ).toBeNull();
  });

  it('6. rejects expired tokens', () => {
    const pastExp = Math.floor(Date.now() / 1000) - 10;
    const expiredToken = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: pastExp,
      permissions: ['customers:read'],
    });
    expect(extractAdminTokenPermissions(expiredToken)).toBeNull();
    useAdminStore.getState().setAccessToken(expiredToken);
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
  });

  it('7 & 8. clears permissions on logout and updates permissions on token refresh', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const token1 = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    const token2 = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp + 900,
      permissions: ['captains:read', 'orders:read'],
    });

    useAdminStore.getState().setAccessToken(token1);
    expect(useAdminStore.getState().tokenPermissions).toEqual(['customers:read']);

    // Refresh updates permissions to the new token's permissions
    useAdminStore.getState().setAccessToken(token2);
    expect(useAdminStore.getState().accessToken).toBe(token2);
    expect(useAdminStore.getState().tokenPermissions).toEqual(['captains:read', 'orders:read']);

    // Logout clears both accessToken and tokenPermissions
    useAdminStore.getState().setAccessToken(null);
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
  });
});
