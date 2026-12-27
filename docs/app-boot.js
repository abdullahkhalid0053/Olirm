(function () {
  try {
    var docEl = document.documentElement;
    var body = document.body;
    if (docEl && docEl.classList) docEl.classList.add("boot-no-transition");
    if (body && body.classList) body.classList.add("no-theme-transition");

    var rawHash = String(window.location.hash || "").replace(/^#/, "");
    var params = null;
    try {
      params = new URLSearchParams(rawHash);
    } catch (_) {
      params = null;
    }

    // Leave boot view unset for email-verification or password-reset links so app.js opens the exact pane.
    if (params && (params.get("verify_token") || params.get("reset_token"))) {
      return;
    }

    var hasAuthError = Boolean(params && params.get("auth_error"));
    var hasFreshAuth = Boolean(
      params && (params.get("auth_ok") === "1" || params.get("auth_token"))
    );
    var hasCsrfCookie = /(?:^|;\s*)(?:olirm_csrf|zyvu_csrf)=[^;]+/.test(
      String(document.cookie || "")
    );
    var isGuest = false;
    try {
      isGuest = localStorage.getItem("olirm_guest_mode") === "1";
    } catch (_) {}

    var bootView = hasAuthError
      ? "auth"
      : hasCsrfCookie || hasFreshAuth || isGuest
      ? "app"
      : "auth";

    if (bootView === "app" && body) {
      var legacyMap = {
        lavender: "pink",
        cosmic: "aurora",
        midnight: "ocean",
        gold: "sunset",
        wine: "pink",
      };
      var metaColors = {
        light: "#78c4f4",
        aurora: "#a37cf2",
        pink: "#f48a9b",
        ocean: "#5dd6b8",
        sunset: "#eba834",
        mint: "#88e224",
      };
      var rawTheme = "";
      if (params && params.get("auth_theme")) {
        rawTheme = String(params.get("auth_theme") || "");
      } else {
        try {
          var prefKey = "";
          if (isGuest && !hasCsrfCookie && !hasFreshAuth) {
            prefKey = "olirm_prefs_guest";
          } else {
            var storedUserRaw = localStorage.getItem("nuvos_auth_user") || "";
            if (storedUserRaw) {
              var storedUser = JSON.parse(storedUserRaw);
              if (storedUser && storedUser.id) {
                prefKey = "olirm_prefs_u_" + String(storedUser.id);
              }
            }
          }
          if (prefKey) {
            var prefsRaw = localStorage.getItem(prefKey) || "";
            if (prefsRaw) {
              var prefs = JSON.parse(prefsRaw);
              if (prefs && prefs.design_theme) {
                rawTheme = String(prefs.design_theme);
              }
            }
          }
        } catch (_) {}
      }
      var mapped = legacyMap[rawTheme] || rawTheme;
      var chosen = metaColors[mapped] ? mapped : "light";
      body.dataset.theme = chosen;
      var metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute("content", metaColors[chosen]);
    }

    if (docEl) {
      docEl.dataset.bootView = bootView;
    }
  } catch (_) {}
})();
