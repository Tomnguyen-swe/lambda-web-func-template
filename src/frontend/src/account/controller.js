export class AccountController {
  constructor(model, view) {
    this.model = model;
    this.view = view;
  }

  async initializeAccount() {
    this.view.bindThemeToggle();
    const [profile, error] = await this.model.getProfile();
    if (!error && profile?.name) this.view.renderProfile(profile.name, profile.picture);
  }
}
