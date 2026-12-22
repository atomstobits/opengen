import { describe, expect, it } from 'vitest';
import { buildLoginHref } from '../apps/web/app/login-href';

describe('sign-in links', () => {
  it('gives the home page the default destination, also under its prerendered path /index', () => {
    expect(buildLoginHref({ currentLocation: '/' })).toBe('/auth/login');
    expect(buildLoginHref({ currentLocation: '/index' })).toBe('/auth/login');
    expect(buildLoginHref({ currentLocation: '/models' })).toBe('/auth/login?returnTo=%2Fmodels');
  });
});
