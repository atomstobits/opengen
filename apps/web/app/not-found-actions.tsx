'use client';

import { webEditionClient } from '@opengen/web-edition/client';
import { buildLoginHref, useHeaderSession } from './header-session';
import { signupLabel, noCardNote } from './signup-offer';
import styles from './not-found.module.css';

export function RecoveryActions() {
  const { session, checkingAuthority } = useHeaderSession();
  if (
    checkingAuthority ||
    session?.authenticated ||
    webEditionClient.edition !== 'ee' ||
    session?.oidcEnabled === false
  )
    return null;
  return (
    <a
      className={'button button-dark ' + styles.signup}
      href={buildLoginHref({ returnTo: '/playground' })}
      rel="nofollow"
    >
      {signupLabel}
      <small>{noCardNote}</small>
    </a>
  );
}
