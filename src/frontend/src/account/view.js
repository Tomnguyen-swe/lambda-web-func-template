const get = id => document.getElementById(id);

export class AccountView {
  bindThemeToggle() {
    const preference = matchMedia('(prefers-color-scheme: dark)');
    const apply = dark => {
      document.documentElement.classList.toggle('dark', dark);
      get('theme').textContent = dark ? 'Light mode' : 'Dark mode';
    };
    const followBrowser = () => apply(preference.matches);
    followBrowser();
    preference.addEventListener('change', followBrowser);
    get('theme').onclick = () => {
      const dark = !document.documentElement.classList.contains('dark');
      apply(dark);
      if (dark === preference.matches) preference.addEventListener('change', followBrowser);
      else preference.removeEventListener('change', followBrowser);
      get('account').hidePopover();
    };
  }

  renderProfile(name, picture) {
    get('display-name').textContent = name;
    const avatar = get('avatar');
    avatar.setAttribute('aria-label', 'Account menu for ' + name);
    const image = avatar.querySelector('img');
    const fallback = () => {
      image.onerror = null;
      image.src = '/avatar.svg';
    };
    if (!picture) return fallback();
    image.onerror = fallback;
    image.src = picture;
  }
}
