locals {
  # Match the app.css light and dark palettes. Cognito expects RGBA hex.
  themes = {
    lightMode = {
      background = "fffcf7", paper = "ffffff", line = "e6d9c9", ink = "382822"
      muted      = "79665b", accent = "ae481e", hover = "933b18", active = "793013"
      surface    = "f2e6d9", sky = "ffefd7", horizon = "ffd2aa", sun = "ffac60", cloud = "fff9ef"
      ridge      = "edaa85", hill = "cf795a", meadow = "975048", silhouette = "522f30"
    }
    darkMode = {
      background = "241e1c", paper = "302724", line = "53433a", ink = "fff2e4"
      muted      = "ccb8a9", accent = "ffab71", hover = "ffc49b", active = "ffd9bb"
      surface    = "40332c", sky = "241e2a", horizon = "9c5347", sun = "ffcf93", cloud = "f8b488"
      ridge      = "693f43", hill = "4a3039", meadow = "30232c", silhouette = "17151e"
    }
  }

  palette = {
    for mode, colors in local.themes : mode => {
      for name, hex in colors : name => "${hex}ff"
    }
  }

  login_backgrounds = {
    for mode, colors in local.themes : mode => base64encode(templatefile("${path.module}/branding/background.svg.tftpl", colors))
  }

  secondary_buttons = {
    for mode, c in local.palette : mode => {
      defaults = { backgroundColor = c.paper, borderColor = c.muted, textColor = c.ink }
      hover    = { backgroundColor = c.surface, borderColor = c.accent, textColor = c.ink }
      active   = { backgroundColor = c.line, borderColor = c.accent, textColor = c.ink }
    }
  }
}

locals {
  form_radius = 12
  login_settings = {
    categories = {
      auth = {
        authMethodOrder = [[
          { display = "BUTTON", type = "FEDERATED" },
          { display = "INPUT", type = "USERNAME_PASSWORD" }
        ]]
      }
      global = {
        colorSchemeMode = "DYNAMIC"
        pageHeader      = { enabled = true }
      }
    }
    componentClasses = {
      buttons  = { borderRadius = local.form_radius }
      dropDown = { borderRadius = local.form_radius }
      input = merge({ borderRadius = local.form_radius }, {
        for mode, c in local.palette : mode => {
          defaults         = { backgroundColor = c.background, borderColor = c.muted }
          placeholderColor = c.muted
        }
      })
      optionControls = {
        for mode, c in local.palette : mode => {
          defaults = { backgroundColor = c.paper, borderColor = c.muted }
          selected = { backgroundColor = c.accent, foregroundColor = c.background }
        }
      }
      inputLabel       = { for mode, c in local.palette : mode => { textColor = c.ink } }
      inputDescription = { for mode, c in local.palette : mode => { textColor = c.muted } }
      divider          = { for mode, c in local.palette : mode => { borderColor = c.line } }
      focusState       = { for mode, c in local.palette : mode => { borderColor = c.accent } }
      link = {
        for mode, c in local.palette : mode => {
          defaults = { textColor = c.accent }
          hover    = { textColor = c.hover }
        }
      }
    }
    components = {
      alert   = { borderRadius = local.form_radius }
      favicon = { enabledTypes = ["SVG"] }
      # Use the space above the form for the logo on laptop displays.
      pageHeader = merge({
        logo = { enabled = true, location = "CENTER" }
        }, {
        for mode, c in local.themes : mode => {
          background  = { color = "${c.background}00" }
          borderColor = "00000000"
        }
      })
      pageBackground = merge({ image = { enabled = true } }, {
        for mode, c in local.palette : mode => { color = c.background }
      })
      pageText = {
        for mode, c in local.palette : mode => {
          bodyColor = c.ink, headingColor = c.ink, descriptionColor = c.muted
        }
      }
      form = merge({
        borderRadius = local.form_radius
        logo         = { enabled = false }
      }, { for mode, c in local.palette : mode => { backgroundColor = c.paper, borderColor = c.line } })
      idpButton       = { standard = local.secondary_buttons }
      secondaryButton = local.secondary_buttons
      primaryButton = {
        for mode, c in local.palette : mode => {
          defaults = { backgroundColor = c.accent, textColor = c.background }
          hover    = { backgroundColor = c.hover, textColor = c.background }
          active   = { backgroundColor = c.active, textColor = c.background }
        }
      }
    }
  }
}
