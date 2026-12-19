const get = id => document.getElementById(id);

export class AccountView {
  bindThemeToggle() {
    get('theme').onclick = () => {
      const dark = document.documentElement.classList.toggle('dark');
      get('theme').textContent = dark ? 'Light mode' : 'Dark mode';
      get('account').hidePopover();
    };
  }

  showProfile(name) {
    get('display-name').textContent = name;
    get('avatar').setAttribute('aria-label', 'Account menu for ' + name);
  }
}
