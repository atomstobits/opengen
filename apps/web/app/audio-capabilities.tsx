import { Fragment } from 'react';
import {
  audioCapabilityLabel,
  lifecycleLabel,
  operationLabel,
  routeClosesAt,
  sortOperations,
} from '@media-router/contracts/route-helpers';
import type { Model, Operation } from '@media-router/contracts';
import { playgroundHref } from './links';
import type { ReplacementLink } from './model-replacements';
import s from './audio-capabilities.module.css';

/** What a model that ends needs to say: when, and what to use instead. */
export function LifecycleNotice({
  model,
  replacements,
  named = false,
}: {
  model: Model;
  replacements: readonly ReplacementLink[];
  /** Start with the name of the model, where the notice does not stand beside it. */
  named?: boolean;
}) {
  const { lifecycle } = model;
  if (!lifecycle) return null;
  const { closesAt, recommendation, source, status } = lifecycle;
  return (
    <div className={s.notice} role="note">
      <strong>
        {named && model.name + ': '}
        {lifecycleLabel(lifecycle)}
      </strong>{' '}
      {closesAt &&
        `OpenGen ${status === 'retired' ? 'has taken no new jobs on it since' : 'takes no new jobs on it from'} ${routeClosesAt({ closesAt })}. `}
      {recommendation}{' '}
      {replacements.length > 0 && (
        <>
          On OpenGen, use{' '}
          {replacements.map(({ id, name, href }, i) => (
            <Fragment key={id}>
              {i > 0 && (i === replacements.length - 1 ? ' or ' : ', ')}
              <a href={href}>{name}</a>
            </Fragment>
          ))}
          .{' '}
        </>
      )}
      <a href={source.url} target="_blank" rel="noreferrer">
        Provider notice ↗
      </a>
    </div>
  );
}

/** One short line per ending model for the top of a page. The card of the model has the rest. */
export function LifecycleSummary({ models }: { models: readonly Model[] }) {
  const ending = models.filter((model) => model.lifecycle);
  if (!ending.length) return null;
  return (
    <div className={s.summary}>
      {ending.map((model) => (
        <a key={model.id} href={'#variant-' + model.id.replaceAll('/', '-')}>
          {models.length > 1 && model.name + ': '}
          {lifecycleLabel(model.lifecycle!)}
        </a>
      ))}
    </div>
  );
}

export function AudioCapabilities({
  model,
  operations,
}: {
  model: Model;
  operations?: Operation[];
}) {
  const { audioCapabilities } = model;
  if (!audioCapabilities || !operations) return null;
  return (
    <div className={s.group}>
      <ul aria-label={model.name + ' capabilities'} className={s.tags}>
        {audioCapabilities.map((c) => (
          <li key={c}>{audioCapabilityLabel(c)}</li>
        ))}
      </ul>
      {operations.length > 0 && (
        <nav aria-label={'Try ' + model.name + ' in Playground'} className={s.links}>
          {sortOperations(operations).map((op) => (
            <a key={op} href={playgroundHref(model.id, undefined, op)}>
              {operationLabel(op)} ↗
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}
