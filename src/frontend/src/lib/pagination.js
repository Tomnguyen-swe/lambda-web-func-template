import { https } from './https.js';

export function getPage(url, cursor, signal) {
  if (cursor) url += (url.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor);
  return https(url, { signal }, async response => {
    const page = await response.json();
    if (!Array.isArray(page?.data) ||
        !(page.next_cursor === null || typeof page.next_cursor === 'string')) {
      throw new Error('Invalid page');
    }
    return page;
  });
}

// A visible button also provides keyboard access and a manual retry on failure.
export function pageButton(root, label, load) {
  const button = document.createElement('button');
  button.className = 'load-more';
  button.textContent = label;
  let observer;
  button.onclick = async () => {
    if (button.disabled || !button.isConnected) return;
    button.disabled = true;
    observer?.disconnect();
    try {
      await load();
    } finally {
      button.disabled = false;
    }
  };
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) button.click();
    }, { root, rootMargin: '180px 0px' });
    observer.observe(button);
  }
  return { button, disconnect: () => observer?.disconnect() };
}
