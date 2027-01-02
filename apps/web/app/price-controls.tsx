'use client';

import {
  useState,
  useId,
  useRef,
  useEffect,
  useLayoutEffect,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ModelIcon } from './brand-icons';
import { Icon } from './ui';
import styles from './home-price-comparison.module.css';

export function ModelSelect<T extends { id: string; name: string }>({
  label = 'Model',
  listLabel = 'Models',
  disabled = false,
  describe,
  model,
  options,
  onChange,
}: {
  label?: string;
  listLabel?: string;
  disabled?: boolean;
  describe?: (item: T, selected: boolean, id: string) => ReactNode;
  model: T;
  options: readonly T[];
  onChange: (model: T) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', time: 0 });
  const openedEarly = useRef(false);
  const [active, setActive] = useState<number | null>(null);
  const expanded = active !== null;
  const selected = options.findIndex((item) => item.id === model.id);
  // Until React has attached its handlers, the browser itself opens the still empty list on a
  // click. That remembers an early click, and closes it again on Escape or a click elsewhere.
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (list.current!.matches(':popover-open')) {
      // React 19 selective hydration can hydrate on click and immediately replay `onClick` in the
      // same event turn; suppress that duplicate toggle so an early click does not self-close.
      openedEarly.current = true;
      setActive(selected);
      timer = setTimeout(() => {
        openedEarly.current = false;
      }, 0);
    }
    setReady(true);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      openedEarly.current = false;
    };
    // Only the first render can follow an early click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const menu = list.current!,
      button = trigger.current!;
    menu.showPopover();
    const place = () => {
      const rect = button.getBoundingClientRect();
      const w = document.documentElement.clientWidth;
      const h = window.innerHeight;
      if (rect.bottom < 0 || rect.top > h) {
        setActive(null);
        return;
      }
      const width = Math.min(w - 20, Math.max(rect.width, describe ? 384 : 288));
      const below = h - rect.bottom - 17,
        above = rect.top - 17;
      menu.style.width = width + 'px';
      const up = below < Math.min(392, menu.scrollHeight + 2) && above > below;
      Object.assign(menu.style, {
        left: Math.max(10, Math.min(rect.left, w - 10 - width)) + 'px',
        maxHeight: Math.min(392, up ? above : below) + 'px',
        top: up ? 'auto' : rect.bottom + 7 + 'px',
        bottom: up ? h - rect.top + 7 + 'px' : 'auto',
      });
    };
    const dismiss = (event: Event) => {
      if (
        event.target instanceof Node &&
        !button.contains(event.target) &&
        !menu.contains(event.target)
      )
        setActive(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss, true);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place);
      if (menu.matches(':popover-open')) menu.hidePopover();
    };
  }, [expanded, options.length, !!describe]);
  useEffect(() => {
    if (active === null) return;
    const menu = list.current!;
    const row = menu.children[active] as HTMLElement | undefined;
    if (!row) return;
    if (row.offsetTop < menu.scrollTop + 5) menu.scrollTop = row.offsetTop - 5;
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight - 5)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight + 5;
  }, [active]);

  function choose(index: number) {
    setActive(null);
    if (index !== selected) onChange(options[index]!);
    trigger.current?.focus({ preventScroll: true });
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key;
    if (key === 'Tab') {
      setActive(null);
      return;
    }
    if (key === 'Escape' && expanded) setActive(null);
    else if (key === 'ArrowDown' || key === 'ArrowUp')
      setActive(
        active === null
          ? selected
          : Math.min(options.length - 1, Math.max(0, active + (key === 'ArrowDown' ? 1 : -1))),
      );
    else if (key === 'Home' || key === 'End') setActive(key === 'Home' ? 0 : options.length - 1);
    else if (key === 'Enter' || key === ' ') active === null ? setActive(selected) : choose(active);
    else if (key.length === 1) {
      const now = Date.now();
      const prefix = (now - typed.current.time < 800 ? typed.current.text : '') + key.toLowerCase();
      typed.current = { time: now, text: prefix };
      const match = options.findIndex((o) => o.name.toLowerCase().startsWith(prefix));
      if (match >= 0) setActive(match);
    } else return;
    e.preventDefault();
  }
  return (
    <>
      <button
        type="button"
        role="combobox"
        className={styles.field}
        ref={trigger}
        aria-label={label}
        disabled={disabled}
        aria-expanded={expanded}
        aria-controls={id}
        aria-activedescendant={expanded ? id + '-' + active : undefined}
        popoverTarget={ready ? undefined : id}
        onKeyDown={keyDown}
        onClick={() => {
          if (openedEarly.current) {
            openedEarly.current = false;
            setActive(selected);
            return;
          }
          setActive(expanded ? null : selected);
        }}
      >
        <ModelIcon modelId={model.id} />
        <span>{model.name}</span>
        {!disabled && <Icon name="chevron" size={16} />}
      </button>
      <div
        ref={list}
        id={id}
        popover={ready ? 'manual' : 'auto'}
        role="listbox"
        aria-label={listLabel}
        className={styles.menu}
        data-priced={!!describe}
        onMouseDown={(e) => e.preventDefault()}
      >
        {expanded &&
          options.map((item, i) => (
            <div
              key={item.id}
              role="option"
              id={id + '-' + i}
              aria-label={item.name}
              aria-describedby={describe ? id + '-' + i + '-details' : undefined}
              aria-selected={i === selected}
              data-active={active === i}
              onClick={() => choose(i)}
            >
              <ModelIcon modelId={item.id} />
              {describe ? (
                describe(item, i === selected, id + '-' + i + '-details')
              ) : (
                <>
                  <span>{item.name}</span>
                  {i === selected && <Icon name="check" size={17} />}
                </>
              )}
            </div>
          ))}
      </div>
    </>
  );
}

export function Field({
  label,
  options,
  value,
  onChange,
}: {
  label: 'Resolution' | 'Duration' | 'Max duration' | 'Text length' | 'Quality';
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className={styles.field}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      >
        {label === 'Quality' ? (
          <path d="M3 12 12 3l9 9-9 9z" />
        ) : label === 'Text length' ? (
          <path d="M5 6V4h14v2M12 4v16M8 20h8" />
        ) : label === 'Resolution' ? (
          <path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5" />
        ) : (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        )}
      </svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((v) => (
          <option key={v} value={v}>
            {label === 'Text length'
              ? Number(v).toLocaleString('en-US') + ' chars'
              : v + (label === 'Duration' || label === 'Max duration' ? ' sec' : '')}
          </option>
        ))}
      </select>
      <Icon name="chevron" size={16} />
    </label>
  );
}
