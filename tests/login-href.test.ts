import { describe, expect, it } from 'vitest';
import { buildLoginHref, withCampaignTags } from '../apps/web/app/login-href';

describe('sign-in links', () => {
  it('gives the home page the default destination, also under its prerendered path /index', () => {
    expect(buildLoginHref({ currentLocation: '/' })).toBe('/auth/login');
    expect(buildLoginHref({ currentLocation: '/index' })).toBe('/auth/login');
    expect(buildLoginHref({ currentLocation: '/models' })).toBe('/auth/login?returnTo=%2Fmodels');
  });

  it('carries only the campaign tags of the page someone arrived on', () => {
    expect(
      withCampaignTags(
        '/auth/login',
        '?utm_source=chatgpt.com&utm_medium=referral&utm_campaign=a%26b&ref=docs' +
          '&gclid=x&returnTo=https%3A%2F%2Fattacker.example&emailOtp=verify',
      ),
    ).toBe('/auth/login?utm_source=chatgpt.com&utm_medium=referral&utm_campaign=a%26b&ref=docs');
    expect(withCampaignTags('/auth/login', '')).toBe('/auth/login');
    expect(withCampaignTags('/auth/login', '?gclid=x&utm_source=')).toBe('/auth/login');
  });
});
