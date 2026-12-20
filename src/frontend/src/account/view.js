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

  renderProfile(name) {
    get('display-name').textContent = name;
    get('avatar').setAttribute('aria-label', 'Account menu for ' + name);
  }
}
