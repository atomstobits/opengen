'use client';

export interface BroadcastChannelLifecycleOptions {
  onHide?: (event: PageTransitionEvent) => void;
  onRestore?: () => void;
}

/**
 * Subscribes to a BroadcastChannel while keeping the page eligible for
 * browser back/forward cache (bfcache): closes the channel on `pagehide`
 * and reopens it on `pageshow` (running `onRestore` if restored from bfcache).
 */
export function subscribeBroadcastChannel(
  channelName: string,
  onMessage: (event: MessageEvent) => void,
  options?: BroadcastChannelLifecycleOptions,
): () => void {
  let channel: BroadcastChannel | undefined;

  const open = () => {
    if (channel || typeof BroadcastChannel === 'undefined') return;
    try {
      channel = new BroadcastChannel(channelName);
      channel.onmessage = onMessage;
    } catch {
      channel = undefined;
    }
  };

  const close = () => {
    if (!channel) return;
    channel.onmessage = null;
    channel.close();
    channel = undefined;
  };

  const onPageHide = (event: PageTransitionEvent) => {
    close();
    options?.onHide?.(event);
  };

  const onPageShow = (event: PageTransitionEvent) => {
    open();
    if (event.persisted) {
      options?.onRestore?.();
    }
  };

  open();
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);

  return () => {
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    close();
  };
}
