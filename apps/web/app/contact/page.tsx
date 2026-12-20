import { webEdition } from '@opengen/web-edition';
import { CopyButton, Footer, SiteHeader } from '../ui';
import { JsonLd, pageMetadata } from '../seo';
import { buildStaticEntityPageJsonLd } from '../docs/docs-jsonld';
import styles from '../about/company-page.module.css';

export const metadata = pageMetadata({
  title: 'Contact Support, Legal & Security | OpenGen',
  description:
    'Contact OpenGen for hosted workspace support, billing and job recovery assistance, legal and privacy requests, or self-hosting documentation.',
  path: '/contact',
  markdownPath: '/contact.md',
});

export default function ContactPage() {
  const { billing, hostedLegal, feedback } = webEdition.features;
  const isHosted = billing || hostedLegal || feedback;

  return (
    <>
      <JsonLd
        data={buildStaticEntityPageJsonLd({
          type: 'ContactPage',
          name: 'Contact OpenGen',
          description: isHosted
            ? 'Official support, billing recovery, and legal contact channels for OpenGen.'
            : 'Self-hosting documentation, issue tracking, and community links for Apache-2.0 OpenGen.',
          path: '/contact',
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Contact', path: '/contact' },
          ],
        })}
      />
      <SiteHeader />
      <main className={`${styles.page} page-width`}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <a href="/">OpenGen</a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Contact</span>
        </nav>

        <header className={styles.hero}>
          <span className="eyebrow">
            {isHosted ? 'SUPPORT / LEGAL / OPERATIONS' : 'SELF-HOSTING / OPEN SOURCE'}
          </span>
          <h1>Contact OpenGen.</h1>
          <p className={styles.lead}>
            {isHosted
              ? 'Reach the OpenGen team for hosted workspace support, billing and delivery recovery questions, legal and privacy notices, or catalog evidence corrections.'
              : 'Self-hosted OpenGen deployments are operated independently by their administrators. Use the Apache-2.0 repository and documentation below for setup, troubleshooting, and catalog updates.'}
          </p>
        </header>

        <section className={styles.section} aria-labelledby="channels-heading">
          <h2 id="channels-heading">
            {isHosted ? 'Direct channels' : 'Project & operator channels'}
          </h2>
          <div className={styles.cardGrid}>
            {isHosted ? (
              <>
                <article className={styles.card}>
                  <span className={styles.cardKicker}>DEVELOPER &amp; WORKSPACE SUPPORT</span>
                  <h3>Technical support &amp; billing</h3>
                  <div className={styles.contactEmailRow}>
                    <a className={styles.contactEmail} href="mailto:support@opengen.dev">
                      support@opengen.dev
                    </a>
                    <CopyButton
                      text="support@opengen.dev"
                      label="Copy"
                      ariaLabel="Copy support@opengen.dev"
                      manualCopyLabel="Support email address"
                    />
                  </div>
                  <p>
                    Use this address for hosted gateway issues, prepaid credit or settlement
                    inquiries, unresolved <code>submission-unknown</code> or terminal delivery
                    recovery, and catalog pricing or model source corrections.
                  </p>
                </article>

                {hostedLegal && (
                  <article className={styles.card}>
                    <span className={styles.cardKicker}>LEGAL &amp; PRIVACY</span>
                    <h3>Privacy, terms &amp; compliance</h3>
                    <div className={styles.contactEmailRow}>
                      <a className={styles.contactEmail} href="mailto:legal@opengen.dev">
                        legal@opengen.dev
                      </a>
                      <CopyButton
                        text="legal@opengen.dev"
                        label="Copy"
                        ariaLabel="Copy legal@opengen.dev"
                        manualCopyLabel="Legal email address"
                      />
                    </div>
                    <p>
                      Use this address for privacy rights requests, data processing addendum (DPA)
                      inquiries, subprocessor questions, or formal legal notices. Review our{' '}
                      <a href="/privacy">Privacy Notice</a>, <a href="/terms">Terms of Service</a>,{' '}
                      <a href="/data-processing">Data Processing Addendum</a>, and{' '}
                      <a href="/subprocessors">Subprocessor Schedule</a>.
                    </p>
                  </article>
                )}

                {feedback && (
                  <article className={styles.card}>
                    <span className={styles.cardKicker}>AUTHENTICATED WORKSPACE REPORT</span>
                    <h3>In-app private feedback</h3>
                    <p>
                      Signed-in workspace members can submit structured private issue reports
                      directly tied to their workspace ID via the{' '}
                      <a href="/feedback">private feedback form</a>. Reports remain private to your
                      workspace and installation operators.
                    </p>
                    <div className={styles.cardAction}>
                      <a className="button button-outline button-sm" href="/feedback">
                        Open feedback form →
                      </a>
                    </div>
                  </article>
                )}
              </>
            ) : (
              <article className={styles.card}>
                <span className={styles.cardKicker}>APACHE-2.0 SOURCE &amp; ISSUES</span>
                <h3>OpenGen on GitHub</h3>
                <a
                  className={styles.contactEmail}
                  href="https://github.com/atomstobits/opengen"
                  target="_blank"
                  rel="noreferrer"
                >
                  github.com/atomstobits/opengen
                </a>
                <p>
                  Report bugs, contribute provider adapters, or propose catalog pricing corrections
                  with dated primary provider sources in the public Apache-2.0 repository.
                </p>
              </article>
            )}

            <article className={styles.card}>
              <span className={styles.cardKicker}>SELF-HOSTED INSTALLATIONS</span>
              <h3>Running your own Apache-2.0 gateway</h3>
              <p>
                Self-hosted OpenGen deployments are operated independently by their administrators.
                For architecture, environment variables, PostgreSQL migrations, and troubleshooting,
                read the <a href="/docs/guides/self-hosting">self-hosting guide</a> and{' '}
                <a href="/docs/errors">errors &amp; recovery reference</a>.
              </p>
            </article>
          </div>

          <div className={styles.callout}>
            <strong>Protect your credentials</strong>
            <p>
              When contacting support or reporting an issue about a generation event, include your{' '}
              <code>workspaceId</code>, job <code>id</code>, and request timestamp—never send API
              keys, OAuth tokens, provider secrets, or sensitive prompt payloads by email or public
              issue trackers.
            </p>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="resources-heading">
          <h2 id="resources-heading">Helpful references before writing</h2>
          <p>
            Most integration questions about authentication scopes, idempotent retries, rate limits,
            Ed25519 webhook verification, and regional endpoint residency are answered directly in
            the developer documentation.
          </p>
          <div className={styles.actions}>
            <a className="button button-dark" href="/docs">
              Open documentation →
            </a>
            <a className="button button-outline" href="/docs/faq">
              Read the FAQ
            </a>
            <a className="button button-outline" href="/docs/errors">
              Errors &amp; recovery
            </a>
            <a className="button button-outline" href="/about">
              About OpenGen
            </a>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
