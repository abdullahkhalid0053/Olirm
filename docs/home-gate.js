(function () {
  try {
    var params = new URLSearchParams(window.location.search || "");
    if (params.get("home") === "1") {
      params.delete("home");
      var qs = params.toString();
      var clean = window.location.pathname + (qs ? "?" + qs : "") + (window.location.hash || "");
      try { window.history.replaceState(null, "", clean); } catch (_) {}
      return;
    }
    var hash = window.location.hash || "";
    var hasAuthHash = /(?:^|[#&])(?:auth_ok|auth_token|auth_error|reset_token|verify_token)=/.test(hash);
    var onboarded = false;
    var isGuest = false;
    try {
      onboarded = localStorage.getItem("olirm_onboarded") === "1";
      isGuest = localStorage.getItem("olirm_guest_mode") === "1";
    } catch (_) {}
    var hasSessionCookie = document.cookie.indexOf("olirm_csrf=") !== -1;
    if (hasAuthHash || onboarded || isGuest || hasSessionCookie) {
      if (/(?:^|[#&])(?:auth_ok|auth_token)=/.test(hash)) {
        try { localStorage.setItem("olirm_onboarded", "1"); } catch (_) {}
      }
      window.location.replace("./app" + (window.location.search || "") + hash);
    }
  } catch (_) {}
})();
