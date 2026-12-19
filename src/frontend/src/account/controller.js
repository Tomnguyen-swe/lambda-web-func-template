export class AccountController {
  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  async start() {
    this.view.bindThemeToggle();
    const [profile, error] = await this.model.loadProfile();
    if (!error && profile?.name) this.view.showProfile(profile.name);
  }
}
