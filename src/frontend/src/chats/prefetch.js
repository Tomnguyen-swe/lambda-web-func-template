// One history per idle opportunity. A new list replaces queued work without
// interrupting a request that a foreground navigation might now depend on.
export function createChatPrefetcher(prefetch, stopPrefetch) {
  let queue = [];
  let running = false;
  let cancel;
  let suspended = false;

  function schedule() {
    cancel?.();
    cancel = undefined;
    if (!queue.length || running || suspended || document.hidden ||
        navigator.onLine === false || navigator.connection?.saveData) return;

    if (window.requestIdleCallback && window.cancelIdleCallback) {
      const id = window.requestIdleCallback(next);
      cancel = () => window.cancelIdleCallback(id);
    } else {
      // WebViews without idle callbacks wait for a pause in user input.
      const id = setTimeout(next, 500);
      cancel = () => clearTimeout(id);
    }
  }

  async function next() {
    cancel = undefined;
    running = true;
    try {
      while (queue.length) {
        const request = prefetch(queue.shift());
        if (request) {
          await request;
          break;
        }
      }
    } finally {
      running = false;
      schedule();
    }
  }

  let hoverTimer;
  function cancelHover() {
    clearTimeout(hoverTimer);
  }

  function hover(id) {
    cancelHover();
    hoverTimer = setTimeout(() => {
      queue = [id, ...queue.filter(queued => queued !== id)];
      schedule();
    }, 150);
  }

  let recent = [];
  function reset() {
    cancelHover();
    queue = recent.slice();
    schedule();
  }

  function pause() {
    cancelHover();
    suspended = true;
    cancel?.();
    cancel = undefined;
    stopPrefetch();
  }

  function resume() {
    suspended = false;
    reset();
  }

  document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume());
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', resume);
  window.addEventListener('offline', pause);
  window.addEventListener('online', resume);
  for (const event of ['pointerdown', 'keydown', 'input', 'scroll', 'touchmove']) {
    document.addEventListener(event, schedule, { passive: true, capture: true });
  }

  function setChats(chats, current) {
    recent = [];
    for (const chat of chats) {
      if (chat.id !== current?.id) recent.push(chat.id);
      if (recent.length === 3) break;
    }
    reset();
  }

  return { setChats, hover, cancelHover };
}
