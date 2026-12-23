import {
  audioCapabilityLabel,
  operationLabel,
  sortOperations,
} from '@media-router/contracts/route-helpers';
import type { Model, Operation } from '@media-router/contracts';
import { playgroundHref } from './links';
import s from './audio-capabilities.module.css';

export function AudioCapabilities({
  model,
  operations,
}: {
  model: Model;
  operations?: Operation[];
}) {
  const { audioCapabilities, lifecycle: status } = model;
  if (!audioCapabilities && !status) return null;
  return (
    <div className={s.group}>
      {status && (
        <p className={s.notice}>
          <strong>Deprecated{status.shutdownOn ? ' · Shuts down ' + status.shutdownOn : ''}</strong>{' '}
          {status.recommendation}{' '}
          <a href={status.source.url} target="_blank" rel="noreferrer">
            Provider notice ↗
          </a>
        </p>
      )}
      {audioCapabilities && operations && (
        <>
          <ul aria-label={model.name + ' capabilities'} className={s.tags}>
            {audioCapabilities.map((c) => (
              <li key={c}>{audioCapabilityLabel(c)}</li>
            ))}
          </ul>
          <nav aria-label={'Try ' + model.name + ' in Playground'} className={s.links}>
            {sortOperations(operations).map((op) => (
              <a key={op} href={playgroundHref(model.id, undefined, op)}>
                {operationLabel(op)} ↗
              </a>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
