'use client';

import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { trackClientEvent } from '../edition-analytics';
import { PreviewMotionButton, usePreviewMotion } from './comparison-preview';
import { Icon } from '../ui';
import type { SkillShowcaseExample as Example } from '../edition-contract';
import { galleryPath, composerPath, platform, exampleModelName } from './example-paths';
import g from './skill-rail.module.css';
import { ComparisonMasonryTile } from './comparison-tile';
import { ExamplePlayer } from './example-player';
import tiles from './skills-showcase.module.css';

const loadComparisonDialog = () =>
  import('./comparison-dialog').then((m) => ({ default: m.ComparisonDetailDialog }));
const preloadComparisonDialog = () => {
  void loadComparisonDialog().catch(() => {});
};
const Pair = lazy(loadComparisonDialog);

export function SkillGallery({
  examples,
  related = false,
  onViewerChange,
}: {
  examples: readonly Example[];
  related?: boolean;
  onViewerChange?: (open: boolean) => void;
}) {
  const { ready: loaded, autoplay, toggleMotion } = usePreviewMotion();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState('all');
  const [active, setActive] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const open = useCallback(
    (ex: Example) => {
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onViewerChange?.(true);
      setActive(ex.id);
      trackClientEvent('skills_example_opened', {
        example_id: ex.id,
        source: related ? 'related' : 'gallery',
      });
    },
    [onViewerChange, related],
  );
  const shown = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    return examples.filter(
      (e) =>
        (filter === 'all' || e.mode === filter) &&
        [
          e.title,
          e.summary,
          e.source.authorHandle,
          platform(e),
          ...e.workflow.models,
          ...e.workflow.models.map(exampleModelName),
        ]
          .join(' ')
          .toLowerCase()
          .includes(needle),
    );
  }, [examples, filter, deferredQuery]);
  const index = shown.findIndex((e) => e.id === active);
  // Keep an already-opened dialog mounted even if a deferred query removes it from `shown`,
  // so `active` and `Pair` stay synchronized until the user explicitly closes it.
  const selected = index >= 0 ? shown[index] : examples.find((e) => e.id === active);
  const count = shown.length;
  const stepList = index >= 0 ? shown : examples;
  const stepIndex = index >= 0 ? index : stepList.findIndex((e) => e.id === active);
  function close() {
    setActive(null);
    onViewerChange?.(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <section
      className={g.gallery}
      id={related ? 'more-examples' : 'examples'}
      aria-label={related ? 'More examples' : 'Reverse Video examples'}
    >
      {related ? (
        <div className={g.more}>
          <h2>More examples</h2>
          <a href={galleryPath}>
            View more <Icon name="arrow" size={16} />
          </a>
          <PreviewMotionButton autoplay={autoplay} onToggle={toggleMotion} />
        </div>
      ) : (
        <div className={g.search}>
          <label>
            <Icon name="search" size={17} />
            <input
              type="search"
              disabled={!ready}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, creators or models"
              aria-label="Search examples"
            />
          </label>
          <div className={g.controls}>
            <div className={g.filter} role="group" aria-label="Example type">
              {(
                [
                  ['all', 'All'],
                  ['remix', 'Remixes'],
                  ['replicate', 'Replicas'],
                ] as const
              ).map(([v, t]) => (
                <button
                  key={v}
                  disabled={!ready}
                  aria-pressed={filter === v}
                  onClick={() => startTransition(() => setFilter(v))}
                >
                  {t}
                </button>
              ))}
            </div>
            <PreviewMotionButton autoplay={autoplay} onToggle={toggleMotion} />
          </div>
        </div>
      )}
      <div
        data-hub="true"
        className={tiles.showcase + ' ' + tiles.waterfall}
        data-count={count}
        onPointerEnter={preloadComparisonDialog}
        onFocusCapture={preloadComparisonDialog}
      >
        {shown.map((ex, i) => (
          <ComparisonMasonryTile
            key={ex.id}
            item={{ key: ex.id, example: ex, isClone: false }}
            vertical
            disabled={!ready}
            allowMotion={loaded && autoplay && !active}
            immediate={!related && i < 3}
            priority={!related && i === 0}
            onOpenDetail={open}
          />
        ))}
      </div>
      {!count && (
        <p className={g.empty}>
          No examples matched.{' '}
          <button
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
          >
            Clear filters
          </button>
        </p>
      )}
      {selected && (
        <Suspense fallback={<span role="status">Opening comparison…</span>}>
          <Pair
            example={selected}
            examplesCount={stepList.length}
            onStep={(d) => {
              const next = stepList[(stepIndex + d + stepList.length) % stepList.length]!;
              setActive(next.id);
              trackClientEvent('skills_example_stepped', {
                example_id: next.id,
                direction: d > 0 ? 'next' : 'prev',
              });
            }}
            onClose={close}
            onUseBrief={(example) => window.location.assign(composerPath(example.id))}
          />
        </Suspense>
      )}
    </section>
  );
}

export function SkillWatch({
  example,
  others,
  children,
}: {
  example: Example;
  others: readonly Example[];
  children: React.ReactNode;
}) {
  const [suspended, setSuspended] = useState(false);
  return (
    <>
      <ExamplePlayer example={example} suspended={suspended} />
      {children}
      {!!others.length && <SkillGallery examples={others} related onViewerChange={setSuspended} />}
    </>
  );
}
