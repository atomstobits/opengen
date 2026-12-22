'use client';

import { webEditionClient } from '@opengen/web-edition/client';
import { CopyForAgentButton } from '../agent-copy-button';
import { freeImages } from '../agent-setup-prompt';
import styles from './onboarding.module.css';

export function FirstSteps({
  workspaceId,
  hasGenerations = false,
  hasCredit = false,
}: {
  workspaceId?: string;
  hasGenerations?: boolean;
  hasCredit?: boolean;
}) {
  const showBilling = webEditionClient.features.billing;
  const showTeams = webEditionClient.features.teams;
  return (
    <section className={styles.journey} aria-labelledby="first-steps-title">
      <ol className={styles.steps} aria-label="Getting started">
        <li>1 · Account connected</li>
        <li aria-current="step">2 · Choose your way to create</li>
        <li>3 · Review and generate</li>
      </ol>
      <h2 id="first-steps-title">
        {hasGenerations ? 'Your next idea starts here.' : 'Make yourself at home.'}
      </h2>
      <p>
        Your selected workspace holds your creations, credit and access. Agent approvals and API
        keys apply to this workspace.
      </p>
      {workspaceId && (
        <strong className={styles.workspaceId}>Selected workspace: {workspaceId}</strong>
      )}
      <div className={styles.choices}>
        <a className={styles.choice} href="/docs/clients">
          <span>01 / AGENT</span>
          <h3>Connect your agent ↗</h3>
          <p>Choose your app, review permissions and approve the paying workspace.</p>
        </a>
        <a className={styles.choice} href="/docs/clients/cli">
          <span>02 / CLI + API</span>
          <h3>Build your workflow ↗</h3>
          <p>Use browser login for the CLI, or create a scoped key for your application.</p>
        </a>
        <a className={styles.choice} href="/playground">
          <span>03 / BROWSER</span>
          <h3>Create in browser ↗</h3>
          <p>Choose a model, describe your idea and review published rates before creating.</p>
        </a>
      </div>
      <div className={styles.agentCopyRow}>
        <span>Want your AI agent to set up OpenGen and pick a model for you?</span>
        <CopyForAgentButton variant="inline" />
      </div>
      {!hasCredit && (
        <p className={styles.funding}>
          {showBilling ? (
            <>
              New workspaces start with $0 managed credit. {freeImages} Other managed creation needs
              available credit; catalog discovery and model inspection are always free.{' '}
              <a href="/billing">Credit &amp; billing ↗</a>
            </>
          ) : (
            <>
              Catalog discovery and model inspection are always free. Connect provider keys (BYOK)
              or configure workspace balance on your gateway before generating.
            </>
          )}
        </p>
      )}
      <nav className={styles.nav} aria-label="Workspace setup">
        <a href="/app/workspaces">{showTeams ? 'Workspaces & invitations' : 'Workspace'}</a>
        <a href="/app/keys">API keys</a>
        <a href="/app/providers">Provider keys</a>
        <a href="/app/apps">Agents &amp; AI Tools</a>
      </nav>
    </section>
  );
}
