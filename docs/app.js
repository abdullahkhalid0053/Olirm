    if (window.top !== window.self) {
      try { window.top.location = window.self.location; } catch (_) { document.documentElement.textContent = ""; }
    }
    const INITIAL_CFG = JSON.parse((document.getElementById("olirm-config") && document.getElementById("olirm-config").textContent) || "{}");
    function getDefaultEdgeOrigin() {
      if (location.protocol === "https:" && location.hostname.endsWith(".pages.dev")) {
        return location.origin;
      }
      return "https://olirm.pages.dev";
    }
    let selectedMode = INITIAL_CFG.mode || "owner_command";

    // Never persist mobile companion secrets in localStorage; keep URL secret in memory only and strip from URL bar.
    try { localStorage.removeItem("nuvos_mobile_secret"); } catch (_) {}
    const _urlParams = new URLSearchParams(location.search);
    const _urlSecret = INITIAL_CFG.authRequired ? "" : (_urlParams.get("secret") || "");
    if (_urlParams.has("secret")) {
      try {
        _urlParams.delete("secret");
        const _cleanSearch = _urlParams.toString();
        history.replaceState(null, "", location.pathname + (_cleanSearch ? "?" + _cleanSearch : "") + location.hash);
      } catch (_) {}
    }
    function getMobileSecret() {
      if (INITIAL_CFG.authRequired) return "";
      return _urlSecret;
    }

    const startBtn = document.getElementById("startBtn");
    const inCallRow = document.getElementById("inCallRow");
    const muteBtn = document.getElementById("muteBtn");
    const interruptBtn = document.getElementById("interruptBtn");
    const hangupBtn = document.getElementById("hangupBtn");
    const statusText = document.getElementById("statusText");
    const timerPill = document.getElementById("timerPill");
    const mobActionHost = document.getElementById("mobActionHost");
    const designPicker = document.getElementById("designPicker");
    const drawerBackdrop = document.getElementById("drawerBackdrop");
    const drawerCloseBtn = document.getElementById("drawerCloseBtn");
    const drawerAuthActions = document.getElementById("drawerAuthActions");
    const orbHudRing = document.getElementById("orbHudRing");
    const hudTicksGroup = document.getElementById("hudTicksGroup");

    const THEME_STORAGE_KEY = "nuvos_design_theme";
    const GUEST_MODE_STORAGE_KEY = "olirm_guest_mode";
    const ONBOARDED_STORAGE_KEY = "olirm_onboarded";
    const GUEST_BOOKMARKS_STORAGE_KEY = "olirm_guest_bookmarks_v1";
    const GUEST_CHATS_STORAGE_KEY = "olirm_guest_chats_v1";
    const DRAFTS_STORAGE_KEY = "olirm_drafts_v1";
    const TOUR_DONE_STORAGE_KEY = "olirm_tour_done_v1";
    const MAX_GUEST_CHATS = 10;
    let guestMode = false;
    let currentUser = null;
    let resViewTab = "all";
    let resTypeFilter = "all";
    let chatFilterValue = "all";
    let chatBulkMode = false;
    let bmBulkMode = false;
    let selectedChatIds = new Set();
    let selectedBookmarkKeys = new Set();
    let lastLoadedChats = [];
    let signupStep = 1;
    let _applyingDeepLink = false;
    const THEME_META_COLORS = {
      light: "#78c4f4",
      cosmic: "#9f7aea",
      aurora: "#a37cf2",
      midnight: "#4fd1a5",
      pink: "#f48a9b",
      ocean: "#5dd6b8",
      sunset: "#eba834",
      mint: "#88e224",
      gold: "#f2be42",
      wine: "#f48a9b",
    };
    const THEME_ORB_PALETTES = {
      light: {
        idleCore: 0x1a4ed8, liveCore: 0x059669,
        idleInner: 0x78c4f4, liveInner: 0x34d399,
        ring1: 0x1a4ed8, ring2: 0x7dd3fc,
        light1: 0x1a4ed8, light2: 0x0284c7,
        waveFrom: "#1a4ed8", waveTo: "#0284c7",
      },
      cosmic: {
        idleCore: 0x5b21b6, liveCore: 0x7c3aed,
        idleInner: 0x9f7aea, liveInner: 0xc4b5fd,
        ring1: 0x5b21b6, ring2: 0xd8b4fe,
        light1: 0x6d28d9, light2: 0x9f7aea,
        waveFrom: "#5b21b6", waveTo: "#8b5cf6",
      },
      aurora: {
        idleCore: 0x4c1d95, liveCore: 0x7c3aed,
        idleInner: 0xa37cf2, liveInner: 0xd8b4fe,
        ring1: 0x4c1d95, ring2: 0xc4b5fd,
        light1: 0x6d28d9, light2: 0xa37cf2,
        waveFrom: "#4c1d95", waveTo: "#7c3aed",
      },
      midnight: {
        idleCore: 0x047857, liveCore: 0x059669,
        idleInner: 0x4fd1a5, liveInner: 0x6ee7b7,
        ring1: 0x047857, ring2: 0x6ee7b7,
        light1: 0x059669, light2: 0x4fd1a5,
        waveFrom: "#047857", waveTo: "#10b981",
      },
      pink: {
        idleCore: 0xbe123c, liveCore: 0xe11d48,
        idleInner: 0xf48a9b, liveInner: 0xfda4af,
        ring1: 0xbe123c, ring2: 0xfda4af,
        light1: 0xe11d48, light2: 0xfb7185,
        waveFrom: "#be123c", waveTo: "#f43f5e",
      },
      ocean: {
        idleCore: 0x0f766e, liveCore: 0x0d9488,
        idleInner: 0x5dd6b8, liveInner: 0x99f6e4,
        ring1: 0x0f766e, ring2: 0x5eead4,
        light1: 0x0d9488, light2: 0x5dd6b8,
        waveFrom: "#0f766e", waveTo: "#14b8a6",
      },
      sunset: {
        idleCore: 0xa83b14, liveCore: 0xd97706,
        idleInner: 0xeba834, liveInner: 0xfde047,
        ring1: 0xa83b14, ring2: 0xfcd34d,
        light1: 0xd97706, light2: 0xf59e0b,
        waveFrom: "#a83b14", waveTo: "#f59e0b",
      },
      mint: {
        idleCore: 0x15803d, liveCore: 0x16a34a,
        idleInner: 0x88e224, liveInner: 0xbef264,
        ring1: 0x15803d, ring2: 0xbef264,
        light1: 0x16a34a, light2: 0x84cc16,
        waveFrom: "#15803d", waveTo: "#22c55e",
      },
      gold: {
        idleCore: 0x9a3412, liveCore: 0xd97706,
        idleInner: 0xf2be42, liveInner: 0xfef08a,
        ring1: 0x9a3412, ring2: 0xfde047,
        light1: 0xb45309, light2: 0xf59e0b,
        waveFrom: "#9a3412", waveTo: "#d97706",
      },
      wine: {
        idleCore: 0xbe123c, liveCore: 0xe11d48,
        idleInner: 0xf48a9b, liveInner: 0xfda4af,
        ring1: 0xbe123c, ring2: 0xfda4af,
        light1: 0xe11d48, light2: 0xfb7185,
        waveFrom: "#be123c", waveTo: "#e11d48",
      },
    };
    let activeTheme = "light";
    let knownMemoryCount = 0;

    const THEME_DISPLAY_NAMES = {
      light: "Azure",
      sunset: "Solara",
      mint: "Matrix",
      aurora: "Prism",
      pink: "Pulse",
      ocean: "Tide",
    };
    const LEGACY_THEME_MAP = {
      lavender: "pink",
      wine: "pink",
      gold: "sunset",
      cosmic: "aurora",
      midnight: "ocean",
    };
    let themeWordSwapTimer = null;

    function applyDesignTheme(themeName, persist = true, instant = false) {
      const mapped = LEGACY_THEME_MAP[themeName] || themeName;
      const chosen = THEME_DISPLAY_NAMES[mapped] ? mapped : "light";
      activeTheme = chosen;
      if (instant && document.body) {
        document.body.classList.add("no-theme-transition");
      }
      document.body.dataset.theme = chosen;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute("content", THEME_META_COLORS[chosen] || "#78c4f4");
      document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
        const isCurrent = btn.getAttribute("data-theme-choice") === chosen;
        btn.classList.toggle("active", isCurrent);
        btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
      });
      const wordEl = document.getElementById("callerBackdropWord");
      const nextWord = THEME_DISPLAY_NAMES[chosen];
      const alreadyApplied =
        chosen === activeTheme &&
        document.body &&
        document.body.dataset.theme === chosen;
      if (wordEl && wordEl.textContent !== nextWord) {
        clearTimeout(themeWordSwapTimer);
        if (instant || alreadyApplied) {
          wordEl.classList.remove("is-swapping");
          wordEl.textContent = nextWord;
        } else {
          wordEl.classList.add("is-swapping");
          themeWordSwapTimer = setTimeout(() => {
            wordEl.textContent = nextWord;
            wordEl.classList.remove("is-swapping");
          }, 120);
        }
      } else if (instant && wordEl) {
        clearTimeout(themeWordSwapTimer);
        wordEl.classList.remove("is-swapping");
      }
      if (instant && document.body) {
        void document.body.offsetHeight;
        requestAnimationFrame(() => {
          document.body.classList.remove("no-theme-transition");
        });
      }
      if (persist) {
        saveScopedPreferences();
        syncUserPreferencesToServer();
      }
    }

    applyDesignTheme((document.body && document.body.dataset.theme) || "light", false, true);

    if (designPicker) {
      designPicker.addEventListener("click", (e) => {
        e.stopPropagation();
        const opt = e.target.closest("[data-theme-choice]");
        if (!opt) return;
        applyDesignTheme(opt.getAttribute("data-theme-choice") || "light", true);
      });
    }
    document.addEventListener("click", () => {
      if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (typeof closeGuestPrompt === "function") closeGuestPrompt();
        if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
      }
    });

    // Voice & mode preferences + Account popover (DOM nodes only)
    const VOICE_STORAGE_KEY = "nuvos_voice_v2";
    const MODE_STORAGE_KEY = "nuvos_call_mode";
    const ALLOWED_VOICE_LIST = ["Achernar", "Vindemiatrix", "Zephyr", "Aoede", "Leda", "Puck", "FishEGirl"];
    const OWNER_ONLY_VOICE_LIST = ["FishEGirl"];
    const ALLOWED_MODE_LIST = ["assistant", "translator", "tutor"];
    const MODE_CONFIG = {
      assistant: {
        label: "FAST Guide",
        defaultVoice: "Achernar",
        greeting: "Hey, I am Olirm, your FAST AI Guide. How can I help you?",
      },
      tutor: {
        label: "Past Papers",
        defaultVoice: "Zephyr",
        greeting: "Hey, I am Olirm, your Past Papers Guide. Which subject or past paper would you like to practice?",
      },
      translator: {
        label: "Translator",
        defaultVoice: "Aoede",
        greeting: "Hey, I am Olirm, your Live Translator. Speak in any language and I will translate right away.",
      },
    };
    let modeVoices = {
      assistant: MODE_CONFIG.assistant.defaultVoice,
      tutor: MODE_CONFIG.tutor.defaultVoice,
      translator: MODE_CONFIG.translator.defaultVoice,
    };
    function canUseOwnerVoice() {
      return Boolean(!guestMode && currentUser && currentUser.can_use_owner_voice === true);
    }
    function isVoiceSelectable(v) {
      return (
        ALLOWED_VOICE_LIST.indexOf(v) !== -1 &&
        (OWNER_ONLY_VOICE_LIST.indexOf(v) === -1 || canUseOwnerVoice())
      );
    }
    function getVoiceForMode(mode) {
      const cfg = MODE_CONFIG[mode] || MODE_CONFIG.assistant;
      const v = modeVoices[mode];
      return isVoiceSelectable(v) ? v : cfg.defaultVoice;
    }
    let selectedVoice = MODE_CONFIG.assistant.defaultVoice;
    let selectedCallMode = "assistant";

    const accountBtn = document.getElementById("railHistoryBtn");
    const accountPopover = document.getElementById("accountPopover");
    const drawerPanelTitle = document.getElementById("drawerPanelTitle");
    const panelChats = document.getElementById("panelChats");
    const panelResources = document.getElementById("panelResources");
    const panelDesign = document.getElementById("panelDesign");
    const panelVoice = document.getElementById("panelVoice");
    const panelMode = document.getElementById("panelMode");
    const panelAccount = document.getElementById("panelAccount");
    const railHomeBtn = document.getElementById("railHomeBtn");
    const railResourcesBtn = document.getElementById("railResourcesBtn");
    const resSearchInput = document.getElementById("resSearchInput");
    const resCampusHead = document.getElementById("resCampusHead");
    const resOpenBadge = document.getElementById("resOpenBadge");
    const resCampusTitle = document.getElementById("resCampusTitle");
    const resFolderView = document.getElementById("resFolderView");
    const resFilesView = document.getElementById("resFilesView");
    const resBackBtn = document.getElementById("resBackBtn");
    const resCampusHomeBtn = document.getElementById("resCampusHomeBtn");
    const resFolderTitle = document.getElementById("resFolderTitle");
    const resFilesHost = document.getElementById("resFilesHost");
    const railDesignBtn = document.getElementById("railDesignBtn");
    const railVoiceBtn = document.getElementById("railVoiceBtn");
    const railHistoryBtn = document.getElementById("railHistoryBtn");
    const railModeBtn = document.getElementById("railModeBtn");
    const railLogoutBtn = document.getElementById("railLogoutBtn");
    const chatListView = document.getElementById("chatListView");
    const chatThreadView = document.getElementById("chatThreadView");
    const chatSearchInput = document.getElementById("chatSearchInput");
    const chatListHost = document.getElementById("chatListHost");
    const chatBackBtn = document.getElementById("chatBackBtn");
    const chatThreadSaveBtn = document.getElementById("chatThreadSaveBtn");
    const chatThreadDelBtn = document.getElementById("chatThreadDelBtn");
    const chatThreadTitle = document.getElementById("chatThreadTitle");
    const chatBubblesHost = document.getElementById("chatBubblesHost");
    const chatContinueBtn = document.getElementById("chatContinueBtn");
    const voicePicker = document.getElementById("voicePicker");
    const modePicker = document.getElementById("modePicker");
    const changePwSection = document.getElementById("changePwSection");
    const oauthPasswordNote = document.getElementById("oauthPasswordNote");
    const oauthPasswordNoteText = document.getElementById("oauthPasswordNoteText");
    const curPwInput = document.getElementById("curPwInput");
    const newPwInput = document.getElementById("newPwInput");
    const confirmNewPwInput = document.getElementById("confirmNewPwInput");
    const toggleChangePwVisBtn = document.getElementById("toggleChangePwVisBtn");
    const changePwSubmitBtn = document.getElementById("changePwSubmitBtn");
    const changePwMsg = document.getElementById("changePwMsg");
    const logoutAllBtn = document.getElementById("logoutAllBtn");
    const accAvatarBadge = document.getElementById("accAvatarBadge");
    const accDisplayName = document.getElementById("accDisplayName");
    const accUsernameHandle = document.getElementById("accUsernameHandle");
    const accProviderBadge = document.getElementById("accProviderBadge");
    const accVerifiedBadge = document.getElementById("accVerifiedBadge");
    const accRoleBadge = document.getElementById("accRoleBadge");
    const accEmailValue = document.getElementById("accEmailValue");
    const accCopyEmailBtn = document.getElementById("accCopyEmailBtn");
    const accResendVerifyBtn = document.getElementById("accResendVerifyBtn");
    const accLoginIdRow = document.getElementById("accLoginIdRow");
    const accLoginIdValue = document.getElementById("accLoginIdValue");
    const accMemberSinceValue = document.getElementById("accMemberSinceValue");
    const accSessionCountValue = document.getElementById("accSessionCountValue");
    const accVerifyMsg = document.getElementById("accVerifyMsg");
    const accFullNameInput = document.getElementById("accFullNameInput");
    const accUsernameInput = document.getElementById("accUsernameInput");
    const saveProfileBtn = document.getElementById("saveProfileBtn");
    const accProfileMsg = document.getElementById("accProfileMsg");
    const exportAccountDataBtn = document.getElementById("exportAccountDataBtn");
    const accExportMsg = document.getElementById("accExportMsg");
    const deleteAccountDetails = document.getElementById("deleteAccountDetails");
    const deleteAcctPwWrap = document.getElementById("deleteAcctPwWrap");
    const deleteAcctPwInput = document.getElementById("deleteAcctPwInput");
    const deleteAcctEmailWrap = document.getElementById("deleteAcctEmailWrap");
    const deleteAcctEmailInput = document.getElementById("deleteAcctEmailInput");
    const deleteAcctConfirmInput = document.getElementById("deleteAcctConfirmInput");
    const deleteAccountBtn = document.getElementById("deleteAccountBtn");
    const deleteAccountMsg = document.getElementById("deleteAccountMsg");
    const guestBadgePill = document.getElementById("guestBadgePill");
    const topSignInBtn = document.getElementById("topSignInBtn");
    const cornerLogoutWrap = document.getElementById("cornerLogoutWrap");
    const drawerGuestActions = document.getElementById("drawerGuestActions");
    const guestDrawerSignInBtn = document.getElementById("guestDrawerSignInBtn");
    const guestDrawerSignupBtn = document.getElementById("guestDrawerSignupBtn");
    const guestClearLocalBtn = document.getElementById("guestClearLocalBtn");
    const guestChatSyncBanner = document.getElementById("guestChatSyncBanner");
    const guestChatSyncBtn = document.getElementById("guestChatSyncBtn");
    const guestResSyncBanner = document.getElementById("guestResSyncBanner");
    const guestResSyncBtn = document.getElementById("guestResSyncBtn");
    const resTabAllBtn = document.getElementById("resTabAllBtn");
    const resTabSavedBtn = document.getElementById("resTabSavedBtn");
    const resBookmarkCount = document.getElementById("resBookmarkCount");
    const guestPromptBackdrop = document.getElementById("guestPromptBackdrop");
    const guestPromptModal = document.getElementById("guestPromptModal");
    const guestPromptTitle = document.getElementById("guestPromptTitle");
    const guestPromptDesc = document.getElementById("guestPromptDesc");
    const guestPromptCloseBtn = document.getElementById("guestPromptCloseBtn");
    const guestPromptSignInBtn = document.getElementById("guestPromptSignInBtn");
    const guestPromptSignupBtn = document.getElementById("guestPromptSignupBtn");
    const guestPromptStayBtn = document.getElementById("guestPromptStayBtn");
    const guestContinueBtn = document.getElementById("guestContinueBtn");
    const guestContinueSignupBtn = document.getElementById("guestContinueSignupBtn");

    let activePanelName = "";
    let activeConversationId = "";
    let viewingConversationId = "";
    let viewingConversationData = null;
    let chatSearchTimer = null;
    let isConnectingCall = false;

    function getPrefsStorageKey(userId) {
      if (guestMode && !userId) return "olirm_prefs_guest";
      const uid = String(userId || (currentUser && currentUser.id) || "").trim();
      return uid ? "olirm_prefs_" + uid : "";
    }

    function isStoredGuestMode() {
      try {
        return localStorage.getItem(GUEST_MODE_STORAGE_KEY) === "1";
      } catch (_) {
        return false;
      }
    }

    function setStoredGuestMode(enabled) {
      guestMode = Boolean(enabled);
      try {
        if (guestMode) localStorage.setItem(GUEST_MODE_STORAGE_KEY, "1");
        else localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
      } catch (_) {}
    }

    function getBookmarksStorageKey() {
      if (guestMode) return GUEST_BOOKMARKS_STORAGE_KEY;
      const uid = String((currentUser && currentUser.id) || "").trim();
      return uid ? "olirm_bookmarks_" + uid : GUEST_BOOKMARKS_STORAGE_KEY;
    }

    function loadBookmarkedPapers() {
      try {
        const raw = localStorage.getItem(getBookmarksStorageKey());
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === "object" && x.key) : [];
      } catch (_) {
        return [];
      }
    }

    function saveBookmarkedPapers(list) {
      const clean = Array.isArray(list) ? list.slice(0, 100) : [];
      try {
        localStorage.setItem(getBookmarksStorageKey(), JSON.stringify(clean));
      } catch (_) {}
      updateBookmarkCountUi(clean.length);
    }

    function getPaperBookmarkKey(fileItem, folderLabel) {
      const p = String((fileItem && fileItem.path) || "").trim();
      if (p) return p;
      return String(folderLabel || "") + "::" + String((fileItem && (fileItem.file || fileItem.title)) || "");
    }

    function isPaperBookmarked(key) {
      if (!key) return false;
      return loadBookmarkedPapers().some((b) => b.key === key);
    }

    function togglePaperBookmark(fileItem, folderLabel) {
      const key = getPaperBookmarkKey(fileItem, folderLabel);
      if (!key) return false;
      const items = loadBookmarkedPapers();
      const idx = items.findIndex((b) => b.key === key);
      let bookmarked = false;
      if (idx !== -1) {
        items.splice(idx, 1);
        bookmarked = false;
      } else {
        items.unshift({
          key,
          title: String((fileItem && (fileItem.title || fileItem.file)) || "PDF"),
          file: String((fileItem && fileItem.file) || "document.pdf"),
          path: String((fileItem && fileItem.path) || ""),
          size_kb: Number((fileItem && fileItem.size_kb) || 0),
          folderLabel: String(folderLabel || currentResourceContextName() || "Past Papers"),
          saved_at: Date.now(),
        });
        bookmarked = true;
      }
      saveBookmarkedPapers(items);
      return bookmarked;
    }

    function updateBookmarkCountUi(countOverride) {
      if (!resBookmarkCount) return;
      const n = typeof countOverride === "number" ? countOverride : loadBookmarkedPapers().length;
      resBookmarkCount.textContent = String(n);
    }

    function loadGuestChats() {
      try {
        const raw = localStorage.getItem(GUEST_CHATS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .filter((c) => c && typeof c === "object" && c.id && Array.isArray(c.messages))
          .sort((a, b) => Number(b.updated_at || b.created_at || 0) - Number(a.updated_at || a.created_at || 0))
          .slice(0, MAX_GUEST_CHATS);
      } catch (_) {
        return [];
      }
    }

    function saveGuestChats(list) {
      const trimmed = (Array.isArray(list) ? list : [])
        .sort((a, b) => Number(b.updated_at || b.created_at || 0) - Number(a.updated_at || a.created_at || 0))
        .slice(0, MAX_GUEST_CHATS);
      try {
        localStorage.setItem(GUEST_CHATS_STORAGE_KEY, JSON.stringify(trimmed));
      } catch (_) {}
      return trimmed;
    }

    function appendGuestChatTurn(convId, titleSeed, userText, assistantText) {
      const uTxt = String(userText || "").trim();
      const aTxt = String(assistantText || "").trim();
      if (!uTxt && !aTxt) return { conversation_id: convId || "", title: "" };
      const now = Date.now();
      const chats = loadGuestChats();
      let conv = convId ? chats.find((c) => c.id === convId) : null;
      if (!conv) {
        const newId = convId || ("guest-" + now + "-" + Math.random().toString(36).slice(2, 8));
        const rawTitle = String(titleSeed || uTxt || aTxt || "Guest Chat").slice(0, 80);
        conv = {
          id: newId,
          title: rawTitle,
          created_at: now,
          updated_at: now,
          messages: [],
        };
        chats.unshift(conv);
      }
      if (uTxt) conv.messages.push({ role: "user", content: uTxt, created_at: now });
      if (aTxt) conv.messages.push({ role: "assistant", content: aTxt, created_at: now + 1 });
      if (conv.messages.length > 60) {
        conv.messages = conv.messages.slice(-60);
      }
      conv.updated_at = now + 1;
      saveGuestChats(chats);
      return { conversation_id: conv.id, title: conv.title };
    }

    function deleteGuestChat(convId) {
      if (!convId) return;
      const chats = loadGuestChats().filter((c) => c.id !== convId);
      saveGuestChats(chats);
    }

    function openGuestPrompt(title, description) {
      if (!guestPromptModal) return;
      if (guestPromptTitle) {
        guestPromptTitle.textContent = title || "Save & sync with an account";
      }
      if (guestPromptDesc) {
        guestPromptDesc.textContent =
          description ||
          "Sign in or create a free Olirm account to save your chat history permanently and sync bookmarks across devices. Your current guest session will stay intact.";
      }
      if (guestPromptBackdrop) guestPromptBackdrop.classList.remove("hidden");
      guestPromptModal.classList.remove("hidden");
    }

    function closeGuestPrompt() {
      if (guestPromptBackdrop) guestPromptBackdrop.classList.add("hidden");
      if (guestPromptModal) guestPromptModal.classList.add("hidden");
    }

    function updateGuestContinueLabels() {
      const label = isStoredGuestMode() ? "Back to Guest Session" : "Continue as Guest";
      if (guestContinueBtn) guestContinueBtn.textContent = label;
      if (guestContinueSignupBtn) guestContinueSignupBtn.textContent = label;
    }

    function syncGuestUiChrome() {
      const isGuest = Boolean(guestMode);
      if (guestBadgePill) guestBadgePill.classList.toggle("hidden", !isGuest);
      if (topSignInBtn) topSignInBtn.classList.toggle("hidden", !isGuest);
      if (cornerLogoutWrap) cornerLogoutWrap.classList.toggle("hidden", isGuest || !AUTH_REQUIRED);
      if (drawerAuthActions) drawerAuthActions.classList.toggle("hidden", isGuest || !AUTH_REQUIRED);
      if (drawerGuestActions) drawerGuestActions.classList.toggle("hidden", !isGuest);
      if (guestChatSyncBanner) guestChatSyncBanner.classList.toggle("hidden", !isGuest);
      if (guestResSyncBanner) guestResSyncBanner.classList.toggle("hidden", !isGuest);
      if (changePwSection && isGuest) changePwSection.classList.add("hidden");
      updateBookmarkCountUi();
      updateGuestContinueLabels();
    }

    function saveScopedPreferences(userId) {
      const key = getPrefsStorageKey(userId);
      if (!key) return;
      try {
        localStorage.setItem(key, JSON.stringify({
          design_theme: activeTheme || "light",
          voice_style: selectedVoice || getVoiceForMode(selectedCallMode),
          call_mode: selectedCallMode || "assistant",
          mode_voices: {
            assistant: modeVoices.assistant || MODE_CONFIG.assistant.defaultVoice,
            tutor: modeVoices.tutor || MODE_CONFIG.tutor.defaultVoice,
            translator: modeVoices.translator || MODE_CONFIG.translator.defaultVoice,
          },
        }));
      } catch (_) {}
    }

    function loadScopedPreferences(userId) {
      const key = getPrefsStorageKey(userId);
      if (!key) return null;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch (_) {
        return null;
      }
    }

    function applyUserPreferences(prefs, userId, instant = false) {
      const p = prefs && typeof prefs === "object" ? prefs : null;
      if (!p) return;
      if (p.mode_voices && typeof p.mode_voices === "object") {
        ALLOWED_MODE_LIST.forEach((m) => {
          if (p.mode_voices[m] && isVoiceSelectable(p.mode_voices[m])) {
            modeVoices[m] = p.mode_voices[m];
          }
        });
      }
      if (p.design_theme && (THEME_DISPLAY_NAMES[LEGACY_THEME_MAP[p.design_theme] || p.design_theme] || THEME_ORB_PALETTES[p.design_theme])) {
        applyDesignTheme(p.design_theme, false, instant);
      }
      if (p.call_mode && ALLOWED_MODE_LIST.indexOf(p.call_mode) !== -1) {
        selectedCallMode = p.call_mode;
      }
      if (p.voice_style && isVoiceSelectable(p.voice_style)) {
        selectedVoice = p.voice_style;
        modeVoices[selectedCallMode] = p.voice_style;
      } else {
        selectedVoice = getVoiceForMode(selectedCallMode);
      }
      refreshPickerChips();
      saveScopedPreferences(userId);
    }

    function syncUserPreferencesToServer() {
      if (guestMode || !AUTH_REQUIRED || !isAuthenticated) return;
      const edgeBase = authEdgeBase || getDefaultEdgeOrigin();
      fetchWithTimeout(`${edgeBase}/api/user/preferences`, {
        method: "POST",
        credentials: "include",
        headers: buildApiHeaders(true),
        body: JSON.stringify({
          design_theme: activeTheme || "light",
          voice_style: selectedVoice || getVoiceForMode(selectedCallMode),
          call_mode: selectedCallMode || "assistant",
        }),
      }, 4500).catch(() => {});
    }

    function resetClientAccountState() {
      const prevUserId = currentUser && currentUser.id ? String(currentUser.id).trim() : "";
      clearAuthSession();
      activeConversationId = "";
      viewingConversationId = "";
      viewingConversationData = null;
      lastLoadedChats = [];
      if (selectedChatIds && typeof selectedChatIds.clear === "function") selectedChatIds.clear();
      if (selectedBookmarkKeys && typeof selectedBookmarkKeys.clear === "function") selectedBookmarkKeys.clear();
      chatBulkMode = false;
      bmBulkMode = false;
      currentUser = null;
      knownMemoryCount = 0;
      activeTheme = "light";
      modeVoices = {
        assistant: MODE_CONFIG.assistant.defaultVoice,
        tutor: MODE_CONFIG.tutor.defaultVoice,
        translator: MODE_CONFIG.translator.defaultVoice,
      };
      selectedCallMode = "assistant";
      selectedVoice = MODE_CONFIG.assistant.defaultVoice;
      try {
        localStorage.removeItem(THEME_STORAGE_KEY);
        localStorage.removeItem(VOICE_STORAGE_KEY);
        localStorage.removeItem(MODE_STORAGE_KEY);
        localStorage.removeItem(DRAFTS_STORAGE_KEY);
        if (prevUserId) {
          localStorage.removeItem("olirm_prefs_" + prevUserId);
          localStorage.removeItem("olirm_prefs_u_" + prevUserId);
        }
      } catch (_) {}
      applyDesignTheme("light", false, true);
      refreshPickerChips();
      if (chatSearchInput) chatSearchInput.value = "";
      if (chatThreadTitle) chatThreadTitle.textContent = "Conversation";
      if (chatListHost) {
        chatListHost.textContent = "";
        const empty = document.createElement("div");
        empty.className = "chat-empty";
        empty.textContent = "Up to 10 recent call chats are saved here (oldest is removed on the 11th call). Open any chat or tap Save to download it to your computer.";
        chatListHost.appendChild(empty);
      }
      if (chatBubblesHost) chatBubblesHost.textContent = "";
      const activeDevicesHost = document.getElementById("activeDevicesList");
      if (activeDevicesHost) activeDevicesHost.textContent = "";
      if (accSessionCountValue) accSessionCountValue.textContent = "—";
      if (accAvatarBadge) accAvatarBadge.textContent = "O";
      if (accDisplayName) accDisplayName.textContent = "Olirm User";
      if (accUsernameHandle) accUsernameHandle.textContent = "No username set";
      if (accProviderBadge) accProviderBadge.textContent = "Password";
      if (accVerifiedBadge) {
        accVerifiedBadge.textContent = "Unverified";
        accVerifiedBadge.classList.remove("is-ok", "is-warn");
      }
      if (accRoleBadge) accRoleBadge.classList.add("hidden");
      if (accEmailValue) accEmailValue.textContent = "—";
      if (accCopyEmailBtn) accCopyEmailBtn.classList.add("hidden");
      if (accResendVerifyBtn) accResendVerifyBtn.classList.add("hidden");
      if (accLoginIdRow) accLoginIdRow.classList.add("hidden");
      if (accLoginIdValue) accLoginIdValue.textContent = "—";
      if (accMemberSinceValue) accMemberSinceValue.textContent = "—";
      [accFullNameInput, accUsernameInput, curPwInput, newPwInput, confirmNewPwInput, deleteAcctPwInput, deleteAcctEmailInput, deleteAcctConfirmInput].forEach((el) => {
        if (el) el.value = "";
      });
      if (deleteAccountDetails) deleteAccountDetails.open = false;
      [accVerifyMsg, accProfileMsg, changePwMsg, accExportMsg, deleteAccountMsg].forEach((el) => {
        if (el) showAccountMsg(el, "", "");
      });
      if (curPwInput) curPwInput.type = "password";
      if (newPwInput) newPwInput.type = "password";
      if (confirmNewPwInput) confirmNewPwInput.type = "password";
      if (toggleChangePwVisBtn) toggleChangePwVisBtn.textContent = "Show";
      if (typeof loginPasswordInput !== "undefined" && loginPasswordInput) loginPasswordInput.value = "";
      if (typeof signupPasswordInput !== "undefined" && signupPasswordInput) signupPasswordInput.value = "";
      if (typeof signupConfirmInput !== "undefined" && signupConfirmInput) signupConfirmInput.value = "";
      if (typeof verifyEmailPwInput !== "undefined" && verifyEmailPwInput) verifyEmailPwInput.value = "";
      ["paperAiInput", "paperQuickAskInput", "loginIdInput", "signupNameInput", "signupIdInput", "resetLoginIdInput"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      if (typeof resetPaperAiState === "function") resetPaperAiState();
      showChatListMode();
    }

    function refreshPickerChips() {
      const ownerUnlocked = canUseOwnerVoice();
      if (!isVoiceSelectable(selectedVoice)) {
        selectedVoice = getVoiceForMode(selectedCallMode);
      }
      if (voicePicker) {
        voicePicker.querySelectorAll("[data-owner-voice=\"1\"]").forEach((btn) => {
          btn.classList.toggle("voice-locked", !ownerUnlocked);
          btn.setAttribute("aria-disabled", ownerUnlocked ? "false" : "true");
        });
        const lockPill = document.getElementById("ownerVoiceLockPill");
        if (lockPill) lockPill.classList.toggle("hidden", ownerUnlocked);
        const ownerTag = document.getElementById("ownerVoiceTag");
        if (ownerTag) ownerTag.textContent = ownerUnlocked ? "Exclusive" : "Coming soon";
        const ownerSub = document.getElementById("ownerVoiceSub");
        if (ownerSub) {
          ownerSub.textContent = ownerUnlocked
            ? "Playful custom voice \u2014 ready to use"
            : "Coming soon";
        }
        voicePicker.querySelectorAll("[data-voice-choice]").forEach((btn) => {
          const val = btn.getAttribute("data-voice-choice");
          btn.classList.toggle("active", val === selectedVoice && isVoiceSelectable(val));
        });
      }
      if (modePicker) {
        modePicker.querySelectorAll("[data-mode-choice]").forEach((btn) => {
          btn.classList.toggle("active", btn.getAttribute("data-mode-choice") === selectedCallMode);
        });
      }
      const modeChipEl = document.getElementById("topModeChip");
      const modeLabels = {
        assistant: "FAST Guide",
        tutor: "Past Papers",
        translator: "Translator",
      };
      const chipText = modeLabels[selectedCallMode] || modeLabels.assistant;
      if (modeChipEl && modeChipEl.textContent !== chipText) modeChipEl.textContent = chipText;
    }
    refreshPickerChips();

    function showAccountMsg(el, text, cls) {
      if (!el) return;
      el.textContent = text || "";
      el.classList.remove("hidden", "ok", "err");
      if (!text) { el.classList.add("hidden"); return; }
      if (cls) el.classList.add(cls);
    }

    function getUserLocale() {
      try {
        return (navigator.languages && navigator.languages[0]) || navigator.language || "en-PK";
      } catch (_) {
        return "en-PK";
      }
    }

    function formatLocaleDateTime(ts) {
      const n = Number(ts || 0);
      if (!n) return "";
      try {
        return new Intl.DateTimeFormat(getUserLocale(), {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(n));
      } catch (_) {
        return new Date(n).toLocaleString();
      }
    }

    function formatRelativeTime(ts) {
      const n = Number(ts || 0);
      if (!n) return "";
      try {
        const diffSec = Math.round((n - Date.now()) / 1000);
        const abs = Math.abs(diffSec);
        const rtf = new Intl.RelativeTimeFormat(getUserLocale(), { numeric: "auto" });
        if (abs < 60) return rtf.format(diffSec, "second");
        if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
        if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
        return rtf.format(Math.round(diffSec / 86400), "day");
      } catch (_) {
        return formatShortTime(n);
      }
    }

    function formatCurrencyByCountry(amount, currencyCode) {
      const locale = getUserLocale();
      const inferred = currencyCode || (locale.toUpperCase().includes("PK") ? "PKR" : locale.toUpperCase().includes("GB") ? "GBP" : "USD");
      try {
        return new Intl.NumberFormat(locale, { style: "currency", currency: inferred }).format(Number(amount || 0));
      } catch (_) {
        return `${inferred} ${Number(amount || 0).toFixed(2)}`;
      }
    }

    function formatShortTime(ts) {
      const n = Number(ts || 0);
      if (!n) return "";
      try {
        const d = new Date(n);
        const locale = getUserLocale();
        const sameDay = d.toDateString() === new Date().toDateString();
        return sameDay
          ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(d)
          : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(d);
      } catch (_) {
        return "";
      }
    }

    function showChatListMode() {
      viewingConversationData = null;
      if (chatThreadView) chatThreadView.classList.add("hidden");
      if (chatListView) chatListView.classList.remove("hidden");
    }

    function showChatThreadMode() {
      if (chatListView) chatListView.classList.add("hidden");
      if (chatThreadView) chatThreadView.classList.remove("hidden");
    }

    function createDownloadSvgIcon() {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("width", "14");
      svg.setAttribute("height", "14");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2.1");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      const p1 = document.createElementNS(ns, "path");
      p1.setAttribute("d", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4");
      const p2 = document.createElementNS(ns, "polyline");
      p2.setAttribute("points", "7 10 12 15 17 10");
      const p3 = document.createElementNS(ns, "line");
      p3.setAttribute("x1", "12");
      p3.setAttribute("y1", "15");
      p3.setAttribute("x2", "12");
      p3.setAttribute("y2", "3");
      svg.appendChild(p1);
      svg.appendChild(p2);
      svg.appendChild(p3);
      return svg;
    }

    function slugifyChatFilename(title) {
      return String(title || "chat")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "chat";
    }

    function formatChatTranscriptText(conversation, messages) {
      const title = String((conversation && conversation.title) || "Olirm Voice Conversation");
      const savedAt = formatLocaleDateTime(Date.now());
      const lines = [
        "Olirm Voice Chat Transcript",
        "===========================",
        `Title: ${title}`,
        `Saved: ${savedAt}`,
        `Messages: ${Array.isArray(messages) ? messages.length : 0}`,
        "",
      ];
      if (!Array.isArray(messages) || !messages.length) {
        lines.push("(No messages in this conversation.)");
      } else {
        messages.forEach((msg) => {
          const role = msg && msg.role === "user" ? "You" : "Olirm";
          const ts = msg && msg.created_at ? formatLocaleDateTime(Number(msg.created_at)) : "";
          const header = ts ? `[${ts}] ${role}:` : `${role}:`;
          lines.push(header);
          lines.push(String((msg && msg.content) || ""));
          lines.push("");
        });
      }
      return lines.join("\n");
    }

    function triggerTextFileDownload(filename, content) {
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      a.addEventListener("click", (ev) => ev.stopPropagation());
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function markSaveBtnFeedback(btnEl, isTextBtn) {
      if (!btnEl) return;
      btnEl.classList.add("is-saved");
      if (isTextBtn) {
        const prev = btnEl.dataset.origLabel || btnEl.textContent || "Save";
        btnEl.dataset.origLabel = prev;
        btnEl.textContent = "Saved ✓";
        setTimeout(() => {
          btnEl.classList.remove("is-saved");
          btnEl.textContent = prev;
        }, 1600);
      } else {
        setTimeout(() => {
          btnEl.classList.remove("is-saved");
        }, 1600);
      }
    }

    async function saveChatConversationToComputer(convId, fallbackTitle, preloadedData, btnEl) {
      if (!convId) return;
      const isTextBtn = Boolean(btnEl && btnEl.id === "chatThreadSaveBtn");
      try {
        let payload = preloadedData;
        if (!payload || !Array.isArray(payload.messages)) {
          if (guestMode) {
            const localConv = loadGuestChats().find((c) => c.id === convId);
            if (!localConv) return;
            payload = {
              conversation: { id: localConv.id, title: localConv.title || fallbackTitle || "Guest Chat" },
              messages: Array.isArray(localConv.messages) ? localConv.messages : [],
            };
          } else {
            if (!AUTH_REQUIRED || !isAuthenticated) return;
            const edgeBase = await ensureAuthEdgeBase();
            if (!edgeBase) return;
            const resp = await fetchWithTimeout(`${edgeBase}/api/chats/messages?conversation_id=${encodeURIComponent(convId)}`, {
              credentials: "include",
              headers: buildApiHeaders(false),
              cache: "no-store",
            }, 5000);
            if (resp.status === 401) { handleExpiredSession(); return; }
            if (!resp.ok) return;
            const data = await resp.json();
            payload = {
              conversation: data.conversation || { id: convId, title: fallbackTitle || "Conversation" },
              messages: Array.isArray(data.messages) ? data.messages : [],
            };
          }
        }
        const conv = payload.conversation || { id: convId, title: fallbackTitle || "Conversation" };
        const text = formatChatTranscriptText(conv, payload.messages);
        const dateStamp = new Date().toISOString().slice(0, 10);
        const filename = `olirm-chat-${slugifyChatFilename(conv.title || fallbackTitle)}-${dateStamp}.txt`;
        triggerTextFileDownload(filename, text);
        markSaveBtnFeedback(btnEl, isTextBtn);
      } catch (_) {}
    }

    function renderChatEmpty(msg) {
      if (!chatListHost) return;
      chatListHost.textContent = "";
      const empty = document.createElement("div");
      empty.className = "chat-empty";
      empty.textContent = msg;
      chatListHost.appendChild(empty);
    }

    const CHAT_SHORT_NAME_POOL = [
      "Nova Chat", "Echo Note", "Lumen Talk", "Pulse Log", "Orbit Chat",
      "Aria Note", "Vibe Talk", "Breeze Log", "Prism Chat", "Aura Note",
      "Solara Talk", "Tide Log", "Quill Note", "Kite Chat", "Spark Talk",
      "Drift Log", "Halo Chat", "Lyric Note", "Crest Talk", "Sora Log",
    ];
    const CHAT_STOP_WORDS = new Set([
      "hey", "hi", "hello", "yo", "hola", "salam", "assalam", "assalamualaikum", "alaikum",
      "olirm", "umm", "uh", "hmm", "ah", "oh", "well", "so", "like", "just", "actually",
      "please", "plz", "thanks", "thank", "you", "your", "yours", "are", "is", "am", "was",
      "were", "be", "been", "being", "what", "whats", "who", "whos", "how", "hows", "when",
      "where", "why", "which", "can", "cant", "cannot", "could", "would", "should", "will",
      "shall", "do", "does", "did", "dont", "have", "has", "had", "hear", "hearing", "say",
      "saying", "said", "talk", "talking", "speak", "speaking", "tell", "me", "my", "mine",
      "i", "im", "ive", "we", "our", "us", "it", "its", "this", "that", "these", "those",
      "there", "here", "the", "a", "an", "and", "or", "but", "if", "to", "for", "of", "in",
      "on", "at", "by", "with", "from", "about", "want", "need", "know", "help", "give",
      "show", "make", "good", "morning", "evening", "afternoon", "night", "today", "now",
      "right", "voice", "conversation", "new", "chat", "ok", "okay", "yeah", "yes", "no",
    ]);

    function hashChatSeed(str) {
      let h = 2166136261;
      const s = String(str || "olirm");
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return Math.abs(h >>> 0);
    }

    function toTitleWord(w) {
      const lower = w.toLowerCase();
      if (["fast", "gpa", "pf", "oop", "dsa", "dbms", "os", "ai", "ml", "cn", "cfd", "pdf", "api", "sql", "cpp", "c++"].includes(lower)) {
        return lower.toUpperCase();
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    }

    function pickUniquePoolTitle(seed, usedSet) {
      const start = hashChatSeed(seed) % CHAT_SHORT_NAME_POOL.length;
      for (let i = 0; i < CHAT_SHORT_NAME_POOL.length; i++) {
        const cand = CHAT_SHORT_NAME_POOL[(start + i) % CHAT_SHORT_NAME_POOL.length];
        if (!usedSet || !usedSet.has(cand.toLowerCase())) {
          if (usedSet) usedSet.add(cand.toLowerCase());
          return cand;
        }
      }
      const base = CHAT_SHORT_NAME_POOL[start];
      let n = 2;
      while (usedSet && usedSet.has(`${base} ${n}`.toLowerCase())) n++;
      const out = `${base} ${n}`;
      if (usedSet) usedSet.add(out.toLowerCase());
      return out;
    }

    function buildShortUniqueChatTitle(rawTitle, convId, usedSet) {
      let raw = String(rawTitle || "").replace(/\s+/g, " ").trim();
      const isPaper = /^paper\s*ai\s*[:·-]/i.test(raw);
      raw = raw.replace(/^paper\s*ai\s*[:·-]\s*/i, "").replace(/\.{2,}$/g, "").replace(/^#\d+\s*[·-]\s*/, "");
      // Filter filler phrases before extracting topic keywords
      const cleaned = raw.replace(/['’]s\b/gi, "").replace(/[^a-zA-Z0-9+\s]/g, " ");
      const words = cleaned
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !CHAT_STOP_WORDS.has(w.toLowerCase()));

      let candidate = "";
      if (words.length > 0) {
        const chosen = [];
        for (const w of words) {
          const tw = toTitleWord(w);
          const next = chosen.concat(tw).join(" ");
          if (next.length > (isPaper ? 16 : 21) || chosen.length >= (isPaper ? 2 : 3)) break;
          if (!chosen.some((x) => x.toLowerCase() === tw.toLowerCase())) chosen.push(tw);
        }
        if (chosen.length > 0) {
          candidate = isPaper ? `Paper · ${chosen.join(" ")}` : chosen.join(" ");
        }
      }
      if (!candidate) {
        return pickUniquePoolTitle(convId || raw || "chat", usedSet);
      }
      const key = candidate.toLowerCase();
      if (usedSet && usedSet.has(key)) {
        const fallback = pickUniquePoolTitle((convId || "") + ":" + candidate, usedSet);
        return fallback;
      }
      if (usedSet) usedSet.add(key);
      return candidate;
    }

    function matchesChatFilter(c) {
      if (!c) return false;
      if (chatFilterValue === "paper") return /^paper\s*ai\s*[:·-]/i.test(String(c.title || ""));
      if (chatFilterValue === "voice") return !/^paper\s*ai\s*[:·-]/i.test(String(c.title || ""));
      if (chatFilterValue === "7d") {
        const ts = Number(c.updated_at || c.created_at || 0);
        return ts >= Date.now() - 7 * 24 * 60 * 60 * 1000;
      }
      return true;
    }

    function updateChatBulkBar() {
      const bar = document.getElementById("chatBulkBar");
      const cnt = document.getElementById("chatBulkCount");
      const toggleBtn = document.getElementById("chatBulkToggleBtn");
      if (bar) bar.classList.toggle("hidden", !chatBulkMode);
      if (toggleBtn) toggleBtn.classList.toggle("is-active", chatBulkMode);
      if (cnt) cnt.textContent = `${selectedChatIds.size} selected`;
    }

    function renderChatRows(items) {
      if (!chatListHost) return;
      lastLoadedChats = Array.isArray(items) ? items.slice() : [];
      const visible = lastLoadedChats.filter(matchesChatFilter);
      chatListHost.textContent = "";
      updateChatBulkBar();
      if (!visible.length) {
        renderChatEmpty(
          lastLoadedChats.length
            ? "No conversations match that filter."
            : "No conversations yet. Tap Start Call to create your first chat."
        );
        return;
      }
      const usedTitles = new Set();
      visible.forEach((c) => {
        const convId = String(c.id || "");
        const shortTitle = buildShortUniqueChatTitle(c.title || "", convId, usedTitles);
        const wrap = document.createElement("div");
        wrap.className = "chat-row-wrap" + (chatBulkMode ? " is-bulk" : "");
        if (chatBulkMode) {
          const chk = document.createElement("input");
          chk.type = "checkbox";
          chk.className = "bulk-check";
          chk.checked = selectedChatIds.has(convId);
          chk.setAttribute("aria-label", `Select ${shortTitle}`);
          chk.addEventListener("change", (ev) => {
            ev.stopPropagation();
            if (chk.checked) selectedChatIds.add(convId);
            else selectedChatIds.delete(convId);
            updateChatBulkBar();
          });
          wrap.appendChild(chk);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chat-row";
        const t = document.createElement("span");
        t.className = "chat-row-title";
        t.textContent = shortTitle;
        const p = document.createElement("span");
        p.className = "chat-row-preview";
        p.textContent = String(c.preview || "Open to view messages");
        const m = document.createElement("span");
        m.className = "chat-row-meta";
        const cnt = Number(c.message_count || 0);
        const dt = formatShortTime(c.updated_at || c.created_at);
        m.textContent = `${cnt} msg${cnt === 1 ? "" : "s"}${dt ? " · " + dt : ""}`;
        btn.appendChild(t);
        btn.appendChild(p);
        btn.appendChild(m);
        btn.addEventListener("click", () => {
          if (chatBulkMode) {
            if (selectedChatIds.has(convId)) selectedChatIds.delete(convId);
            else selectedChatIds.add(convId);
            renderChatRows(lastLoadedChats);
            return;
          }
          openChatThread(convId, shortTitle);
        });

        const actionsWrap = document.createElement("div");
        actionsWrap.className = "chat-row-actions";

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "chat-save-btn";
        saveBtn.title = "Save chat to computer";
        saveBtn.setAttribute("aria-label", "Save chat to computer");
        saveBtn.appendChild(createDownloadSvgIcon());
        saveBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          saveChatConversationToComputer(convId, shortTitle, null, saveBtn);
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "chat-del-btn";
        delBtn.title = "Delete chat";
        delBtn.setAttribute("aria-label", "Delete chat");
        delBtn.textContent = "🗑";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          deleteChatConversation(convId);
        });

        actionsWrap.appendChild(saveBtn);
        actionsWrap.appendChild(delBtn);
        wrap.appendChild(btn);
        if (!chatBulkMode) wrap.appendChild(actionsWrap);
        chatListHost.appendChild(wrap);
      });
    }

    async function deleteChatConversation(convId) {
      if (!convId) return;
      if (guestMode) {
        deleteGuestChat(convId);
        if (activeConversationId === convId) activeConversationId = "";
        if (viewingConversationId === convId) {
          viewingConversationId = "";
          showChatListMode();
        }
        const q = (chatSearchInput && chatSearchInput.value || "").trim();
        loadChatConversations(q);
        return;
      }
      if (!AUTH_REQUIRED || !isAuthenticated) return;
      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase) return;
        const resp = await fetchWithTimeout(`${edgeBase}/api/chats/delete`, {
          method: "POST",
          credentials: "include",
          headers: buildApiHeaders(true),
          body: JSON.stringify({ conversation_id: convId }),
        }, 5000);
        if (resp.status === 401) { handleExpiredSession(); return; }
        if (!resp.ok) return;
        if (activeConversationId === convId) activeConversationId = "";
        if (viewingConversationId === convId) {
          viewingConversationId = "";
          showChatListMode();
        }
        const q = (chatSearchInput && chatSearchInput.value || "").trim();
        loadChatConversations(q);
      } catch (_) {}
    }

    async function loadChatConversations(query = "") {
      if (!chatListHost) return;
      if (guestMode) {
        const q = String(query || "").trim().toLowerCase();
        const chats = loadGuestChats();
        const filtered = q
          ? chats.filter((c) => {
              if (String(c.title || "").toLowerCase().includes(q)) return true;
              return (c.messages || []).some((m) => String(m.content || "").toLowerCase().includes(q));
            })
          : chats;
        if (!filtered.length) {
          renderChatEmpty(
            q
              ? "No local guest chats match that search."
              : "No local chats yet. Try FAST Guide or Paper AI — up to 10 recent guest chats stay saved right in this browser."
          );
          return;
        }
        const mapped = filtered.map((c) => {
          const msgs = Array.isArray(c.messages) ? c.messages : [];
          const last = msgs[msgs.length - 1];
          return {
            id: c.id,
            title: c.title || "Guest Chat",
            preview: last ? String(last.content || "").slice(0, 90) : "Open to view messages",
            message_count: msgs.length,
            created_at: c.created_at,
            updated_at: c.updated_at || c.created_at,
          };
        });
        renderChatRows(mapped);
        return;
      }
      if (!AUTH_REQUIRED || !isAuthenticated) {
        renderChatEmpty("Sign in to view your personal conversation history.");
        return;
      }
      renderChatEmpty("Loading chats...");
      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase) { renderChatEmpty("Unable to load chats right now."); return; }
        const qs = query ? `?q=${encodeURIComponent(query)}` : "";
        const resp = await fetchWithTimeout(`${edgeBase}/api/chats${qs}`, {
          credentials: "include",
          headers: buildApiHeaders(false),
          cache: "no-store",
        }, 5000);
        if (resp.status === 401) { handleExpiredSession(); return; }
        if (!resp.ok) { renderChatEmpty("Unable to load chats right now."); return; }
        const data = await resp.json();
        renderChatRows(data.conversations || []);
      } catch (_) {
        renderChatEmpty("Unable to load chats right now.");
      }
    }

    async function openChatThread(convId, fallbackTitle) {
      if (!convId || !chatBubblesHost) return;
      viewingConversationId = convId;
      viewingConversationData = null;
      if (chatThreadTitle) chatThreadTitle.textContent = fallbackTitle || "Conversation";
      chatBubblesHost.textContent = "";
      const loading = document.createElement("div");
      loading.className = "chat-empty";
      loading.textContent = "Loading messages...";
      chatBubblesHost.appendChild(loading);
      showChatThreadMode();
      if (guestMode) {
        const localConv = loadGuestChats().find((c) => c.id === convId);
        chatBubblesHost.textContent = "";
        if (!localConv) {
          const errDiv = document.createElement("div");
          errDiv.className = "chat-empty";
          errDiv.textContent = "This local guest chat could not be found.";
          chatBubblesHost.appendChild(errDiv);
          return;
        }
        if (localConv.title && chatThreadTitle) {
          chatThreadTitle.textContent = String(localConv.title);
        }
        const msgs = Array.isArray(localConv.messages) ? localConv.messages : [];
        viewingConversationData = {
          conversation: { id: localConv.id, title: localConv.title || fallbackTitle || "Guest Chat" },
          messages: msgs,
        };
        if (!msgs.length) {
          const empty = document.createElement("div");
          empty.className = "chat-empty";
          empty.textContent = "No messages in this conversation yet.";
          chatBubblesHost.appendChild(empty);
          return;
        }
        msgs.forEach((msg) => {
          const b = document.createElement("div");
          b.className = "chat-bubble " + (msg.role === "user" ? "user" : "assistant");
          const txt = document.createElement("div");
          renderRichTextInto(txt, String(msg.content || ""));
          const meta = document.createElement("div");
          meta.className = "chat-bubble-meta";
          meta.textContent = (msg.role === "user" ? "You" : "Olirm") + (msg.created_at ? " · " + formatShortTime(msg.created_at) : "");
          b.appendChild(txt);
          b.appendChild(meta);
          chatBubblesHost.appendChild(b);
        });
        chatBubblesHost.scrollTop = chatBubblesHost.scrollHeight;
        return;
      }
      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase || !isAuthenticated) return;
        const resp = await fetchWithTimeout(`${edgeBase}/api/chats/messages?conversation_id=${encodeURIComponent(convId)}`, {
          credentials: "include",
          headers: buildApiHeaders(false),
          cache: "no-store",
        }, 5000);
        if (resp.status === 401) { handleExpiredSession(); return; }
        if (!resp.ok) {
          chatBubblesHost.textContent = "";
          const errDiv = document.createElement("div");
          errDiv.className = "chat-empty";
          errDiv.textContent = "Could not load this conversation.";
          chatBubblesHost.appendChild(errDiv);
          return;
        }
        const data = await resp.json();
        if (data.conversation && data.conversation.title && chatThreadTitle) {
          chatThreadTitle.textContent = String(data.conversation.title);
        }
        const msgs = Array.isArray(data.messages) ? data.messages : [];
        viewingConversationData = {
          conversation: data.conversation || { id: convId, title: fallbackTitle || "Conversation" },
          messages: msgs,
        };
        chatBubblesHost.textContent = "";
        if (!msgs.length) {
          const empty = document.createElement("div");
          empty.className = "chat-empty";
          empty.textContent = "No messages in this conversation yet.";
          chatBubblesHost.appendChild(empty);
          return;
        }
        msgs.forEach((msg) => {
          const b = document.createElement("div");
          b.className = "chat-bubble " + (msg.role === "user" ? "user" : "assistant");
          const txt = document.createElement("div");
          renderRichTextInto(txt, String(msg.content || ""));
          const meta = document.createElement("div");
          meta.className = "chat-bubble-meta";
          meta.textContent = (msg.role === "user" ? "You" : "Olirm") + (msg.created_at ? " · " + formatShortTime(msg.created_at) : "");
          b.appendChild(txt);
          b.appendChild(meta);
          chatBubblesHost.appendChild(b);
        });
        chatBubblesHost.scrollTop = chatBubblesHost.scrollHeight;
      } catch (_) {
        chatBubblesHost.textContent = "";
        const errDiv = document.createElement("div");
        errDiv.className = "chat-empty";
        errDiv.textContent = "Could not load this conversation.";
        chatBubblesHost.appendChild(errDiv);
      }
    }

    let resourcesManifest = null;
    let resourcesLoading = false;
    let resourcesLoadFailed = false;
    let activeCampusId = null;
    let activeResourceFolder = null;

    function formatPdfSize(kb) {
      const n = Number(kb) || 0;
      if (n >= 1024) return (n / 1024).toFixed(1) + " MB";
      return n + " KB";
    }

    function createFolderSvgIcon() {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("width", "17"); svg.setAttribute("height", "17");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.9");
      svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z");
      svg.appendChild(path);
      return svg;
    }

    function createCampusSvgIcon() {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("width", "17"); svg.setAttribute("height", "17");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.8");
      svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6M9 10h.01M15 10h.01");
      svg.appendChild(path);
      return svg;
    }

    function appendInlineCodeRuns(targetEl, lineText) {
      const s = String(lineText || "");
      const inlineRe = /`([^`\n]+)`/g;
      let lastIdx = 0;
      let match;
      while ((match = inlineRe.exec(s)) !== null) {
        if (match.index > lastIdx) {
          targetEl.appendChild(document.createTextNode(s.slice(lastIdx, match.index)));
        }
        const codeEl = document.createElement("code");
        codeEl.className = "paper-inline-code";
        codeEl.textContent = match[1];
        targetEl.appendChild(codeEl);
        lastIdx = inlineRe.lastIndex;
      }
      if (lastIdx < s.length) {
        targetEl.appendChild(document.createTextNode(s.slice(lastIdx)));
      }
    }

    function copyTextSafe(text, btn) {
      const done = () => {
        if (!btn) return;
        btn.classList.add("is-copied");
        btn.textContent = "Copied ✓";
        setTimeout(() => {
          btn.classList.remove("is-copied");
          btn.textContent = "Copy";
        }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => {
          try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            done();
          } catch (_) {}
        });
      } else {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          done();
        } catch (_) {}
      }
    }

    function renderRichTextInto(container, rawText) {
      container.textContent = "";
      const text = String(rawText || "").replace(/\r\n/g, "\n");
      const fenceRe = /```([a-zA-Z0-9_+#.-]*)\n?([\s\S]*?)```/g;
      let lastIdx = 0;
      let match;
      while ((match = fenceRe.exec(text)) !== null) {
        if (match.index > lastIdx) {
          const before = text.slice(lastIdx, match.index);
          if (before.trim()) {
            const p = document.createElement("div");
            p.className = "paper-msg-text";
            appendInlineCodeRuns(p, before.trim());
            container.appendChild(p);
          }
        }
        const lang = (match[1] || "code").trim();
        const codeBody = String(match[2] || "").replace(/\n$/, "");
        const block = document.createElement("div");
        block.className = "paper-code-block";
        const head = document.createElement("div");
        head.className = "paper-code-head";
        const langEl = document.createElement("span");
        langEl.className = "paper-code-lang";
        langEl.textContent = lang;
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "paper-code-copy";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          copyTextSafe(codeBody, copyBtn);
        });
        head.appendChild(langEl);
        head.appendChild(copyBtn);
        const pre = document.createElement("pre");
        pre.className = "paper-code-pre";
        const codeEl = document.createElement("code");
        codeEl.textContent = codeBody;
        pre.appendChild(codeEl);
        block.appendChild(head);
        block.appendChild(pre);
        container.appendChild(block);
        lastIdx = fenceRe.lastIndex;
      }
      if (lastIdx < text.length) {
        const tail = text.slice(lastIdx).trim();
        if (tail) {
          const p = document.createElement("div");
          p.className = "paper-msg-text";
          appendInlineCodeRuns(p, tail);
          container.appendChild(p);
        }
      }
      if (!container.childNodes.length && text.trim()) {
        container.textContent = text;
      }
    }

    // Separate Floating Paper AI Assistant & Double-Click Quick-Ask Controller
    const resFolderAiBar = document.getElementById("resFolderAiBar");
    const resFolderAiChatBtn = document.getElementById("resFolderAiChatBtn");
    const resFolderAiMicBtn = document.getElementById("resFolderAiMicBtn");
    const paperQuickAskBox = document.getElementById("paperQuickAskBox");
    const paperQuickAskTitle = document.getElementById("paperQuickAskTitle");
    const paperQuickAskForm = document.getElementById("paperQuickAskForm");
    const paperQuickAskInput = document.getElementById("paperQuickAskInput");
    const paperQuickAskMicBtn = document.getElementById("paperQuickAskMicBtn");
    const paperQuickAskCloseBtn = document.getElementById("paperQuickAskCloseBtn");
    const paperAiBox = document.getElementById("paperAiBox");
    const paperAiContextPill = document.getElementById("paperAiContextPill");
    const paperAiSpeakToggle = document.getElementById("paperAiSpeakToggle");
    const paperAiSaveBtn = document.getElementById("paperAiSaveBtn");
    const paperAiCloseBtn = document.getElementById("paperAiCloseBtn");
    const paperAiMessages = document.getElementById("paperAiMessages");
    const paperAiStatus = document.getElementById("paperAiStatus");
    const paperAiForm = document.getElementById("paperAiForm");
    const paperAiInput = document.getElementById("paperAiInput");
    const paperAiMicBtn = document.getElementById("paperAiMicBtn");
    const paperAiSendBtn = document.getElementById("paperAiSendBtn");

    let paperQuickContext = { folderName: "", paperTitle: "", paperFile: "" };
    let paperAiContext = { folderName: "", paperTitle: "", paperFile: "" };
    let paperAiConversationId = "";
    let paperAiMessagesList = [];
    let paperAiBusy = false;
    let paperAiSpeakEnabled = false;
    let paperAiRecognition = null;
    let paperAiListening = false;
    let paperAiActiveMicBtn = null;

    function setPaperAiStatus(msg) {
      if (paperAiStatus) paperAiStatus.textContent = msg || "";
    }

    function stopPaperAiSpeechAndMic() {
      if (paperAiRecognition) {
        try { paperAiRecognition.stop(); } catch (_) {}
        paperAiRecognition = null;
      }
      paperAiListening = false;
      if (paperAiActiveMicBtn) {
        paperAiActiveMicBtn.classList.remove("is-listening");
        paperAiActiveMicBtn = null;
      }
      [resFolderAiMicBtn, paperQuickAskMicBtn, paperAiMicBtn].forEach((b) => {
        if (b) b.classList.remove("is-listening");
      });
      try {
        if (window.speechSynthesis) window.speechSynthesis.cancel();
      } catch (_) {}
    }

    function closePaperQuickAsk() {
      if (paperQuickAskBox) paperQuickAskBox.classList.add("hidden");
    }

    function closePaperAiBox() {
      stopPaperAiSpeechAndMic();
      if (paperAiBox) paperAiBox.classList.add("hidden");
    }

    function resetPaperAiState() {
      closePaperQuickAsk();
      closePaperAiBox();
      paperQuickContext = { folderName: "", paperTitle: "", paperFile: "" };
      paperAiContext = { folderName: "", paperTitle: "", paperFile: "" };
      paperAiConversationId = "";
      paperAiMessagesList = [];
      paperAiBusy = false;
      if (paperAiMessages) paperAiMessages.textContent = "";
      setPaperAiStatus("");
    }

    function appendPaperAiBubble(role, content, isError = false) {
      if (!paperAiMessages) return null;
      const b = document.createElement("div");
      b.className = "paper-msg " + (role === "user" ? "user" : "assistant") + (isError ? " error" : "");
      if (role === "assistant" && !isError) {
        renderRichTextInto(b, content);
      } else {
        b.textContent = String(content || "");
      }
      paperAiMessages.appendChild(b);
      paperAiMessages.scrollTop = paperAiMessages.scrollHeight;
      return b;
    }

    function speakPaperAiText(rawText) {
      if (!paperAiSpeakEnabled || !window.speechSynthesis) return;
      try {
        window.speechSynthesis.cancel();
        // Skip fenced code blocks so TTS reads the explanation cleanly
        const clean = String(rawText || "")
          .replace(/```[\s\S]*?```/g, " Code is shown in the chat box. ")
          .replace(/`([^`]+)`/g, "$1")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 600);
        if (!clean) return;
        const utter = new SpeechSynthesisUtterance(clean);
        utter.rate = 1.03;
        utter.pitch = 1.04;
        window.speechSynthesis.speak(utter);
      } catch (_) {}
    }

    function openPaperQuickAsk(fileItem, folderName) {
      stopPaperAiSpeechAndMic();
      paperQuickContext = {
        folderName: String(folderName || (activeResourceFolder && activeResourceFolder.name) || ""),
        paperTitle: String((fileItem && (fileItem.title || fileItem.file)) || "Selected Paper"),
        paperFile: String((fileItem && fileItem.file) || ""),
      };
      if (paperQuickAskTitle) paperQuickAskTitle.textContent = paperQuickContext.paperTitle;
      if (paperQuickAskInput) paperQuickAskInput.value = "";
      if (paperQuickAskBox) paperQuickAskBox.classList.remove("hidden");
      setTimeout(() => {
        try { if (paperQuickAskInput) paperQuickAskInput.focus(); } catch (_) {}
      }, 40);
    }

    function openPaperAiBox(ctx, resetIfChanged = true) {
      const nextCtx = {
        folderName: String((ctx && ctx.folderName) || ""),
        paperTitle: String((ctx && ctx.paperTitle) || ""),
        paperFile: String((ctx && ctx.paperFile) || ""),
      };
      const changed =
        nextCtx.folderName !== paperAiContext.folderName ||
        nextCtx.paperTitle !== paperAiContext.paperTitle ||
        nextCtx.paperFile !== paperAiContext.paperFile;
      paperAiContext = nextCtx;

      if (paperAiContextPill) {
        paperAiContextPill.textContent =
          nextCtx.paperTitle || nextCtx.folderName || "Course Documents Assistant";
      }
      if (resetIfChanged && changed) {
        paperAiConversationId = "";
        paperAiMessagesList = [];
        if (paperAiMessages) paperAiMessages.textContent = "";
        setPaperAiStatus("");
      }
      if (paperAiMessages && !paperAiMessages.childNodes.length) {
        const label = nextCtx.paperTitle
          ? `"${nextCtx.paperTitle}"`
          : nextCtx.folderName
          ? `"${nextCtx.folderName}"`
          : "your course documents";
        appendPaperAiBubble(
          "assistant",
          `Hi! Ask me anything about ${label} — I can answer questions, explain concepts, and help with any course document you upload.`
        );
      }
      if (paperAiBox) paperAiBox.classList.remove("hidden");
      setTimeout(() => {
        try { if (paperAiInput) paperAiInput.focus(); } catch (_) {}
      }, 40);
    }

    async function sendPaperAiQuestion(rawQuestion) {
      const question = String(rawQuestion || "").trim();
      if (!question || paperAiBusy) return;
      if (AUTH_REQUIRED && !isAuthenticated && !guestMode) {
        appendPaperAiBubble("assistant", "Please sign in or continue as guest to ask Olirm Paper AI.", true);
        return;
      }
      paperAiBusy = true;
      if (paperAiSendBtn) paperAiSendBtn.disabled = true;
      appendPaperAiBubble("user", question);
      const thinkingEl = appendPaperAiBubble("assistant", "Thinking...");
      setPaperAiStatus("Olirm is analyzing your question...");

      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase) throw new Error("Server unreachable right now.");
        const resp = await fetchWithTimeout(`${edgeBase}/api/papers/ask`, {
          method: "POST",
          credentials: guestMode ? "omit" : "include",
          headers: buildApiHeaders(true),
          body: JSON.stringify({
            conversation_id: paperAiConversationId,
            folder_name: paperAiContext.folderName,
            paper_title: paperAiContext.paperTitle,
            paper_file: paperAiContext.paperFile,
            question,
            history: paperAiMessagesList.slice(-8),
          }),
        }, 20000);
        if (resp.status === 401) {
          if (thinkingEl && thinkingEl.parentNode) thinkingEl.parentNode.removeChild(thinkingEl);
          if (guestMode) {
            appendPaperAiBubble("assistant", "Sign in to continue using Paper AI right now.", true);
            openGuestPrompt(
              "Sign in to continue with Paper AI",
              "Your current guest session is still intact. Sign in or create a free account to continue asking Paper AI."
            );
          } else {
            handleExpiredSession();
          }
          return;
        }
        const data = await resp.json().catch(() => ({}));
        if (resp.status === 429 && guestMode) {
          if (thinkingEl) {
            thinkingEl.classList.add("error");
            thinkingEl.textContent = data.error || "Guest Paper AI limit reached. Sign in for higher limits!";
          }
          setPaperAiStatus("Sign in for higher limits.");
          openGuestPrompt(
            "Guest Paper AI limit reached",
            data.error || "You've reached the guest Paper AI preview limit. Sign in or create a free account for higher daily limits and synced chat history."
          );
          return;
        }
        if (!resp.ok || !data.ok || !data.answer) {
          throw new Error(data.error || "Unable to get an answer right now.");
        }
        if (data.conversation_id) paperAiConversationId = String(data.conversation_id);
        paperAiMessagesList.push({ role: "user", content: question, created_at: Date.now() });
        paperAiMessagesList.push({ role: "assistant", content: String(data.answer), created_at: Date.now() + 1 });
        if (thinkingEl) {
          renderRichTextInto(thinkingEl, String(data.answer));
        } else {
          appendPaperAiBubble("assistant", String(data.answer));
        }
        if (paperAiMessages) paperAiMessages.scrollTop = paperAiMessages.scrollHeight;
        if (guestMode) {
          const isFirstTurn = paperAiMessagesList.length <= 2;
          const storedUserMsg = isFirstTurn && paperAiContext.paperTitle
            ? `[Paper: ${paperAiContext.paperTitle}]\n${question}`
            : isFirstTurn && paperAiContext.folderName
            ? `[Folder: ${paperAiContext.folderName}]\n${question}`
            : question;
          const savedLocal = appendGuestChatTurn(
            paperAiConversationId,
            data.title || ("Paper AI: " + (paperAiContext.paperTitle || paperAiContext.folderName || question)),
            storedUserMsg,
            String(data.answer)
          );
          if (savedLocal.conversation_id) paperAiConversationId = savedLocal.conversation_id;
          setPaperAiStatus("Saved locally on this device ✓");
        } else {
          setPaperAiStatus(data.saved ? "Saved to Chat History ✓" : "");
        }
        speakPaperAiText(data.answer);
      } catch (err) {
        if (thinkingEl) {
          thinkingEl.classList.add("error");
          thinkingEl.textContent = (err && err.message) || "Could not reach Olirm Paper AI.";
        }
        setPaperAiStatus("Please try again.");
      } finally {
        paperAiBusy = false;
        if (paperAiSendBtn) paperAiSendBtn.disabled = false;
      }
    }

    function togglePaperAiMic(targetInputEl, triggerBtn, onFinalText) {
      if (paperAiListening) {
        stopPaperAiSpeechAndMic();
        setPaperAiStatus("");
        return;
      }
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        setPaperAiStatus("Voice dictation isn't supported in this browser — type your question below.");
        return;
      }
      try {
        const rec = new SR();
        rec.lang = "en-US";
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        paperAiRecognition = rec;
        paperAiListening = true;
        paperAiActiveMicBtn = triggerBtn || null;
        if (paperAiActiveMicBtn) paperAiActiveMicBtn.classList.add("is-listening");
        setPaperAiStatus("Listening... speak your question");
        let finalTranscript = "";
        rec.onresult = (ev) => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const t = ev.results[i][0] ? ev.results[i][0].transcript : "";
            if (ev.results[i].isFinal) finalTranscript += t;
            else interim += t;
          }
          const combined = (finalTranscript + interim).trim();
          if (targetInputEl && combined) targetInputEl.value = combined;
        };
        rec.onerror = () => {
          setPaperAiStatus("Could not hear microphone. Please try again.");
        };
        rec.onend = () => {
          const textOut = (finalTranscript || (targetInputEl && targetInputEl.value) || "").trim();
          stopPaperAiSpeechAndMic();
          if (textOut && typeof onFinalText === "function") {
            setPaperAiStatus("");
            onFinalText(textOut);
          } else {
            setPaperAiStatus("");
          }
        };
        rec.start();
      } catch (_) {
        stopPaperAiSpeechAndMic();
        setPaperAiStatus("Unable to start voice mic right now.");
      }
    }

    if (resFolderAiBar) resFolderAiBar.addEventListener("click", (e) => e.stopPropagation());
    if (paperQuickAskBox) paperQuickAskBox.addEventListener("click", (e) => e.stopPropagation());
    if (paperAiBox) paperAiBox.addEventListener("click", (e) => e.stopPropagation());

    if (resFolderAiChatBtn) {
      resFolderAiChatBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closePaperQuickAsk();
        openPaperAiBox({
          folderName: currentResourceContextName(),
          paperTitle: "",
          paperFile: "",
        }, true);
      });
    }
    if (resFolderAiMicBtn) {
      resFolderAiMicBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closePaperQuickAsk();
        openPaperAiBox({
          folderName: currentResourceContextName(),
          paperTitle: "",
          paperFile: "",
        }, true);
        togglePaperAiMic(paperAiInput, paperAiMicBtn, (spoken) => {
          if (paperAiInput) paperAiInput.value = "";
          sendPaperAiQuestion(spoken);
        });
      });
    }
    if (paperQuickAskCloseBtn) {
      paperQuickAskCloseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        stopPaperAiSpeechAndMic();
        closePaperQuickAsk();
      });
    }
    if (paperQuickAskMicBtn) {
      paperQuickAskMicBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePaperAiMic(paperQuickAskInput, paperQuickAskMicBtn, (spoken) => {
          const ctx = { ...paperQuickContext };
          closePaperQuickAsk();
          openPaperAiBox(ctx, true);
          sendPaperAiQuestion(spoken);
        });
      });
    }
    if (paperQuickAskForm) {
      paperQuickAskForm.addEventListener("submit", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const q = (paperQuickAskInput && paperQuickAskInput.value || "").trim();
        if (!q) return;
        const ctx = { ...paperQuickContext };
        closePaperQuickAsk();
        openPaperAiBox(ctx, true);
        sendPaperAiQuestion(q);
      });
    }
    if (paperAiCloseBtn) {
      paperAiCloseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closePaperAiBox();
      });
    }
    if (paperAiSpeakToggle) {
      paperAiSpeakToggle.addEventListener("click", (e) => {
        e.stopPropagation();
        paperAiSpeakEnabled = !paperAiSpeakEnabled;
        paperAiSpeakToggle.classList.toggle("is-active", paperAiSpeakEnabled);
        paperAiSpeakToggle.textContent = paperAiSpeakEnabled ? "Voice On" : "Voice";
        if (!paperAiSpeakEnabled) {
          try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
        }
      });
    }
    if (paperAiSaveBtn) {
      paperAiSaveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!paperAiMessagesList.length) {
          setPaperAiStatus("Ask a question first before saving.");
          return;
        }
        const conv = {
          title: "Paper AI - " + (paperAiContext.paperTitle || paperAiContext.folderName || "Session"),
        };
        const text = formatChatTranscriptText(conv, paperAiMessagesList);
        const dateStamp = new Date().toISOString().slice(0, 10);
        triggerTextFileDownload(`olirm-paper-ai-${slugifyChatFilename(conv.title)}-${dateStamp}.txt`, text);
        paperAiSaveBtn.classList.add("is-saved");
        paperAiSaveBtn.textContent = "Saved ✓";
        setTimeout(() => {
          paperAiSaveBtn.classList.remove("is-saved");
          paperAiSaveBtn.textContent = "Save";
        }, 1600);
      });
    }
    if (paperAiMicBtn) {
      paperAiMicBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePaperAiMic(paperAiInput, paperAiMicBtn, (spoken) => {
          if (paperAiInput) paperAiInput.value = "";
          sendPaperAiQuestion(spoken);
        });
      });
    }
    if (paperAiInput) {
      paperAiInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const q = (paperAiInput.value || "").trim();
          if (!q) return;
          paperAiInput.value = "";
          sendPaperAiQuestion(q);
        }
      });
    }
    if (paperAiForm) {
      paperAiForm.addEventListener("submit", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const q = (paperAiInput && paperAiInput.value || "").trim();
        if (!q) return;
        if (paperAiInput) paperAiInput.value = "";
        sendPaperAiQuestion(q);
      });
    }

    const VALID_PAPER_CATEGORIES = new Set(["mid", "final", "quiz", "lab", "solution", "book", "other"]);

    function resSectionLabel(type = resTypeFilter) {
      if (type === "mid") return "mid papers";
      if (type === "final") return "final papers";
      if (type === "quiz") return "quizzes";
      if (type === "lab") return "lab papers";
      if (type === "solution") return "solutions";
      if (type === "book") return "books";
      if (type === "other") return "other papers";
      return "past papers";
    }

    function resSectionTitle(type = resTypeFilter) {
      if (type === "mid") return "Mid Papers";
      if (type === "final") return "Final Papers";
      if (type === "quiz") return "Quizzes";
      if (type === "lab") return "Lab Papers";
      if (type === "solution") return "Solutions";
      if (type === "book") return "Books";
      if (type === "other") return "Other Papers";
      return "";
    }

    function classifyPaperCategory(fileItem) {
      if (!fileItem) return "other";
      const explicit = String(fileItem.category || "").toLowerCase();
      if (VALID_PAPER_CATEGORIES.has(explicit)) return explicit;
      const raw = `${fileItem.title || ""} ${fileItem.file || ""}`;
      const cleanedForSol = raw.replace(/\b(without\s+answer\s*sheet|without\s+answersheet|without\s+sol(?:ution)?s?|unsolved|no\s+sol(?:ution)?s?)\b/gi, " ");
      if (/(?:^|[^a-z])(sol|sols|solution|solutions|solved|answer[\s_-]*key|answers?heet|key)(?:$|[^a-z])/i.test(cleanedForSol)) return "solution";
      if (/(?:^|[^a-z])(lab|labs)(?:$|\d|[^a-z])/i.test(raw)) return "lab";
      if (/(?:^|[^a-z])(quiz|quizzes)(?:$|\d|[^a-z])/i.test(raw)) return "quiz";
      if (/(?:^|[^a-z])(mid|mids|midterm|midterms|sessional|sessionals|s[12])(?:$|\d|[^a-z])/i.test(raw)) return "mid";
      if (/(?:final|finals)/i.test(raw)) return "final";
      if (/(?:^|[^a-z])(book|books|textbook|textbooks|handbook)(?:$|[^a-z])/i.test(raw)) return "book";
      return "other";
    }

    function matchesResourceFilters(fileItem) {
      if (!fileItem) return false;
      if (resTypeFilter !== "all") {
        return classifyPaperCategory(fileItem) === resTypeFilter;
      }
      return true;
    }

    function updateBookmarkBulkBar() {
      const bar = document.getElementById("bmBulkBar");
      const cnt = document.getElementById("bmBulkCount");
      const toggleBtn = document.getElementById("bmBulkToggleBtn");
      if (toggleBtn) {
        toggleBtn.classList.toggle("hidden", resViewTab !== "bookmarked");
        toggleBtn.classList.toggle("is-active", bmBulkMode && resViewTab === "bookmarked");
      }
      if (bar) bar.classList.toggle("hidden", !(bmBulkMode && resViewTab === "bookmarked"));
      if (cnt) cnt.textContent = `${selectedBookmarkKeys.size} selected`;
    }

    function buildPdfCard(fileItem, folderLabel, allowBulkCheck = false) {
      const card = document.createElement("div"); card.className = "res-file-card";
      card.title = "Double-click to ask Olirm AI about this paper";
      const bookmarkKey = getPaperBookmarkKey(fileItem, folderLabel);
      if (allowBulkCheck && bmBulkMode) {
        card.classList.add("is-bulk");
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.className = "bulk-check";
        chk.checked = selectedBookmarkKeys.has(bookmarkKey);
        chk.setAttribute("aria-label", `Select ${fileItem.title || fileItem.file || "paper"}`);
        chk.addEventListener("change", (ev) => {
          ev.stopPropagation();
          if (chk.checked) selectedBookmarkKeys.add(bookmarkKey);
          else selectedBookmarkKeys.delete(bookmarkKey);
          updateBookmarkBulkBar();
        });
        card.appendChild(chk);
      }
      const title = document.createElement("div"); title.className = "res-file-title";
      title.textContent = String(fileItem.title || fileItem.file || "PDF"); card.appendChild(title);
      const meta = document.createElement("div"); meta.className = "res-file-meta";
      const info = document.createElement("span"); info.className = "res-file-info";
      info.textContent = (folderLabel ? folderLabel + " · " : "") + formatPdfSize(fileItem.size_kb); meta.appendChild(info);
      const actions = document.createElement("div"); actions.className = "res-actions";
      const href = String(fileItem.path || "");
      const bmBtn = document.createElement("button");
      bmBtn.type = "button";
      const alreadyBm = isPaperBookmarked(bookmarkKey);
      bmBtn.className = "res-bookmark-btn" + (alreadyBm ? " is-bookmarked" : "");
      bmBtn.textContent = alreadyBm ? "★" : "☆";
      bmBtn.title = alreadyBm ? "Remove bookmark" : "Bookmark paper locally";
      bmBtn.setAttribute("aria-label", alreadyBm ? "Remove bookmark" : "Bookmark paper");
      bmBtn.setAttribute("aria-pressed", alreadyBm ? "true" : "false");
      bmBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const nowBm = togglePaperBookmark(fileItem, folderLabel || currentResourceContextName());
        bmBtn.classList.toggle("is-bookmarked", nowBm);
        bmBtn.textContent = nowBm ? "★" : "☆";
        bmBtn.title = nowBm ? "Remove bookmark" : "Bookmark paper locally";
        bmBtn.setAttribute("aria-label", nowBm ? "Remove bookmark" : "Bookmark paper");
        bmBtn.setAttribute("aria-pressed", nowBm ? "true" : "false");
        if (resViewTab === "bookmarked") renderResources();
      });
      const openLink = document.createElement("a"); openLink.className = "res-btn res-btn-primary";
      openLink.href = href; openLink.target = "_blank"; openLink.rel = "noopener"; openLink.textContent = "Open";
      const dlLink = document.createElement("a"); dlLink.className = "res-btn";
      dlLink.href = href; dlLink.setAttribute("download", String(fileItem.file || "document.pdf")); dlLink.textContent = "Save";
      actions.appendChild(bmBtn); actions.appendChild(openLink); actions.appendChild(dlLink); meta.appendChild(actions); card.appendChild(meta);
      card.addEventListener("dblclick", (e) => {
        if (e.target && e.target.closest("a, button")) return;
        e.stopPropagation();
        openPaperQuickAsk(fileItem, folderLabel || currentResourceContextName());
      });
      return card;
    }

    function getResourceCampus(campusId = activeCampusId) {
      const campuses = resourcesManifest && Array.isArray(resourcesManifest.campuses) ? resourcesManifest.campuses : [];
      return campuses.find((campus) => campus.id === campusId) || null;
    }

    function resourceFilesForCampus(folder, campusId = activeCampusId) {
      const files = folder && Array.isArray(folder.files) ? folder.files : [];
      if (!campusId) return files;
      return files.filter((fileItem) => {
        const ids = Array.isArray(fileItem.campuses)
          ? fileItem.campuses
          : [fileItem.campus || fileItem.campus_id].filter(Boolean);
        return ids.includes(campusId);
      });
    }

    function countCampusPapers(campusId) {
      const folders = resourcesManifest && Array.isArray(resourcesManifest.folders) ? resourcesManifest.folders : [];
      return folders.reduce(
        (count, folder) => count + resourceFilesForCampus(folder, campusId).filter((f) => matchesResourceFilters(f)).length,
        0
      );
    }

    function currentResourceContextName(folder = activeResourceFolder) {
      if (resTypeFilter === "book") {
        return (folder && folder.name) || "Books";
      }
      const campus = getResourceCampus();
      return [campus && campus.name, folder && folder.name].filter(Boolean).join(" / ") || "Past Papers";
    }

    function updateResourceLocationUi() {
      if (!resCampusHead) return;
      const isBooksMode = resTypeFilter === "book";
      const secTitle = resSectionTitle(resTypeFilter);
      const campus = getResourceCampus();
      let badge = "Opened";
      let title = "All Campuses";
      if (resViewTab === "bookmarked") {
        badge = "Opened";
        title = secTitle ? `Bookmarked · ${secTitle}` : "Bookmarked Papers";
      } else if (!resourcesManifest || !Array.isArray(resourcesManifest.folders)) {
        badge = "Opened";
        title = resourcesLoading ? "Loading Library..." : "Past Papers Library";
      } else if (activeResourceFolder) {
        const fname = String(activeResourceFolder.name || "Folder");
        badge = "Opened Folder";
        if (isBooksMode) {
          title = `${fname} · Books`;
        } else {
          title = [fname, campus && campus.name, secTitle].filter(Boolean).join(" · ");
        }
        if (resFolderTitle) {
          resFolderTitle.textContent = secTitle ? `${fname} · ${secTitle}` : fname;
          resFolderTitle.title = title;
        }
        if (resBackBtn) resBackBtn.textContent = isBooksMode ? "\u2190 All Books" : "\u2190 Courses";
        if (resCampusHomeBtn) resCampusHomeBtn.classList.toggle("hidden", isBooksMode);
      } else if (isBooksMode) {
        badge = "Opened";
        title = "Books · All Campuses";
      } else if (campus) {
        badge = "Opened";
        title = secTitle ? `${campus.name} · ${secTitle}` : `${campus.name} · Courses`;
      } else {
        badge = "Opened";
        title = secTitle ? `All Campuses · ${secTitle}` : "All Campuses";
      }
      resCampusHead.classList.remove("hidden");
      if (resOpenBadge) resOpenBadge.textContent = badge;
      if (resCampusTitle) resCampusTitle.textContent = title;
    }

    function appendResourceCard(container, name, subtitle, count, onClick, iconType = "folder") {
      const card = document.createElement("button");
      card.type = "button"; card.className = "res-folder-card";
      card.setAttribute("aria-label", `${name}, ${count} past papers`);
      const iconWrap = document.createElement("span"); iconWrap.className = "res-folder-icon";
      iconWrap.appendChild(iconType === "campus" ? createCampusSvgIcon() : createFolderSvgIcon());
      card.appendChild(iconWrap);
      const meta = document.createElement("span"); meta.className = "res-folder-meta";
      const nm = document.createElement("span"); nm.className = "res-folder-name"; nm.textContent = name;
      const sub = document.createElement("span"); sub.className = "res-folder-sub"; sub.textContent = subtitle;
      meta.appendChild(nm); meta.appendChild(sub); card.appendChild(meta);
      const pill = document.createElement("span"); pill.className = "res-count-pill"; pill.textContent = String(count); card.appendChild(pill);
      const chev = document.createElement("span"); chev.className = "res-chev"; chev.setAttribute("aria-hidden", "true"); chev.textContent = "\u203A"; card.appendChild(chev);
      card.addEventListener("click", onClick);
      container.appendChild(card);
    }

    function appendResourceEmpty(container, message) {
      const empty = document.createElement("div"); empty.className = "chat-empty";
      empty.textContent = message; container.appendChild(empty);
    }

    function showResourceFolders() { activeResourceFolder = null; renderResources(); }
    function showResourceCampuses() { activeCampusId = null; activeResourceFolder = null; renderResources(); }
    function openResourceCampus(campus) {
      activeCampusId = campus.id;
      activeResourceFolder = null;
      renderResources();
    }
    function openResourceFolder(folder) {
      activeResourceFolder = folder;
      if (resFolderTitle) resFolderTitle.textContent = currentResourceContextName(folder);
      if (resBackBtn) resBackBtn.textContent = "\u2190 Courses";
      renderResources();
    }

    function setResourceViewTab(tab) {
      resViewTab = tab === "bookmarked" ? "bookmarked" : "all";
      if (resTabAllBtn) {
        resTabAllBtn.classList.toggle("is-active", resViewTab === "all");
        resTabAllBtn.setAttribute("aria-selected", resViewTab === "all" ? "true" : "false");
      }
      if (resTabSavedBtn) {
        resTabSavedBtn.classList.toggle("is-active", resViewTab === "bookmarked");
        resTabSavedBtn.setAttribute("aria-selected", resViewTab === "bookmarked" ? "true" : "false");
      }
      renderResources();
    }

    function renderResources() {
      if (!resFolderView || !resFilesHost) return;
      updateBookmarkCountUi();
      updateBookmarkBulkBar();
      updateResourceLocationUi();
      if (resViewTab === "bookmarked") {
        resFilesView.classList.add("hidden");
        resFolderView.classList.remove("hidden");
        resFolderView.textContent = "";
        resFolderView.scrollTop = 0;
        if (resSearchInput) {
          resSearchInput.placeholder = "Filter bookmarked papers...";
          resSearchInput.setAttribute("aria-label", "Filter bookmarked papers");
        }
        const q = (resSearchInput && resSearchInput.value || "").trim().toLowerCase();
        const saved = loadBookmarkedPapers().filter((b) => {
          if (!matchesResourceFilters(b)) return false;
          if (!q) return true;
          const hay = (String(b.title || "") + " " + String(b.file || "") + " " + String(b.folderLabel || "")).toLowerCase();
          return hay.includes(q);
        });
        if (!saved.length) {
          appendResourceEmpty(
            resFolderView,
            q || resTypeFilter !== "all"
              ? "No bookmarked papers match that filter."
              : "No bookmarked papers yet. Tap ☆ on any past paper to save it locally here."
          );
          return;
        }
        const frag = document.createDocumentFragment();
        const hint = document.createElement("div");
        hint.className = "res-folder-hint";
        hint.textContent = "Double-click any bookmarked paper to ask Olirm AI about it.";
        frag.appendChild(hint);
        for (const item of saved) {
          frag.appendChild(buildPdfCard(item, item.folderLabel || "", true));
        }
        resFolderView.appendChild(frag);
        return;
      }
      if (!resourcesManifest || !Array.isArray(resourcesManifest.folders)) {
        resFolderView.textContent = "";
        if (resourcesLoading) {
          appendResourceEmpty(resFolderView, "Loading past papers...");
        } else if (resourcesLoadFailed) {
          appendResourceEmpty(resFolderView, "Could not load past papers right now.");
          const retryWrap = document.createElement("div");
          retryWrap.style.textAlign = "center";
          retryWrap.style.marginTop = "12px";
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "res-btn res-btn-primary";
          retryBtn.textContent = "Retry";
          retryBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            loadResourcesManifest();
          });
          retryWrap.appendChild(retryBtn);
          resFolderView.appendChild(retryWrap);
        } else {
          appendResourceEmpty(resFolderView, "No PDF library available yet.");
        }
        return;
      }
      const campuses = Array.isArray(resourcesManifest.campuses) ? resourcesManifest.campuses : [];
      const campus = getResourceCampus();
      const isBooksMode = resTypeFilter === "book";
      if (resSearchInput) {
        if (isBooksMode) {
          resSearchInput.placeholder = "Filter books...";
          resSearchInput.setAttribute("aria-label", "Filter books");
        } else {
          resSearchInput.placeholder = activeCampusId ? "Filter courses & PDFs..." : "Filter campuses...";
          resSearchInput.setAttribute("aria-label", activeCampusId ? "Filter courses and PDFs in this campus" : "Filter campuses");
        }
      }
      const q = (resSearchInput && resSearchInput.value || "").trim().toLowerCase();
      const sectionLabel = resSectionLabel(resTypeFilter);
      const hasPaperFilter = resTypeFilter !== "all";
      if (activeResourceFolder) {
        resFolderView.classList.add("hidden"); resFilesView.classList.remove("hidden"); resFilesHost.textContent = "";
        resFilesHost.scrollTop = 0;
        const fname = String(activeResourceFolder.name || "");
        const folderMatch = !q || (fname + " " + String(activeResourceFolder.subtitle || "")).toLowerCase().includes(q);
        const baseFiles = isBooksMode
          ? (Array.isArray(activeResourceFolder.files) ? activeResourceFolder.files : [])
          : resourceFilesForCampus(activeResourceFolder);
        const files = baseFiles.filter((f) => {
          if (!matchesResourceFilters(f)) return false;
          if (!q || folderMatch) return true;
          const hay = (String(f.title || "") + " " + String(f.file || "")).toLowerCase();
          return hay.includes(q);
        });
        const frag = document.createDocumentFragment();
        if (!files.length) {
          appendResourceEmpty(
            frag,
            q || hasPaperFilter
              ? `No ${sectionLabel} in this course match your filter.`
              : "No past papers are available in this course for this campus."
          );
        }
        for (const f of files) frag.appendChild(buildPdfCard(f, ""));
        resFilesHost.appendChild(frag);
        return;
      }
      if (q) {
        resFolderView.classList.remove("hidden"); resFilesView.classList.add("hidden"); resFolderView.textContent = "";
        resFolderView.scrollTop = 0;
        const frag = document.createDocumentFragment();
        let matches = 0;
        if (isBooksMode) {
          for (const folder of resourcesManifest.folders) {
            const fname = String(folder.name || "");
            const folderMatch = (fname + " " + String(folder.subtitle || "")).toLowerCase().includes(q);
            const candidateFiles = Array.isArray(folder.files) ? folder.files : [];
            for (const f of candidateFiles) {
              if (!matchesResourceFilters(f)) continue;
              const hay = (String(f.title || "") + " " + String(f.file || "")).toLowerCase();
              if (folderMatch || hay.includes(q)) {
                frag.appendChild(buildPdfCard(f, fname));
                matches += 1;
              }
            }
          }
          if (!matches) appendResourceEmpty(frag, "No books match that filter.");
          resFolderView.appendChild(frag);
          return;
        }
        if (!activeCampusId && !hasPaperFilter) {
          for (const campusOption of campuses) {
            if (!String(campusOption.name || "").toLowerCase().includes(q)) continue;
            const count = countCampusPapers(campusOption.id);
            appendResourceCard(frag, campusOption.name, count ? `${count} ${sectionLabel}` : `No ${sectionLabel} added yet`, count, () => openResourceCampus(campusOption), "campus");
            matches += 1;
          }
        }
        if (activeCampusId) {
          const campusBack = document.createElement("button");
          campusBack.type = "button"; campusBack.className = "chat-back-btn res-campus-back-inline";
          campusBack.textContent = "\u2190 Back to campuses";
          campusBack.addEventListener("click", showResourceCampuses);
          frag.appendChild(campusBack);
        }
        const campusNameById = new Map(campuses.map((c) => [c.id, c.name]));
        if (activeCampusId || hasPaperFilter) {
          for (const folder of resourcesManifest.folders) {
            const fname = String(folder.name || "");
            const folderMatch = (fname + " " + String(folder.subtitle || "")).toLowerCase().includes(q);
            const candidateFiles = activeCampusId ? resourceFilesForCampus(folder) : (Array.isArray(folder.files) ? folder.files : []);
            for (const f of candidateFiles) {
              if (!matchesResourceFilters(f)) continue;
              const hay = (String(f.title || "") + " " + String(f.file || "")).toLowerCase();
              if (folderMatch || hay.includes(q)) {
                let label = fname;
                if (!activeCampusId) {
                  const ids = Array.isArray(f.campuses) ? f.campuses : [f.campus || f.campus_id].filter(Boolean);
                  const cLabel = ids.map((id) => campusNameById.get(id) || id).filter(Boolean).join(", ");
                  if (cLabel) label = `${cLabel} / ${fname}`;
                }
                frag.appendChild(buildPdfCard(f, label));
                matches += 1;
              }
            }
          }
        }
        if (!matches) {
          appendResourceEmpty(
            frag,
            activeCampusId
              ? `No courses or ${sectionLabel} match that filter in this campus.`
              : (hasPaperFilter ? `No ${sectionLabel} match that filter.` : "No campuses match that filter.")
          );
        }
        resFolderView.appendChild(frag);
        return;
      }
      resFilesView.classList.add("hidden"); resFolderView.classList.remove("hidden"); resFolderView.textContent = "";
      resFolderView.scrollTop = 0;
      const frag = document.createDocumentFragment();
      if (isBooksMode) {
        const hint = document.createElement("div"); hint.className = "res-folder-hint";
        hint.textContent = "All campuses included · Free open-access textbooks. Double-click any book to ask Olirm AI.";
        frag.appendChild(hint);
        let bookCount = 0;
        for (const folder of resourcesManifest.folders) {
          const fname = String(folder.name || "Books");
          const files = (Array.isArray(folder.files) ? folder.files : []).filter((f) => matchesResourceFilters(f));
          for (const f of files) {
            frag.appendChild(buildPdfCard(f, fname));
            bookCount += 1;
          }
        }
        if (!bookCount) appendResourceEmpty(frag, "No books are available yet.");
        resFolderView.appendChild(frag);
        return;
      }
      if (!activeCampusId) {
        const hint = document.createElement("div"); hint.className = "res-folder-hint";
        hint.textContent = hasPaperFilter
          ? `Choose a campus to browse its ${sectionLabel}.`
          : "Choose a campus to browse its course folders and past papers.";
        frag.appendChild(hint);
        for (const campusOption of campuses) {
          const count = countCampusPapers(campusOption.id);
          appendResourceCard(
            frag,
            campusOption.name,
            count ? `${count} ${sectionLabel}` : `No ${sectionLabel} added yet`,
            count,
            () => openResourceCampus(campusOption),
            "campus"
          );
        }
        if (!campuses.length) appendResourceEmpty(frag, "No campus folders are available yet.");
        resFolderView.appendChild(frag);
        return;
      }
      const campusBack = document.createElement("button");
      campusBack.type = "button"; campusBack.className = "chat-back-btn res-campus-back-inline";
      campusBack.textContent = "\u2190 Back to campuses";
      campusBack.addEventListener("click", showResourceCampuses);
      frag.appendChild(campusBack);
      const hint = document.createElement("div"); hint.className = "res-folder-hint";
      hint.textContent = `Choose a course to see its ${sectionLabel} from ${campus ? campus.name : "this campus"}.`;
      frag.appendChild(hint);
      let courseCount = 0;
      for (const folder of resourcesManifest.folders) {
        const files = resourceFilesForCampus(folder).filter((f) => matchesResourceFilters(f));
        if (!files.length) continue;
        courseCount += 1;
        appendResourceCard(frag, String(folder.name || "Folder"), String(folder.subtitle || "Past Papers"), files.length, () => openResourceFolder(folder));
      }
      if (!courseCount) appendResourceEmpty(frag, `No ${sectionLabel} are currently available for ${campus ? campus.name : "this campus"}.`);
      resFolderView.appendChild(frag);
    }

    async function loadResourcesManifest() {
      if (resourcesManifest || resourcesLoading) { renderResources(); return; }
      resourcesLoading = true;
      resourcesLoadFailed = false;
      renderResources();
      const rawCandidates = ["./resources/manifest.json", "/resources/manifest.json"];
      const candidates = [];
      const seenUrls = new Set();
      for (const c of rawCandidates) {
        let resolved = c;
        try { resolved = new URL(c, location.href).href; } catch (_) {}
        if (!seenUrls.has(resolved)) {
          seenUrls.add(resolved);
          candidates.push(c);
        }
      }
      const delays = [0, 400, 1000];
      try {
        for (let attempt = 0; attempt < delays.length; attempt++) {
          if (delays[attempt] > 0) {
            await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
          }
          for (const url of candidates) {
            let timer = null;
            try {
              const ctrl = typeof AbortController === "function" ? new AbortController() : null;
              if (ctrl) timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 15000);
              const resp = await fetch(url, {
                cache: attempt === 0 ? "default" : "reload",
                ...(ctrl ? { signal: ctrl.signal } : {}),
              });
              if (!resp || !resp.ok) continue;
              const ct = String((resp.headers && resp.headers.get("content-type")) || "").toLowerCase();
              if (ct.includes("text/html")) continue;
              const data = await resp.json();
              if (data && Array.isArray(data.folders) && data.folders.length > 0) {
                resourcesManifest = data;
                break;
              }
            } catch (_) {
              // retry next candidate / backoff
            } finally {
              if (timer) clearTimeout(timer);
            }
          }
          if (resourcesManifest) break;
        }
      } finally {
        resourcesLoadFailed = !(resourcesManifest && Array.isArray(resourcesManifest.folders));
        resourcesLoading = false;
        if (activePanelName === "resources" && !activeResourceFolder && resourcesManifest && Array.isArray(resourcesManifest.folders)) {
          try {
            const rawHash = String(location.hash || "").replace(/^#/, "");
            const params = new URLSearchParams(rawHash);
            const course = params.get("course") || "";
            if (course) {
              const match = resourcesManifest.folders.find((f) => String(f.name || "") === course);
              if (match) activeResourceFolder = match;
            }
          } catch (_) {}
        }
        renderResources();
        if (typeof syncDeepLinkHash === "function") syncDeepLinkHash();
      }
    }

    function setRailActive(panelName) {
      const map = {
        chats: railHistoryBtn,
        resources: railResourcesBtn,
        design: railDesignBtn,
        voice: railVoiceBtn,
        mode: railModeBtn,
        account: railLogoutBtn,
      };
      [railResourcesBtn, railDesignBtn, railVoiceBtn, railHistoryBtn, railModeBtn, railLogoutBtn].forEach((b) => {
        if (b) b.classList.remove("active");
      });
      const activeBtn = map[panelName];
      if (activeBtn) activeBtn.classList.add("active");
    }

    function isDrawerOpen() {
      return Boolean(accountPopover && !accountPopover.classList.contains("hidden"));
    }

    function openRailPanel(panelName, focusSearch = false) {
      if (!accountPopover) return;
      if (activePanelName === panelName && !accountPopover.classList.contains("hidden") && !focusSearch) {
        toggleAccountPopover(false);
        return;
      }
      activePanelName = panelName;
      accountPopover.classList.toggle("is-resources-panel", panelName === "resources");
      const titles = {
        chats: "CHAT HISTORY",
        resources: "PAST PAPERS & PDFS",
        design: "DESIGN",
        voice: "VOICE & SETTINGS",
        mode: "CALL MODE",
        account: "ACCOUNT & DEVICES",
      };
      if (drawerPanelTitle) drawerPanelTitle.textContent = titles[panelName] || "MENU";
      const isChat = panelName === "chats";
      if (panelChats) panelChats.classList.toggle("hidden", !isChat);
      if (panelResources) panelResources.classList.toggle("hidden", panelName !== "resources");
      if (panelDesign) panelDesign.classList.toggle("hidden", panelName !== "design");
      if (panelVoice) panelVoice.classList.toggle("hidden", panelName !== "voice");
      if (panelMode) panelMode.classList.toggle("hidden", panelName !== "mode");
      if (panelAccount) panelAccount.classList.toggle("hidden", panelName !== "account");

      accountPopover.classList.remove("hidden");
      if (drawerBackdrop) drawerBackdrop.classList.remove("hidden");
      setRailActive(panelName);

      if (panelName === "voice") {
        refreshPickerChips();
      } else if (panelName === "mode") {
        refreshPickerChips();
      } else if (panelName === "account") {
        if (drawerAuthActions) drawerAuthActions.classList.toggle("hidden", guestMode || !AUTH_REQUIRED);
        if (drawerGuestActions) drawerGuestActions.classList.toggle("hidden", !guestMode);
        if (!guestMode && typeof renderAccountProfile === "function") renderAccountProfile(true);
        if (!guestMode && typeof loadActiveDevices === "function") loadActiveDevices();
        if (!guestMode && typeof syncAdmin2faVisibility === "function") syncAdmin2faVisibility();
        if (!guestMode && typeof loadAdmin2faStatus === "function") loadAdmin2faStatus();
      } else if (panelName === "resources") {
        loadResourcesManifest();
      } else if (isChat) {
        showChatListMode();
        const q = (chatSearchInput && chatSearchInput.value || "").trim();
        loadChatConversations(q);
        if (focusSearch && chatSearchInput) {
          setTimeout(() => { try { chatSearchInput.focus(); } catch (_) {} }, 60);
        }
      }
      if (typeof syncDeepLinkHash === "function") syncDeepLinkHash();
    }

    function toggleAccountPopover(forceOpen) {
      if (!accountPopover) return;
      const open = typeof forceOpen === "boolean"
        ? forceOpen
        : accountPopover.classList.contains("hidden");
      if (!open) {
        accountPopover.classList.add("hidden");
        accountPopover.classList.remove("is-resources-panel");
        if (drawerBackdrop) drawerBackdrop.classList.add("hidden");
        activePanelName = "";
        setRailActive("");
        if (String(location.hash || "").startsWith("#screen=")) {
          try {
            history.replaceState(null, "", location.pathname + location.search);
          } catch (_) {}
        }
        return;
      }
      openRailPanel(activePanelName || "chats", false);
    }

    if (railResourcesBtn) railResourcesBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("resources", false); });
    if (resTabAllBtn) resTabAllBtn.addEventListener("click", (e) => { e.stopPropagation(); setResourceViewTab("all"); });
    if (resTabSavedBtn) resTabSavedBtn.addEventListener("click", (e) => { e.stopPropagation(); setResourceViewTab("bookmarked"); });
    if (resBackBtn) resBackBtn.addEventListener("click", () => showResourceFolders());
    if (resCampusHomeBtn) resCampusHomeBtn.addEventListener("click", () => showResourceCampuses());
    let resSearchTimer = null;
    if (resSearchInput) {
      resSearchInput.addEventListener("input", () => {
        if (resSearchTimer) clearTimeout(resSearchTimer);
        resSearchTimer = setTimeout(() => {
          resSearchTimer = null;
          renderResources();
        }, 90);
      });
    }
    if (railDesignBtn) railDesignBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("design", false); });
    if (railVoiceBtn) railVoiceBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("voice", false); });
    if (railHistoryBtn) railHistoryBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("chats", false); });
    if (railModeBtn) railModeBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("mode", false); });
    if (railLogoutBtn) railLogoutBtn.addEventListener("click", (e) => { e.stopPropagation(); openRailPanel("account", false); });
    if (chatBackBtn) chatBackBtn.addEventListener("click", () => showChatListMode());
    if (chatThreadSaveBtn) {
      chatThreadSaveBtn.addEventListener("click", () => {
        if (!viewingConversationId) return;
        const fallbackTitle = chatThreadTitle ? chatThreadTitle.textContent : "Conversation";
        saveChatConversationToComputer(viewingConversationId, fallbackTitle, viewingConversationData, chatThreadSaveBtn);
      });
    }
    if (chatThreadDelBtn) chatThreadDelBtn.addEventListener("click", () => { if (viewingConversationId) deleteChatConversation(viewingConversationId); });
    if (chatContinueBtn) {
      chatContinueBtn.addEventListener("click", () => {
        if (viewingConversationId) activeConversationId = viewingConversationId;
        toggleAccountPopover(false);
        if (!callLive) startCall();
      });
    }
    if (chatSearchInput) {
      chatSearchInput.addEventListener("input", () => {
        if (chatSearchTimer) clearTimeout(chatSearchTimer);
        chatSearchTimer = setTimeout(() => {
          loadChatConversations((chatSearchInput.value || "").trim());
        }, 220);
      });
    }
    if (drawerBackdrop) {
      drawerBackdrop.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleAccountPopover(false);
      });
    }
    if (drawerCloseBtn) {
      drawerCloseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleAccountPopover(false);
      });
    }
    if (accountPopover) {
      accountPopover.addEventListener("click", (e) => e.stopPropagation());
    }
    if (voicePicker) {
      voicePicker.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-voice-choice]");
        if (!btn) return;
        const v = btn.getAttribute("data-voice-choice") || getVoiceForMode(selectedCallMode);
        if (OWNER_ONLY_VOICE_LIST.indexOf(v) !== -1 && !canUseOwnerVoice()) {
          if (!callLive && statusText) {
            const prev = statusText.textContent;
            statusText.textContent = "E-girl voice is coming soon.";
            setTimeout(() => {
              if (!callLive && statusText.textContent === "E-girl voice is coming soon.") {
                statusText.textContent = prev || "Tap Start Call to talk";
              }
            }, 2200);
          }
          return;
        }
        if (ALLOWED_VOICE_LIST.indexOf(v) === -1) return;
        selectedVoice = v;
        modeVoices[selectedCallMode] = v;
        refreshPickerChips();
        saveScopedPreferences();
        syncUserPreferencesToServer();
      });
    }
    if (modePicker) {
      modePicker.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-mode-choice]");
        if (!btn) return;
        const m = btn.getAttribute("data-mode-choice") || "assistant";
        if (ALLOWED_MODE_LIST.indexOf(m) === -1) return;
        selectedCallMode = m;
        selectedVoice = getVoiceForMode(m);
        refreshPickerChips();
        saveScopedPreferences();
        syncUserPreferencesToServer();
      });
    }
    if (toggleChangePwVisBtn) {
      toggleChangePwVisBtn.addEventListener("click", () => {
        const show = curPwInput ? curPwInput.type === "password" : true;
        const nextType = show ? "text" : "password";
        if (curPwInput) curPwInput.type = nextType;
        if (newPwInput) newPwInput.type = nextType;
        if (confirmNewPwInput) confirmNewPwInput.type = nextType;
        toggleChangePwVisBtn.textContent = show ? "Hide" : "Show";
      });
    }
    if (changePwSubmitBtn) {
      changePwSubmitBtn.addEventListener("click", async () => {
        const curPw = curPwInput ? curPwInput.value : "";
        const newPw = newPwInput ? newPwInput.value : "";
        const confirmPw = confirmNewPwInput ? confirmNewPwInput.value : "";
        if (!curPw || !newPw || !confirmPw) {
          showAccountMsg(changePwMsg, "Enter your current password, new password, and confirmation.", "err");
          return;
        }
        if (newPw !== confirmPw) {
          showAccountMsg(changePwMsg, "New password and confirmation do not match.", "err");
          return;
        }
        const pwChecks = checkStrongPassword(newPw);
        if (!pwChecks.len || !pwChecks.upper || !pwChecks.lower || !pwChecks.special) {
          showAccountMsg(changePwMsg, "New password must be 8+ characters with uppercase, lowercase, and a symbol.", "err");
          return;
        }
        changePwSubmitBtn.disabled = true;
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const resp = await fetch(`${edgeBase}/api/auth/change-password`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ current_password: curPw, new_password: newPw }),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            showAccountMsg(changePwMsg, data.error || "Unable to update password.", "err");
          } else {
            if (data.csrf_token) setStoredCsrf(data.csrf_token);
            if (curPwInput) curPwInput.value = "";
            if (newPwInput) newPwInput.value = "";
            if (confirmNewPwInput) confirmNewPwInput.value = "";
            showAccountMsg(changePwMsg, data.message || "Password updated. Other devices have been signed out.", "ok");
            if (typeof loadActiveDevices === "function") loadActiveDevices();
          }
        } catch (_) {
          showAccountMsg(changePwMsg, "Network error updating password.", "err");
        } finally {
          changePwSubmitBtn.disabled = false;
        }
      });
    }
    if (accCopyEmailBtn) {
      accCopyEmailBtn.addEventListener("click", async () => {
        const val = accEmailValue ? String(accEmailValue.textContent || "").trim() : "";
        if (!val || val === "—") return;
        try {
          await navigator.clipboard.writeText(val);
          accCopyEmailBtn.textContent = "Copied";
          setTimeout(() => { accCopyEmailBtn.textContent = "Copy"; }, 1600);
        } catch (_) {
          showAccountMsg(accVerifyMsg, "Could not copy email automatically.", "err");
        }
      });
    }
    if (accResendVerifyBtn) {
      accResendVerifyBtn.addEventListener("click", async () => {
        accResendVerifyBtn.disabled = true;
        showAccountMsg(accVerifyMsg, "", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const resp = await fetch(`${edgeBase}/api/auth/resend-verification`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({}),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            showAccountMsg(accVerifyMsg, data.error || "Could not send verification email.", "err");
          } else {
            showAccountMsg(accVerifyMsg, data.message || "Verification email sent.", "ok");
          }
        } catch (_) {
          showAccountMsg(accVerifyMsg, "Network error sending verification email.", "err");
        } finally {
          accResendVerifyBtn.disabled = false;
        }
      });
    }
    if (saveProfileBtn) {
      saveProfileBtn.addEventListener("click", async () => {
        const fullName = accFullNameInput ? accFullNameInput.value.trim() : "";
        const usernameRaw = accUsernameInput ? accUsernameInput.value.trim() : "";
        if (!fullName) {
          showAccountMsg(accProfileMsg, "Display name cannot be empty.", "err");
          return;
        }
        saveProfileBtn.disabled = true;
        showAccountMsg(accProfileMsg, "", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const resp = await fetch(`${edgeBase}/api/auth/profile`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ full_name: fullName, username: usernameRaw }),
          });
          if (resp.status === 401) { handleExpiredSession(); return; }
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            showAccountMsg(accProfileMsg, data.error || "Could not update profile.", "err");
          } else {
            if (data.user) {
              currentUser = data.user;
              setStoredUser(data.user);
            }
            if (typeof renderAccountProfile === "function") renderAccountProfile(true);
            showAccountMsg(accProfileMsg, data.message || "Profile updated.", "ok");
          }
        } catch (_) {
          showAccountMsg(accProfileMsg, "Network error updating profile.", "err");
        } finally {
          saveProfileBtn.disabled = false;
        }
      });
    }
    if (exportAccountDataBtn) {
      exportAccountDataBtn.addEventListener("click", async () => {
        exportAccountDataBtn.disabled = true;
        showAccountMsg(accExportMsg, "", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const resp = await fetchWithTimeout(`${edgeBase}/api/auth/export`, {
            method: "GET",
            credentials: "include",
            headers: buildApiHeaders(false),
            cache: "no-store",
          }, 15000);
          if (resp.status === 401) { handleExpiredSession(); return; }
          if (!resp.ok) {
            const errData = await resp.json().catch(() => ({}));
            showAccountMsg(accExportMsg, errData.error || "Could not export account data.", "err");
            return;
          }
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "olirm-account-data.json";
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1000);
          showAccountMsg(accExportMsg, "Account data downloaded (olirm-account-data.json).", "ok");
        } catch (_) {
          showAccountMsg(accExportMsg, "Network error exporting account data.", "err");
        } finally {
          exportAccountDataBtn.disabled = false;
        }
      });
    }
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener("click", async () => {
        const confirmText = deleteAcctConfirmInput ? deleteAcctConfirmInput.value.trim() : "";
        if (confirmText !== "DELETE") {
          showAccountMsg(deleteAccountMsg, "Type DELETE to confirm permanent account deletion.", "err");
          return;
        }
        const isLocalPw = Boolean(currentUser && currentUser.provider === "password");
        const payload = { confirm_text: confirmText };
        if (isLocalPw) {
          const pw = deleteAcctPwInput ? deleteAcctPwInput.value : "";
          if (!pw) {
            showAccountMsg(deleteAccountMsg, "Enter your current password to confirm deletion.", "err");
            return;
          }
          payload.current_password = pw;
        } else {
          const em = deleteAcctEmailInput ? deleteAcctEmailInput.value.trim() : "";
          if (!em) {
            showAccountMsg(deleteAccountMsg, "Enter your account email to confirm deletion.", "err");
            return;
          }
          payload.confirm_email = em;
        }
        deleteAccountBtn.disabled = true;
        showAccountMsg(deleteAccountMsg, "", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const resp = await fetch(`${edgeBase}/api/auth/delete-account`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify(payload),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            showAccountMsg(deleteAccountMsg, data.error || "Could not delete account.", "err");
            return;
          }
          setStoredGuestMode(false);
          if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
          showAuthScreen("login", data.message || "Your account has been permanently deleted.", "info");
          teardownAudioAndMic("account_deleted");
          resetClientAccountState();
        } catch (_) {
          showAccountMsg(deleteAccountMsg, "Network error deleting account.", "err");
        } finally {
          deleteAccountBtn.disabled = false;
        }
      });
    }
    if (logoutAllBtn) {
      logoutAllBtn.addEventListener("click", () => {
        performLogoutFlow("login", "Signed out from all devices.", "info", "logout_all", "/api/auth/logout-all");
      });
    }

    // Live camera vision streaming (1 FPS 512x288 JPEG over edge WS, foreground-only)
    const camBtn = document.getElementById("camBtn");
    const camPreviewWrap = document.getElementById("camPreviewWrap");
    const camPreviewVideo = document.getElementById("camPreviewVideo");
    const camFlipBtn = document.getElementById("camFlipBtn");
    let camStream = null;
    let camInterval = null;
    let camFacing = "environment";
    const camCanvas = document.createElement("canvas");
    camCanvas.width = 512;
    camCanvas.height = 288;

    function stopCallCamera() {
      if (camInterval) { clearInterval(camInterval); camInterval = null; }
      if (camStream) {
        try { camStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} }); } catch (_) {}
        camStream = null;
      }
      if (camPreviewVideo) camPreviewVideo.srcObject = null;
      if (camPreviewWrap) camPreviewWrap.classList.add("hidden");
      if (camBtn) {
        camBtn.classList.remove("on");
        camBtn.textContent = "Cam";
      }
    }

    function sendCameraFrame() {
      if (!camStream || !camPreviewVideo || !ws || ws.readyState !== WebSocket.OPEN) return;
      if (activeTransport !== "edge" || !callLive || document.hidden) return;
      if (camPreviewVideo.readyState < 2) return;
      try {
        const cctx = camCanvas.getContext("2d");
        if (!cctx) return;
        cctx.drawImage(camPreviewVideo, 0, 0, 512, 288);
        const dataUrl = camCanvas.toDataURL("image/jpeg", 0.62);
        const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
        if (!b64) return;
        ws.send(JSON.stringify({
          realtimeInput: {
            video: { mimeType: "image/jpeg", data: b64 },
          },
        }));
      } catch (_) {}
    }

    async function startCallCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      stopCallCamera();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: camFacing, width: { ideal: 640 }, height: { ideal: 360 } },
          audio: false,
        });
        if (!callLive || document.hidden || document.visibilityState !== "visible") {
          stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
          return;
        }
        camStream = stream;
        if (camPreviewVideo) camPreviewVideo.srcObject = stream;
        if (camPreviewWrap) camPreviewWrap.classList.remove("hidden");
        if (camBtn) {
          camBtn.classList.add("on");
          camBtn.textContent = "Cam On";
        }
        camInterval = setInterval(sendCameraFrame, 1000);
        setTimeout(sendCameraFrame, 250);
      } catch (_) {
        if (statusText) statusText.textContent = "Camera permission unavailable.";
      }
    }

    if (camBtn) {
      camBtn.addEventListener("click", () => {
        if (camStream) stopCallCamera();
        else startCallCamera();
      });
    }
    if (camFlipBtn) {
      camFlipBtn.addEventListener("click", () => {
        camFacing = camFacing === "environment" ? "user" : "environment";
        if (camStream) startCallCamera();
      });
    }

    // Live conversation state: Listening -> Thinking -> Speaking
    const VOICE_STATE_LABELS = {
      listening: "Listening...",
      thinking: "Thinking...",
      speaking: "Speaking...",
      muted: "Muted",
    };
    let voiceState = "idle";
    let lastUserSpeechAt = 0;
    let userSpokeSinceTurn = false;
    let serverTurnDone = false;
    let thinkingSince = 0;
    let turnMonitorTimer = null;

    function setVoiceState(state) {
      if (state === voiceState) return;
      voiceState = state;
      if (state === "thinking") thinkingSince = Date.now();
      if (VOICE_STATE_LABELS[state]) {
        statusText.textContent = VOICE_STATE_LABELS[state];
        statusText.dataset.state = state;
      } else {
        delete statusText.dataset.state;
      }
    }

    function noteUserSpeech() {
      if (!callLive || isMuted) return;
      lastUserSpeechAt = Date.now();
      userSpokeSinceTurn = true;
      serverTurnDone = false;
      if (voiceState !== "speaking") setVoiceState("listening");
    }

    function isAgentPlaying() {
      return playbackWorkletActive || activeSources.length > 0;
    }

    function noteMicLevel(rms) {
      if (!isMuted && rms > 0.022 && !isAgentPlaying()) noteUserSpeech();
    }

    function checkSpeakingDone() {
      if (!callLive || voiceState !== "speaking") return;
      if (!isAgentPlaying() && !isFishBusy() && (serverTurnDone || activeTransport === "ws")) {
        serverTurnDone = false;
        userSpokeSinceTurn = false;
        setVoiceState(isMuted ? "muted" : "listening");
      }
    }

    function startTurnMonitor() {
      stopTurnMonitor();
      turnMonitorTimer = setInterval(() => {
        if (!callLive || isMuted) return;
        const now = Date.now();
        if (voiceState === "listening" && userSpokeSinceTurn && !isAgentPlaying() && now - lastUserSpeechAt > 360) {
          setVoiceState("thinking");
        } else if (voiceState === "thinking" && now - thinkingSince > 15000) {
          userSpokeSinceTurn = false;
          setVoiceState("listening");
        }
      }, 90);
    }

    function stopTurnMonitor() {
      if (turnMonitorTimer) { clearInterval(turnMonitorTimer); turnMonitorTimer = null; }
      voiceState = "idle";
      userSpokeSinceTurn = false;
      serverTurnDone = false;
      delete statusText.dataset.state;
    }

    if (hudTicksGroup) {
      const svgNs = "http://www.w3.org/2000/svg";
      hudTicksGroup.textContent = "";
      for (let i = 0; i < 36; i++) {
        const a = (i * 10) * Math.PI / 180;
        const r1 = i % 3 === 0 ? 102 : 106;
        const r2 = 110;
        const line = document.createElementNS(svgNs, "line");
        line.setAttribute("x1", (120 + Math.cos(a) * r1).toFixed(1));
        line.setAttribute("y1", (120 + Math.sin(a) * r1).toFixed(1));
        line.setAttribute("x2", (120 + Math.cos(a) * r2).toFixed(1));
        line.setAttribute("y2", (120 + Math.sin(a) * r2).toFixed(1));
        hudTicksGroup.appendChild(line);
      }
    }

    let ws = null;
    let micAudioCtx = null;
    let playbackAudioCtx = null;
    let analyserNode = null;
    let micStream = null;
    let micSourceNode = null;
    let workletNode = null;
    let processorNode = null;
    let playbackWorkletNode = null;
    let playbackGainNode = null;
    let playbackMediaDest = null;
    let playbackPc1 = null;
    let playbackPc2 = null;
    let playbackWorkletActive = false;
    let agentPlaybackRms = 0;
    let agentPlaybackPeakRms = 0;
    let agentPlaybackStartedAt = 0;
    let lastAgentPlaybackEndAt = 0;
    let usingMediaAudioSink = false;
    let ambientMicRms = 0.006;
    let bargeInHotFrames = 0;
    let bargeInPreRoll = [];
    const BARGE_IN_PREROLL_MAX = 8;
    let bargeInAwaitingServerInterrupt = false;
    let bargeInIgnoreUntil = 0;
    let cancelledToolCallIds = new Set();
    let activeTtsProvider = "gemini";
    let activeSessionVoice = "";
    let fishTurnGen = 0;
    let fishPendingText = "";
    let fishSpeakQueue = [];
    let fishDraining = false;
    let fishActiveAborts = new Set();
    let fishFallbackPcm = [];
    let fishSucceededThisTurn = false;
    let fishFailedThisTurn = false;
    let fishHasTurnStarted = false;
    const playbackAudioEl = document.getElementById("nuvosPlaybackAudio");
    let silentGain = null;
    let torchTrack = null;
    let torchOn = false;
    let isMuted = false;
    let sessionReady = false;
    let manualEnd = false;
    let reconnectAttempts = 0;
    let reconnectTimer = null;
    let isReconnecting = false;
    const MAX_RECONNECTS = 2;
    let nextPlayTime = 0;
    let activeSources = [];
    let callTimer = null;
    let telemetryTimer = null;
    let startEpoch = 0;
    let audioEnergy = 0.0;
    let callLive = false;
    let callGeneration = 0;
    let activeSessionAbort = null;
    const MIC_PERM_STORAGE_KEY = "nuvos_mic_permission";
    let micPermissionState = "unknown";
    try { micPermissionState = localStorage.getItem(MIC_PERM_STORAGE_KEY) || "unknown"; } catch (_) { micPermissionState = "unknown"; }

    function setMicPermissionState(state) {
      micPermissionState = state || "unknown";
      try {
        if (micPermissionState && micPermissionState !== "unknown") {
          localStorage.setItem(MIC_PERM_STORAGE_KEY, micPermissionState);
        }
      } catch (_) {}
    }

    async function checkMicPermissionState() {
      if (navigator.permissions && navigator.permissions.query) {
        try {
          const status = await navigator.permissions.query({ name: "microphone" });
          setMicPermissionState(status.state);
          if (!status._nuvosBound) {
            status._nuvosBound = true;
            status.onchange = () => {
              setMicPermissionState(status.state);
              if (status.state === "denied") {
                teardownAudioAndMic("permission-revoked");
              }
            };
          }
          return status.state;
        } catch (_) {
          // Fallback to persisted permission state when browser omits microphone query support
        }
      }
      return micPermissionState;
    }

    function hasLiveMicStream() {
      return Boolean(
        micStream && micStream.getAudioTracks().some((t) => t.readyState === "live")
      );
    }

    function stopStreamTracks(stream) {
      if (!stream) return;
      try {
        stream.getTracks().forEach((t) => {
          try { t.enabled = false; } catch (_) {}
          try { t.stop(); } catch (_) {}
        });
      } catch (_) {}
    }

    async function acquireMicStream(gen) {
      if (hasLiveMicStream()) {
        micStream.getAudioTracks().forEach((t) => { t.enabled = !isMuted; });
        setMicPermissionState("granted");
        return micStream;
      }
      const perm = await checkMicPermissionState();
      if (perm === "denied") {
        throw new Error("Microphone permission is blocked in browser settings.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
        stopStreamTracks(stream);
        return null;
      }
      stream.getAudioTracks().forEach((t) => {
        t.addEventListener("ended", () => {
          if (micStream === stream && !hasLiveMicStream()) {
            micStream = null;
          }
        });
      });
      micStream = stream;
      setMicPermissionState("granted");
      return stream;
    }

    checkMicPermissionState();

    function isSafeLaunchUri(rawUri) {
      const s = String(rawUri || "").trim();
      if (!s) return false;
      try {
        const u = new URL(s);
        return ["https:", "http:", "tel:", "mailto:", "sms:", "whatsapp:", "geo:"].includes(u.protocol);
      } catch (_) {
        return false;
      }
    }

    function showLaunchPill(label, uri) {
      mobActionHost.textContent = "";
      if (!uri || !isSafeLaunchUri(uri)) {
        mobActionHost.classList.add("hidden");
        return;
      }
      const a = document.createElement("a");
      a.className = "action-launch-btn";
      a.href = uri;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Tap to Open: " + (label || uri);
      mobActionHost.appendChild(a);
      mobActionHost.classList.remove("hidden");
    }

    async function toggleMobileTorch(desiredState) {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
        const targetOn = desiredState === "on" ? true : (desiredState === "off" ? false : !torchOn);
        if (!targetOn && torchTrack) {
          torchTrack.stop();
          torchTrack = null;
          torchOn = false;
          return true;
        }
        if (!torchTrack) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
          torchTrack = stream.getVideoTracks()[0];
        }
        await torchTrack.applyConstraints({ advanced: [{ torch: targetOn }] });
        torchOn = targetOn;
        return true;
      } catch (_) {
        return false;
      }
    }

    async function handleMobileCommand(cmd) {
      const action = cmd.action || "";
      const label = cmd.label || action;
      const uri = cmd.uri || "";
      statusText.textContent = label || "Action executed";

      if (action === "hardware") {
        const feat = (cmd.feature || "").toLowerCase();
        if (feat === "vibrate" && navigator.vibrate) {
          navigator.vibrate([180, 90, 220]);
        } else if (feat === "flashlight" || feat === "torch") {
          await toggleMobileTorch(cmd.state || "toggle");
        }
      } else if (action === "touch" && cmd.payload && cmd.payload.text && navigator.clipboard) {
        try { await navigator.clipboard.writeText(cmd.payload.text); } catch (_) {}
      }

      if (uri && isSafeLaunchUri(uri)) {
        showLaunchPill(label, uri);
        try {
          if (uri.startsWith("http")) {
            window.open(uri, "_blank", "noopener,noreferrer");
          } else {
            window.location.href = uri;
          }
        } catch (_) {}
      }

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "mobile_action_ack", command_id: cmd.command_id || "", ok: true }));
      }
    }

    async function pushBatteryTelemetry() {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const payload = {
        type: "mobile_telemetry",
        platform: navigator.platform || "mobile",
        torch_on: torchOn,
      };
      try {
        if (navigator.getBattery) {
          const bat = await navigator.getBattery();
          payload.battery_pct = Math.round((bat.level || 0) * 100);
          payload.charging = !!bat.charging;
        }
      } catch (_) {}
      try { ws.send(JSON.stringify(payload)); } catch (_) {}
    }

    function isFishTtsActive() {
      return activeTransport === "edge" && activeTtsProvider === "fish" && Boolean(activeEdgeUrl);
    }

    function isFishBusy() {
      return isFishTtsActive() && (fishDraining || fishSpeakQueue.length > 0);
    }

    function cancelFishTts() {
      fishTurnGen++;
      for (const ac of fishActiveAborts) {
        try { ac.abort(); } catch (_) {}
      }
      fishActiveAborts.clear();
      fishPendingText = "";
      fishSpeakQueue = [];
      fishDraining = false;
      fishFallbackPcm = [];
      fishSucceededThisTurn = false;
      fishFailedThisTurn = false;
      fishHasTurnStarted = false;
    }

    function sanitizeFishText(raw) {
      return String(raw || "")
        .replace(/[*_`#]+/g, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    function flushFishFallbackAudio() {
      if (!fishFallbackPcm.length) return;
      const chunks = fishFallbackPcm;
      fishFallbackPcm = [];
      for (let i = 0; i < chunks.length; i++) {
        playPcm24kChunk(chunks[i]);
      }
    }

    function enqueueFishTranscription(delta, flushAll) {
      if (delta) fishPendingText += delta;
      while (fishPendingText.length > 0) {
        const m = fishPendingText.match(/^([\s\S]*?[.!?۔؟\n]+)(?:\s+|$)/);
        if (m) {
          const cleaned = sanitizeFishText(m[1]);
          if (cleaned.length >= 14 || flushAll) {
            if (cleaned) fishSpeakQueue.push(cleaned);
            fishPendingText = fishPendingText.slice(m[0].length);
            continue;
          }
          break;
        }
        if (fishPendingText.length >= 160) {
          const slice = fishPendingText.slice(0, 160);
          let cut = slice.lastIndexOf(",");
          if (cut < 40) cut = slice.lastIndexOf(" ");
          if (cut < 40) cut = 160;
          const cleaned = sanitizeFishText(fishPendingText.slice(0, cut));
          if (cleaned) fishSpeakQueue.push(cleaned);
          fishPendingText = fishPendingText.slice(cut).trimStart();
          continue;
        }
        break;
      }
      if (flushAll && fishPendingText.trim()) {
        const cleaned = sanitizeFishText(fishPendingText);
        fishPendingText = "";
        if (cleaned) fishSpeakQueue.push(cleaned);
      }
      if (fishSpeakQueue.length > 0) {
        drainFishSpeakQueue();
      }
    }

    async function drainFishSpeakQueue() {
      if (fishDraining) return;
      fishDraining = true;
      const myGen = fishTurnGen;
      try {
        while (
          fishSpeakQueue.length > 0 &&
          callLive &&
          myGen === fishTurnGen &&
          !bargeInAwaitingServerInterrupt
        ) {
          const sentence = fishSpeakQueue.shift();
          if (!sentence) continue;
          const ac = window.AbortController ? new AbortController() : null;
          if (ac) fishActiveAborts.add(ac);
          try {
            const resp = await fetch(`${activeEdgeUrl}/api/tts/fish`, {
              method: "POST",
              credentials: guestMode ? "omit" : "include",
              headers: buildApiHeaders(true),
              body: JSON.stringify({
                text: sentence,
                voice: activeSessionVoice || selectedVoice,
              }),
              signal: ac ? ac.signal : undefined,
            });
            if (!resp.ok || !resp.body) {
              throw new Error("Fish TTS HTTP " + resp.status);
            }
            const reader = resp.body.getReader();
            let carry = null;
            while (myGen === fishTurnGen && callLive && !bargeInAwaitingServerInterrupt) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value || !value.byteLength) continue;
              let merged;
              if (carry && carry.byteLength) {
                merged = new Uint8Array(carry.byteLength + value.byteLength);
                merged.set(carry, 0);
                merged.set(value, carry.byteLength);
                carry = null;
              } else {
                merged = value;
              }
              const evenLen = merged.byteLength & ~1;
              if (merged.byteLength > evenLen) {
                carry = merged.slice(evenLen);
              }
              if (evenLen >= 2) {
                if (!fishSucceededThisTurn) {
                  fishSucceededThisTurn = true;
                  fishFallbackPcm = [];
                }
                const ab = merged.slice(0, evenLen).buffer;
                playPcm24kChunk(ab);
              }
            }
            if (myGen !== fishTurnGen || !callLive || bargeInAwaitingServerInterrupt) {
              try { reader.cancel(); } catch (_) {}
              break;
            }
          } catch (err) {
            if ((err && err.name === "AbortError") || myGen !== fishTurnGen) {
              break;
            }
            fishFailedThisTurn = true;
            fishSpeakQueue = [];
            if (!fishSucceededThisTurn) {
              flushFishFallbackAudio();
            }
            break;
          } finally {
            if (ac) fishActiveAborts.delete(ac);
          }
        }
      } finally {
        if (myGen === fishTurnGen) {
          fishDraining = false;
          if (serverTurnDone && fishSpeakQueue.length === 0) {
            if (!fishSucceededThisTurn && fishFallbackPcm.length > 0) {
              flushFishFallbackAudio();
            }
            if (playbackWorkletNode) {
              try { playbackWorkletNode.port.postMessage({ type: "turnEnd" }); } catch (_) {}
            }
            checkSpeakingDone();
          }
        }
      }
    }

    function clearPlayback(immediate = false, preserveSpeech = false) {
      cancelFishTts();
      if (playbackWorkletNode) {
        try { playbackWorkletNode.port.postMessage({ type: "clear" }); } catch (_) {}
      }
      if (immediate && playbackGainNode && playbackAudioCtx) {
        try {
          const now = playbackAudioCtx.currentTime;
          playbackGainNode.gain.cancelScheduledValues(now);
          playbackGainNode.gain.setValueAtTime(playbackGainNode.gain.value, now);
          playbackGainNode.gain.linearRampToValueAtTime(0, now + 0.012);
        } catch (_) {}
      }
      playbackWorkletActive = false;
      agentPlaybackRms = 0;
      agentPlaybackPeakRms = 0;
      agentPlaybackStartedAt = 0;
      lastAgentPlaybackEndAt = (immediate && preserveSpeech) ? 0 : Date.now();
      for (const src of activeSources) {
        try { src.stop(); } catch (_) {}
      }
      activeSources = [];
      if (playbackAudioCtx) nextPlayTime = playbackAudioCtx.currentTime + 0.015;
      if (callLive) {
        serverTurnDone = false;
        if (!preserveSpeech) userSpokeSinceTurn = false;
        setVoiceState(isMuted ? "muted" : "listening");
      }
    }

    function disconnectPlaybackNodes() {
      playbackWorkletActive = false;
      agentPlaybackRms = 0;
      agentPlaybackPeakRms = 0;
      agentPlaybackStartedAt = 0;
      usingMediaAudioSink = false;
      if (playbackWorkletNode) {
        try { playbackWorkletNode.port.postMessage({ type: "clear" }); } catch (_) {}
        try { playbackWorkletNode.port.onmessage = null; } catch (_) {}
        try { playbackWorkletNode.disconnect(); } catch (_) {}
        playbackWorkletNode = null;
      }
      if (playbackGainNode) {
        try { playbackGainNode.disconnect(); } catch (_) {}
        playbackGainNode = null;
      }
      if (playbackPc1) {
        try { playbackPc1.onicecandidate = null; } catch (_) {}
        try { playbackPc1.close(); } catch (_) {}
        playbackPc1 = null;
      }
      if (playbackPc2) {
        try { playbackPc2.onicecandidate = null; } catch (_) {}
        try { playbackPc2.ontrack = null; } catch (_) {}
        try { playbackPc2.close(); } catch (_) {}
        playbackPc2 = null;
      }
      if (playbackMediaDest) {
        playbackMediaDest = null;
      }
      if (playbackAudioEl) {
        try { playbackAudioEl.pause(); } catch (_) {}
        try { playbackAudioEl.srcObject = null; } catch (_) {}
      }
    }

    async function ensurePlaybackPipeline() {
      if (!playbackAudioCtx) return;
      if (!playbackGainNode) {
        playbackGainNode = playbackAudioCtx.createGain();
        playbackGainNode.gain.setValueAtTime(1.0, playbackAudioCtx.currentTime);
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        let routedToAecSink = false;
        if (
          !isIOS &&
          playbackAudioEl &&
          typeof playbackAudioCtx.createMediaStreamDestination === "function" &&
          typeof window.RTCPeerConnection === "function"
        ) {
          try {
            playbackMediaDest = playbackAudioCtx.createMediaStreamDestination();
            playbackGainNode.connect(playbackMediaDest);
            playbackPc1 = new RTCPeerConnection({ iceServers: [] });
            playbackPc2 = new RTCPeerConnection({ iceServers: [] });
            const localPc1 = playbackPc1;
            const localPc2 = playbackPc2;
            localPc1.onicecandidate = (e) => {
              if (e && e.candidate && localPc2.signalingState !== "closed") {
                localPc2.addIceCandidate(e.candidate).catch(() => {});
              }
            };
            localPc2.onicecandidate = (e) => {
              if (e && e.candidate && localPc1.signalingState !== "closed") {
                localPc1.addIceCandidate(e.candidate).catch(() => {});
              }
            };
            const trackPromise = new Promise((resolve, reject) => {
              const tmr = setTimeout(() => reject(new Error("AEC loopback timeout")), 1500);
              localPc2.ontrack = (ev) => {
                clearTimeout(tmr);
                const stream = (ev && ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
                playbackAudioEl.srcObject = stream;
                playbackAudioEl.muted = false;
                playbackAudioEl.volume = 1.0;
                playbackAudioEl.play().then(() => resolve()).catch(reject);
              };
            });
            playbackMediaDest.stream.getAudioTracks().forEach((track) => {
              localPc1.addTrack(track, playbackMediaDest.stream);
            });
            const offer = await localPc1.createOffer();
            await localPc1.setLocalDescription(offer);
            await localPc2.setRemoteDescription(offer);
            const answer = await localPc2.createAnswer();
            await localPc2.setLocalDescription(answer);
            await localPc1.setRemoteDescription(answer);
            await trackPromise;
            routedToAecSink = true;
            usingMediaAudioSink = true;
          } catch (_) {
            if (playbackPc1) { try { playbackPc1.close(); } catch (__) {} playbackPc1 = null; }
            if (playbackPc2) { try { playbackPc2.close(); } catch (__) {} playbackPc2 = null; }
            try { playbackGainNode.disconnect(); } catch (__) {}
            playbackMediaDest = null;
            if (playbackAudioEl) { try { playbackAudioEl.srcObject = null; } catch (__) {} }
            routedToAecSink = false;
            usingMediaAudioSink = false;
          }
        }
        if (!routedToAecSink) {
          playbackGainNode.connect(playbackAudioCtx.destination);
        }
      }

      if (
        !playbackWorkletNode &&
        playbackAudioCtx.audioWorklet &&
        typeof window.AudioWorkletNode === "function" &&
        INITIAL_CFG.authRequired
      ) {
        try {
          if (!playbackAudioCtx._nuvosPbWorkletLoaded) {
            await playbackAudioCtx.audioWorklet.addModule("./audio-worklet.js?v=5");
            playbackAudioCtx._nuvosPbWorkletLoaded = true;
          }
          if (!playbackAudioCtx || !playbackGainNode || document.hidden || document.visibilityState !== "visible") return;
          playbackWorkletNode = new AudioWorkletNode(playbackAudioCtx, "nuvos-playback-processor", {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          playbackWorkletNode.port.onmessage = (ev) => {
            const data = ev && ev.data;
            if (!data || data.type !== "state") return;
            if (data.playing) {
              if (!playbackWorkletActive) {
                agentPlaybackStartedAt = Date.now();
              }
              playbackWorkletActive = true;
              const r = Number(data.rms);
              if (r >= 0) {
                agentPlaybackRms = r;
                if (r > 0) {
                  agentPlaybackPeakRms = Math.max(r, agentPlaybackPeakRms * 0.90);
                  audioEnergy = Math.max(audioEnergy * 0.8, Math.min(1.0, r * 4.5));
                }
              }
              if (callLive) setVoiceState("speaking");
            } else {
              playbackWorkletActive = false;
              agentPlaybackRms = 0;
              agentPlaybackStartedAt = 0;
              lastAgentPlaybackEndAt = Date.now();
              checkSpeakingDone();
            }
          };
          playbackWorkletNode.connect(playbackGainNode);
        } catch (_) {
          if (playbackWorkletNode) {
            try { playbackWorkletNode.port.onmessage = null; } catch (__) {}
            try { playbackWorkletNode.disconnect(); } catch (__) {}
            playbackWorkletNode = null;
          }
        }
      }
    }

    function resampleTo16kInt16(float32Input, inputRate) {
      const targetRate = 16000;
      const ratio = inputRate / targetRate;
      const outLen = Math.max(1, Math.floor(float32Input.length / ratio));
      const pcm16 = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = float32Input[idx] || 0;
        const s1 = float32Input[Math.min(idx + 1, float32Input.length - 1)] || s0;
        const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
        pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
      return pcm16.buffer;
    }

    function playPcm24kChunk(arrayBuffer) {
      if (bargeInAwaitingServerInterrupt) {
        if (Date.now() < bargeInIgnoreUntil) return;
        bargeInAwaitingServerInterrupt = false;
        bargeInIgnoreUntil = 0;
      }
      if (!playbackAudioCtx) return;
      const view = new Int16Array(arrayBuffer);
      if (!view.length) return;
      const f32 = new Float32Array(view.length);
      let sumSq = 0;
      for (let i = 0; i < view.length; i++) {
        const v = view[i] / 32768.0;
        f32[i] = v;
        sumSq += v * v;
      }
      const chunkRms = Math.sqrt(sumSq / view.length);
      audioEnergy = Math.max(audioEnergy * 0.8, Math.min(1.0, chunkRms * 4.5));
      if (playbackGainNode && playbackAudioCtx) {
        try {
          playbackGainNode.gain.cancelScheduledValues(playbackAudioCtx.currentTime);
          playbackGainNode.gain.setValueAtTime(1.0, playbackAudioCtx.currentTime);
        } catch (_) {}
      }
      if (!isAgentPlaying()) {
        agentPlaybackStartedAt = Date.now();
      }
      agentPlaybackPeakRms = Math.max(chunkRms, agentPlaybackPeakRms * 0.92);

      if (playbackWorkletNode) {
        playbackWorkletActive = true;
        agentPlaybackRms = Math.max(agentPlaybackRms * 0.7, chunkRms);
        if (callLive) setVoiceState("speaking");
        playbackWorkletNode.port.postMessage({ type: "chunk", samples: f32.buffer }, [f32.buffer]);
        return;
      }

      // Fallback path when AudioWorklet isn't available: apply 3 ms edge fades and avoid gap injection.
      const fadeLen = Math.min(72, Math.floor(f32.length / 4));
      for (let i = 0; i < fadeLen; i++) {
        const g = i / fadeLen;
        f32[i] *= g;
        f32[f32.length - 1 - i] *= g;
      }
      const floatBuf = playbackAudioCtx.createBuffer(1, f32.length, 24000);
      floatBuf.getChannelData(0).set(f32);
      const src = playbackAudioCtx.createBufferSource();
      src.buffer = floatBuf;
      src.connect(playbackGainNode || playbackAudioCtx.destination);
      const now = playbackAudioCtx.currentTime;
      if (nextPlayTime < now) nextPlayTime = now + 0.015;
      src.start(nextPlayTime);
      nextPlayTime += floatBuf.duration;
      activeSources.push(src);
      if (callLive) setVoiceState("speaking");
      src.onended = () => {
        activeSources = activeSources.filter(s => s !== src);
        if (activeSources.length === 0) {
          agentPlaybackStartedAt = 0;
          lastAgentPlaybackEndAt = Date.now();
        }
        checkSpeakingDone();
      };
    }

    function updateTimer() {
      const sec = Math.floor((Date.now() - startEpoch) / 1000);
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");
      timerPill.textContent = mm + ":" + ss;
    }

    let cachedLocation = {
      timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone || ""),
      local_time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    function sendUserLocationOverWs() {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: "user_location", ...cachedLocation })); } catch (_) {}
      }
    }

    function collectUserLocation(interactive = false) {
      cachedLocation.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      cachedLocation.local_time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      if (!navigator.geolocation) {
        if (interactive) sendUserLocationOverWs();
        return;
      }
      const runGeo = () => navigator.geolocation.getCurrentPosition(
        (pos) => {
          cachedLocation.lat = Number(pos.coords.latitude.toFixed(5));
          cachedLocation.lon = Number(pos.coords.longitude.toFixed(5));
          cachedLocation.denied = false;
          sendUserLocationOverWs();
        },
        () => {
          cachedLocation.denied = true;
          sendUserLocationOverWs();
        },
        { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 }
      );
      if (interactive) {
        runGeo();
      } else if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: "geolocation" }).then((p) => {
          if (p.state === "granted") runGeo();
        }).catch(() => {});
      }
    }
    collectUserLocation(false);

    let activeTransport = "ws";
    let activeEdgeUrl = "";
    let turnUserTranscript = "";
    let turnAssistantTranscript = "";

    function saveTurnToChatHistory(uTxt, aTxt) {
      if (!uTxt && !aTxt) return;
      if (guestMode) {
        const res = appendGuestChatTurn(activeConversationId, uTxt || aTxt, uTxt, aTxt);
        if (res && res.conversation_id) activeConversationId = String(res.conversation_id);
        return;
      }
      if (activeTransport !== "edge" || !activeEdgeUrl || !isAuthenticated) return;
      try {
        fetch(`${activeEdgeUrl}/api/chats/messages`, {
          method: "POST",
          credentials: "include",
          headers: buildApiHeaders(true),
          body: JSON.stringify({
            conversation_id: activeConversationId || "",
            user_text: uTxt,
            assistant_text: aTxt,
          }),
          keepalive: true,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d && d.ok && d.conversation_id) {
              activeConversationId = String(d.conversation_id);
            }
          })
          .catch(() => {});
      } catch (_) {}
    }

    function flushTurnMemoryExtraction() {
      const uTxt = turnUserTranscript.trim();
      const aTxt = turnAssistantTranscript.trim();
      turnUserTranscript = "";
      turnAssistantTranscript = "";
      saveTurnToChatHistory(uTxt, aTxt);
      if (guestMode) return;
      if (activeTransport !== "edge" || !activeEdgeUrl || !isAuthenticated || uTxt.length < 6) return;
      try {
        fetch(`${activeEdgeUrl}/api/memory/extract`, {
          method: "POST",
          credentials: "include",
          headers: buildApiHeaders(true),
          body: JSON.stringify({ user_text: uTxt, assistant_text: aTxt }),
          keepalive: true,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d && d.ok && Number(d.saved_count) > 0) {
              knownMemoryCount += Number(d.saved_count);
            }
          })
          .catch(() => {});
      } catch (_) {}
    }

    function arrayBufferToBase64(buf) {
      const bytes = new Uint8Array(buf);
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    }

    function base64ToArrayBuffer(b64) {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out.buffer;
    }

    function collectUserLocationPromise(interactive = false) {
      cachedLocation.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      cachedLocation.local_time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      if (!navigator.geolocation) {
        return Promise.resolve({ ...cachedLocation });
      }
      return new Promise((resolve) => {
        const runGeo = () => navigator.geolocation.getCurrentPosition(
          (pos) => {
            cachedLocation.lat = Number(pos.coords.latitude.toFixed(5));
            cachedLocation.lon = Number(pos.coords.longitude.toFixed(5));
            cachedLocation.denied = false;
            if (activeTransport === "ws") sendUserLocationOverWs();
            resolve({ ...cachedLocation });
          },
          () => {
            cachedLocation.denied = true;
            if (activeTransport === "ws") sendUserLocationOverWs();
            resolve({ ...cachedLocation });
          },
          { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 }
        );
        if (interactive) {
          runGeo();
        } else if (navigator.permissions && navigator.permissions.query) {
          navigator.permissions.query({ name: "geolocation" }).then((p) => {
            if (p.state === "granted") runGeo();
            else resolve({ ...cachedLocation });
          }).catch(() => resolve({ ...cachedLocation }));
        } else {
          resolve({ ...cachedLocation });
        }
      });
    }

    async function callEdgeTool(sessionUrl, tool, args) {
      const r = await fetch(`${sessionUrl}/api/tool`, {
        method: "POST",
        credentials: guestMode ? "omit" : "include",
        headers: buildApiHeaders(true),
        body: JSON.stringify({ tool, args: args || {}, location: cachedLocation }),
      });
      if (r.status === 401 && AUTH_REQUIRED) {
        if (guestMode) {
          return { ok: false, error: "Sign in to access this feature." };
        }
        handleExpiredSession();
        return { ok: false, error: "Please log in to continue." };
      }
      return r.json();
    }

    async function handleEdgeFunctionCalls(sessionUrl, functionCalls, targetWs) {
      const responses = [];
      for (const fc of functionCalls) {
        if (fc.id && cancelledToolCallIds.has(fc.id)) {
          cancelledToolCallIds.delete(fc.id);
          continue;
        }
        const name = fc.name || "";
        const args = fc.args || {};
        let result = { ok: false, error: "Tool unavailable" };
        try {
          if (name === "get_user_location") {
            if (!Number.isFinite(cachedLocation.lat)) {
              await collectUserLocationPromise(true);
            }
            if (Number.isFinite(cachedLocation.lat) && !cachedLocation.city) {
              const geo = await callEdgeTool(sessionUrl, "reverse_geocode", cachedLocation);
              if (geo.ok && geo.location) Object.assign(cachedLocation, geo.location);
            }
            result = { ok: Boolean(cachedLocation.lat || cachedLocation.city), location: cachedLocation };
          } else if (name === "get_live_weather") {
            if (!(args.city || "").trim() && !Number.isFinite(cachedLocation.lat)) {
              await collectUserLocationPromise(true);
            }
            result = await callEdgeTool(sessionUrl, "get_live_weather", args);
          } else if (name === "lookup_fast_nuces_guide") {
            result = await callEdgeTool(sessionUrl, "lookup_fast_nuces_guide", args);
          } else if (name === "lookup_live_info") {
            result = await callEdgeTool(sessionUrl, "lookup_live_info", args);
          } else if (name === "save_user_memory" || name === "get_user_memories" || name === "forget_user_memory") {
            if (guestMode) {
              result = {
                ok: false,
                guest_restricted: true,
                error: "Personal memory across calls requires a free Olirm account. Your guest session remains active.",
              };
            } else {
              result = await callEdgeTool(sessionUrl, name, args);
              if (name === "save_user_memory" && result && result.ok) {
                knownMemoryCount += 1;
              }
            }
          }
        } catch (err) {
          result = { ok: false, error: err ? err.message : "Tool failed" };
        }
        if (fc.id && cancelledToolCallIds.has(fc.id)) {
          cancelledToolCallIds.delete(fc.id);
          continue;
        }
        responses.push({ id: fc.id, name, response: result });
      }
      if (targetWs === ws && ws && ws.readyState === WebSocket.OPEN && responses.length) {
        ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
      }
    }

    async function resolveEndpoint() {
      if (INITIAL_CFG.authRequired && location.protocol === "https:" && location.hostname.endsWith(".pages.dev")) {
        return { type: "edge", sessionUrl: location.origin };
      }
      const qBackend = INITIAL_CFG.authRequired ? "" : (new URLSearchParams(location.search).get("backend") || "");
      let wsBase = (qBackend || INITIAL_CFG.backendUrl || "").trim();
      let sessionUrl = "";
      if (wsBase === "auto" || (!wsBase && location.hostname.endsWith("github.io"))) {
        try {
          const r = await fetch(`./backend.json?t=${Date.now()}`, { cache: "no-store" });
          if (r.ok) {
            const cfg = await r.json();
            const rawSessionUrl = String(cfg.session_url || "").trim().replace(new RegExp("/+$"), "");
            if (rawSessionUrl) {
              try {
                const parsedEp = new URL(rawSessionUrl);
                if (!INITIAL_CFG.authRequired || (parsedEp.protocol === "https:" && parsedEp.hostname === "olirm.pages.dev")) {
                  sessionUrl = parsedEp.origin;
                }
              } catch (_) {}
            }
            wsBase = INITIAL_CFG.authRequired ? "" : String(cfg.backend_url || "").trim();
          }
        } catch (_) {
          wsBase = "";
        }
      }
      if (INITIAL_CFG.authRequired) {
        return { type: "edge", sessionUrl: sessionUrl || getDefaultEdgeOrigin() };
      }
      if (sessionUrl) {
        return { type: "edge", sessionUrl };
      }
      if (wsBase && wsBase !== "auto") {
        const clean = wsBase.replace(new RegExp("/+$"), "");
        if (clean.startsWith("https://")) return { type: "ws", wsUrl: "wss://" + clean.slice(8) + "/ws/mobile-call" };
        if (clean.startsWith("http://")) return { type: "ws", wsUrl: "ws://" + clean.slice(7) + "/ws/mobile-call" };
        if (clean.startsWith("wss://") || clean.startsWith("ws://")) return { type: "ws", wsUrl: clean + "/ws/mobile-call" };
      }
      if (location.hostname.endsWith("github.io")) {
        return null;
      }
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      return { type: "ws", wsUrl: `${proto}//${location.host}/ws/mobile-call` };
    }

    function transmitMicPcm(pcmBuf) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (activeTransport === "edge") {
        ws.send(JSON.stringify({
          realtimeInput: {
            audio: { mimeType: "audio/pcm;rate=16000", data: arrayBufferToBase64(pcmBuf) },
          },
        }));
      } else {
        ws.send(pcmBuf);
      }
    }

    function triggerLocalBargeIn(fromVoice = true) {
      const wasTurnActive = !serverTurnDone && (isAgentPlaying() || voiceState === "speaking");
      clearPlayback(true, fromVoice);
      bargeInHotFrames = 0;
      if (wasTurnActive) {
        bargeInAwaitingServerInterrupt = true;
        bargeInIgnoreUntil = Date.now() + 800;
      }
      if (fromVoice) {
        if (bargeInPreRoll.length) {
          const frames = bargeInPreRoll;
          bargeInPreRoll = [];
          for (let i = 0; i < frames.length; i++) {
            transmitMicPcm(frames[i]);
          }
        }
        noteUserSpeech();
      }
    }

    function sendMicPcmFrame(pcmBuf, micRms) {
      if (isMuted || document.hidden) return;
      if (!sessionReady) return;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      agentPlaybackPeakRms *= 0.94;
      if (agentPlaybackPeakRms < 0.001) agentPlaybackPeakRms = 0;
      const now = Date.now();
      const agentSpeaking = isAgentPlaying() || voiceState === "speaking";
      const inEchoTail = !agentSpeaking && lastAgentPlaybackEndAt > 0 && (now - lastAgentPlaybackEndAt < 240);
      if (agentSpeaking || inEchoTail) {
        const inAecWarmup = agentSpeaking && agentPlaybackStartedAt > 0 && (now - agentPlaybackStartedAt < 450);
        if (inAecWarmup) {
          bargeInHotFrames = 0;
          if (bargeInPreRoll.length) bargeInPreRoll = [];
          return;
        }
        const refPlayback = Math.max(agentPlaybackRms, agentPlaybackPeakRms);
        const thresh = usingMediaAudioSink
          ? Math.max(0.065, ambientMicRms * 3.8, refPlayback * 0.42)
          : Math.max(0.11, ambientMicRms * 4.5, refPlayback * 0.72);
        const neededFrames = usingMediaAudioSink ? 7 : 9;
        if (micRms >= thresh) {
          bargeInHotFrames += 1;
          bargeInPreRoll.push(pcmBuf);
          if (bargeInPreRoll.length > BARGE_IN_PREROLL_MAX) bargeInPreRoll.shift();
          if (bargeInHotFrames >= neededFrames) {
            triggerLocalBargeIn(true);
            audioEnergy = Math.max(audioEnergy * 0.85, Math.min(1.0, micRms * 5));
            return;
          }
          return;
        }
        bargeInHotFrames = 0;
        if (bargeInPreRoll.length) bargeInPreRoll = [];
        return;
      }
      bargeInHotFrames = 0;
      if (bargeInPreRoll.length) bargeInPreRoll = [];
      if (micRms < 0.03) {
        ambientMicRms = Math.max(0.002, Math.min(0.025, ambientMicRms * 0.96 + micRms * 0.04));
      }
      audioEnergy = Math.max(audioEnergy * 0.85, Math.min(1.0, micRms * 5));
      noteMicLevel(micRms);
      transmitMicPcm(pcmBuf);
    }

    function processMicSamples(input) {
      if (isMuted || document.hidden) return;
      if (!sessionReady) return;
      let sum = 0;
      for (let i = 0; i < input.length; i += 8) sum += input[i] * input[i];
      const micRms = Math.sqrt(sum / Math.max(1, input.length / 8));
      const pcmBuf = resampleTo16kInt16(input, micAudioCtx.sampleRate);
      sendMicPcmFrame(pcmBuf, micRms);
    }

    function disconnectMicNodes() {
      if (workletNode) {
        try { workletNode.port.onmessage = null; } catch (_) {}
        try { workletNode.disconnect(); } catch (_) {}
        workletNode = null;
      }
      if (processorNode) {
        try { processorNode.onaudioprocess = null; } catch (_) {}
        try { processorNode.disconnect(); } catch (_) {}
        processorNode = null;
      }
      if (micSourceNode) { try { micSourceNode.disconnect(); } catch (_) {} micSourceNode = null; }
      if (silentGain) { try { silentGain.disconnect(); } catch (_) {} silentGain = null; }
    }

    async function attachMicCapture() {
      disconnectMicNodes();
      if (!micAudioCtx || !micStream) return;
      micSourceNode = micAudioCtx.createMediaStreamSource(micStream);
      silentGain = micAudioCtx.createGain();
      silentGain.gain.setValueAtTime(0, micAudioCtx.currentTime);
      if (micAudioCtx.audioWorklet && typeof window.AudioWorkletNode === "function" && INITIAL_CFG.authRequired) {
        try {
          if (!micAudioCtx._nuvosMicWorkletLoaded) {
            await micAudioCtx.audioWorklet.addModule("./audio-worklet.js?v=5");
            micAudioCtx._nuvosMicWorkletLoaded = true;
          }
          if (!micAudioCtx || !micStream || document.hidden || document.visibilityState !== "visible") return;
          workletNode = new AudioWorkletNode(micAudioCtx, "nuvos-mic-processor");
          workletNode.port.onmessage = (ev) => {
            const data = ev && ev.data;
            if (!data) return;
            if (data.pcm) {
              sendMicPcmFrame(data.pcm, Number(data.rms || 0));
            } else {
              processMicSamples(new Float32Array(data));
            }
          };
          micSourceNode.connect(workletNode);
          workletNode.connect(silentGain);
          silentGain.connect(micAudioCtx.destination);
          return;
        } catch (_) {
          if (workletNode) {
            try { workletNode.port.onmessage = null; } catch (__) {}
            try { workletNode.disconnect(); } catch (__) {}
            workletNode = null;
          }
        }
      }
      processorNode = micAudioCtx.createScriptProcessor(1024, 1, 1);
      processorNode.onaudioprocess = (ev) => {
        processMicSamples(ev.inputBuffer.getChannelData(0));
      };
      micSourceNode.connect(processorNode);
      processorNode.connect(silentGain);
      silentGain.connect(micAudioCtx.destination);
    }

    async function fetchEdgeSession() {
      if (activeSessionAbort) {
        try { activeSessionAbort.abort(); } catch (_) {}
      }
      activeSessionAbort = window.AbortController ? new AbortController() : null;
      let sResp = null;
      let lastFetchErr = null;
      const sessionHeaders = buildApiHeaders(true);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const fetchOpts = {
            method: "POST",
            credentials: guestMode ? "omit" : "include",
            headers: sessionHeaders,
            body: JSON.stringify({
              location: cachedLocation,
              voice: selectedVoice,
              mode: selectedCallMode,
            }),
          };
          if (activeSessionAbort) fetchOpts.signal = activeSessionAbort.signal;
          sResp = await fetch(`${activeEdgeUrl}/api/session`, fetchOpts);
          if (sResp.status === 401 || sResp.status === 429) break;
          if (sResp.ok) break;
        } catch (fetchErr) {
          if (fetchErr && fetchErr.name === "AbortError") {
            return { aborted: true };
          }
          lastFetchErr = fetchErr;
          sResp = null;
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
      }
      return { sResp, lastFetchErr };
    }

    function attemptEdgeReconnect(gen) {
      if (
        manualEnd ||
        isReconnecting ||
        reconnectAttempts >= MAX_RECONNECTS ||
        gen !== callGeneration ||
        document.hidden ||
        document.visibilityState !== "visible" ||
        !hasLiveMicStream()
      ) {
        endCall(false, "Tap Start Call to talk");
        return;
      }
      reconnectAttempts++;
      isReconnecting = true;
      sessionReady = false;
      statusText.textContent = "Reconnecting...";
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      reconnectTimer = setTimeout(async () => {
        reconnectTimer = null;
        if (
          manualEnd ||
          gen !== callGeneration ||
          document.hidden ||
          document.visibilityState !== "visible" ||
          !hasLiveMicStream()
        ) {
          return;
        }
        try {
          const sessionResult = await fetchEdgeSession();
          activeSessionAbort = null;
          if (
            manualEnd ||
            gen !== callGeneration ||
            document.hidden ||
            document.visibilityState !== "visible" ||
            (sessionResult && sessionResult.aborted)
          ) {
            return;
          }
          const sResp = sessionResult ? sessionResult.sResp : null;
          if (!sResp) throw (sessionResult && sessionResult.lastFetchErr) || new Error("Reconnect failed");
          if (sResp.status === 401 && AUTH_REQUIRED) {
            if (guestMode) {
              endCall(false, "Sign in to reconnect voice.");
              openGuestPrompt(
                "Sign in to keep talking",
                "Your guest session is still intact. Sign in or create a free account to continue your voice session."
              );
              return;
            }
            handleExpiredSession();
            return;
          }
          if (!sResp.ok) throw new Error("Reconnect failed");
          const sData = await sResp.json();
          if (!sData.ok || !sData.ws_url) throw new Error(sData.error || "Reconnect failed");
          if (typeof sData.memory_count === "number") knownMemoryCount = sData.memory_count;
          if (sData.location) Object.assign(cachedLocation, sData.location);
          activeTtsProvider = sData.tts_provider === "fish" ? "fish" : "gemini";
          activeSessionVoice = sData.voice || selectedVoice;
          openVoiceWebSocket(sData.ws_url, sData.model || "", gen, true);
        } catch (_) {
          isReconnecting = false;
          if (reconnectAttempts < MAX_RECONNECTS && !manualEnd && gen === callGeneration && !document.hidden) {
            attemptEdgeReconnect(gen);
          } else {
            endCall(false, "Connection lost. Tap Start Call to talk");
          }
        }
      }, 600);
    }

    function openVoiceWebSocket(wsUrl, edgeModel, gen, isReconnect) {
      if (ws) {
        const oldWs = ws;
        ws = null;
        oldWs.onclose = null;
        oldWs.onerror = null;
        oldWs.onmessage = null;
        try { oldWs.close(); } catch (_) {}
      }
      ws = new WebSocket(wsUrl);
      const thisWs = ws;
      cancelledToolCallIds.clear();
      thisWs.binaryType = "arraybuffer";

      thisWs.onopen = () => {
        if (ws !== thisWs) return;
        if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible" || !hasLiveMicStream()) {
          endCall(true, "Tap Start Call to talk", { releaseHardware: true });
          return;
        }
        if (activeTransport === "edge") {
          thisWs.send(JSON.stringify({ setup: { model: edgeModel } }));
        } else {
          thisWs.send(JSON.stringify({
            type: "start",
            token: INITIAL_CFG.token || "",
            mode: selectedMode,
            contact_name: INITIAL_CFG.contactName || "",
            purpose: INITIAL_CFG.purpose || "",
            secret: getMobileSecret(),
            location: cachedLocation,
          }));
        }

        if (!isReconnect) {
          attachMicCapture().catch(() => {});
          callLive = true;
          startBtn.classList.add("hidden");
          inCallRow.classList.remove("hidden");
          if (camBtn) {
            const showCam = activeTransport === "edge";
            camBtn.classList.toggle("hidden", !showCam);
            inCallRow.classList.toggle("has-cam", showCam);
          }
          startEpoch = Date.now();
          timerPill.textContent = "00:00";
          timerPill.classList.remove("hidden");
          if (callTimer) clearInterval(callTimer);
          callTimer = setInterval(updateTimer, 1000);
          if (activeTransport === "ws") {
            pushBatteryTelemetry();
            telemetryTimer = setInterval(pushBatteryTelemetry, 15000);
          }
        }
      };

      thisWs.onmessage = (ev) => {
        if (ws !== thisWs) return;
        if (activeTransport === "edge") {
          let msg;
          try {
            const rawText = typeof ev.data === "string"
              ? ev.data
              : new TextDecoder().decode(ev.data);
            msg = JSON.parse(rawText);
          } catch (_) {
            return;
          }
          if (msg.setupComplete) {
            sessionReady = true;
            isConnectingCall = false;
            isReconnecting = false;
            reconnectAttempts = 0;
            setVoiceState("listening");
            startTurnMonitor();
            if (!isReconnect) {
              const activeModeCfg = MODE_CONFIG[selectedCallMode] || MODE_CONFIG.assistant;
              thisWs.send(JSON.stringify({
                clientContent: {
                  turns: [{
                    role: "user",
                    parts: [{ text: `A user just connected to Olirm in ${activeModeCfg.label} mode. Pronounce Olirm cleanly as 'Oh-lirm'. Say this exact greeting warmly and nothing else: '${activeModeCfg.greeting}' Do NOT say the user's name or any other name.` }],
                  }],
                  turnComplete: true,
                },
              }));
            }
            return;
          }
          if (msg.toolCallCancellation && Array.isArray(msg.toolCallCancellation.ids)) {
            for (const cid of msg.toolCallCancellation.ids) {
              if (cid) cancelledToolCallIds.add(cid);
            }
          }
          const sc = msg.serverContent;
          if (sc) {
            if (sc.interrupted) {
              bargeInAwaitingServerInterrupt = false;
              bargeInIgnoreUntil = 0;
              clearPlayback(true, Date.now() - lastUserSpeechAt < 1000);
              setVoiceState(isMuted ? "muted" : "listening");
            }
            if (sc.outputTranscription || sc.modelTurn) {
              if (!fishHasTurnStarted) {
                fishHasTurnStarted = true;
                fishSucceededThisTurn = false;
                fishFailedThisTurn = false;
                fishFallbackPcm = [];
                fishPendingText = "";
              }
            }
            if (sc.inputTranscription && sc.inputTranscription.text) {
              turnUserTranscript += sc.inputTranscription.text;
              noteUserSpeech();
            }
            if (sc.outputTranscription && sc.outputTranscription.text) {
              turnAssistantTranscript += sc.outputTranscription.text;
              if (isFishTtsActive() && !bargeInAwaitingServerInterrupt && !fishFailedThisTurn) {
                enqueueFishTranscription(sc.outputTranscription.text, false);
              }
            }
            const parts = (sc.modelTurn && sc.modelTurn.parts) || [];
            for (const p of parts) {
              if (p.inlineData && p.inlineData.data) {
                if (isFishTtsActive() && !fishFailedThisTurn) {
                  if (!fishSucceededThisTurn && fishFallbackPcm.length < 600) {
                    fishFallbackPcm.push(base64ToArrayBuffer(p.inlineData.data));
                  }
                } else {
                  playPcm24kChunk(base64ToArrayBuffer(p.inlineData.data));
                }
              }
            }
            if (sc.turnComplete) {
              if (bargeInAwaitingServerInterrupt) {
                bargeInAwaitingServerInterrupt = false;
                bargeInIgnoreUntil = 0;
              }
              serverTurnDone = true;
              if (isFishTtsActive()) {
                if (!fishFailedThisTurn) {
                  enqueueFishTranscription("", true);
                }
                if (!fishDraining && fishSpeakQueue.length === 0) {
                  if (!fishSucceededThisTurn && fishFallbackPcm.length > 0) {
                    flushFishFallbackAudio();
                  }
                  if (playbackWorkletNode) {
                    try { playbackWorkletNode.port.postMessage({ type: "turnEnd" }); } catch (_) {}
                  }
                  checkSpeakingDone();
                }
              } else {
                if (playbackWorkletNode) {
                  try { playbackWorkletNode.port.postMessage({ type: "turnEnd" }); } catch (_) {}
                }
                checkSpeakingDone();
              }
              fishHasTurnStarted = false;
              flushTurnMemoryExtraction();
            }
          }
          if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
            if (voiceState !== "speaking") setVoiceState("thinking");
            handleEdgeFunctionCalls(activeEdgeUrl, msg.toolCall.functionCalls, thisWs);
          }
          return;
        }

        if (typeof ev.data === "string") {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch (_) {
            return;
          }
          if (msg.type === "ready") {
            sessionReady = true;
            isReconnecting = false;
            reconnectAttempts = 0;
            setVoiceState("listening");
            startTurnMonitor();
          } else if (msg.type === "clear") {
            bargeInAwaitingServerInterrupt = false;
            bargeInIgnoreUntil = 0;
            clearPlayback(true, Date.now() - lastUserSpeechAt < 1000);
          } else if (msg.type === "request_location") {
            collectUserLocation(true);
          } else if (msg.type === "mobile_command") {
            handleMobileCommand(msg);
          } else if (msg.type === "mobile_confirm_prompt") {
            statusText.textContent = "Say 'Confirm' to continue";
          } else if (msg.type === "error") {
            statusText.textContent = msg.message || "Call error";
          }
        } else if (ev.data instanceof ArrayBuffer) {
          playPcm24kChunk(ev.data);
        }
      };

      let disconnected = false;
      const handleDisconnect = () => {
        if (disconnected || ws !== thisWs) return;
        disconnected = true;
        ws = null;
        thisWs.onclose = null;
        thisWs.onerror = null;
        thisWs.onmessage = null;
        if (
          activeTransport === "edge" &&
          callLive &&
          !manualEnd &&
          !isReconnecting &&
          reconnectAttempts < MAX_RECONNECTS &&
          gen === callGeneration &&
          !document.hidden &&
          document.visibilityState === "visible" &&
          hasLiveMicStream()
        ) {
          attemptEdgeReconnect(gen);
          return;
        }
        if (isReconnecting) return;
        endCall(false, sessionReady ? "Tap Start Call to talk" : "Connection issue. Tap Start Call to retry.");
      };
      thisWs.onclose = handleDisconnect;
      thisWs.onerror = () => {
        try { thisWs.close(); } catch (_) {}
        handleDisconnect();
      };
    }

    async function startCall() {
      if (callLive || isConnectingCall || document.hidden || document.visibilityState !== "visible") return;
      isConnectingCall = true;
      const gen = ++callGeneration;
      manualEnd = false;
      reconnectAttempts = 0;
      isReconnecting = false;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      startBtn.disabled = true;
      isMuted = false;
      ambientMicRms = 0.006;
      agentPlaybackPeakRms = 0;
      agentPlaybackStartedAt = 0;
      bargeInHotFrames = 0;
      bargeInPreRoll = [];
      bargeInAwaitingServerInterrupt = false;
      bargeInIgnoreUntil = 0;
      cancelledToolCallIds.clear();
      muteBtn.classList.remove("on");
      muteBtn.textContent = "Mute";
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        statusText.textContent = "Microphone requires HTTPS on mobile browsers.";
        isConnectingCall = false;
        startBtn.disabled = false;
        return;
      }
      statusText.textContent = "Connecting...";
      sessionReady = false;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!micAudioCtx || micAudioCtx.state === "closed") micAudioCtx = new AudioCtx();
        if (!playbackAudioCtx || playbackAudioCtx.state === "closed") {
          try {
            playbackAudioCtx = new AudioCtx({ sampleRate: 24000 });
          } catch (_) {
            playbackAudioCtx = new AudioCtx();
          }
        }
        await Promise.all([
          micAudioCtx.state === "suspended" ? micAudioCtx.resume() : Promise.resolve(),
          playbackAudioCtx.state === "suspended" ? playbackAudioCtx.resume() : Promise.resolve(),
        ]);
        if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
          startBtn.disabled = false;
          return;
        }
        await ensurePlaybackPipeline();
        if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
          startBtn.disabled = false;
          return;
        }
        analyserNode = micAudioCtx.createAnalyser();
        analyserNode.fftSize = 64;

        // Kick off microphone acquisition immediately inside the tap gesture,
        // in parallel with endpoint resolution and a capped location check.
        const micPromise = acquireMicStream(gen).catch((err) => ({ __micErr: err }));
        const endpointPromise = resolveEndpoint();
        const locPromise = Promise.race([
          collectUserLocationPromise(false),
          new Promise((r) => setTimeout(() => r(cachedLocation), 350)),
        ]);

        const [endpoint, _loc] = await Promise.all([endpointPromise, locPromise]);
        if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
          const m = await micPromise;
          if (m && !m.__micErr) stopStreamTracks(m);
          startBtn.disabled = false;
          return;
        }
        if (!endpoint) {
          const m = await micPromise;
          if (m && !m.__micErr) stopStreamTracks(m);
          statusText.textContent = "Olirm server is offline right now. Try again shortly.";
          startBtn.disabled = false;
          return;
        }
        activeTransport = endpoint.type;
        activeEdgeUrl = endpoint.sessionUrl || "";

        let wsUrl = endpoint.wsUrl || "";
        let edgeModel = "";
        let stream = null;
        if (activeTransport === "edge") {
          if (AUTH_REQUIRED && !isAuthenticated && !guestMode) {
            const m = await micPromise;
            if (m && !m.__micErr) stopStreamTracks(m);
            showAuthScreen("login", "Please log in to continue.", "info");
            throw new Error("Please log in to continue.");
          }
          const [micResult, sessionResult] = await Promise.all([micPromise, fetchEdgeSession()]);
          activeSessionAbort = null;
          if (micResult && micResult.__micErr) {
            throw micResult.__micErr;
          }
          stream = micResult;
          if (!stream || gen !== callGeneration || document.hidden || document.visibilityState !== "visible" || (sessionResult && sessionResult.aborted)) {
            if (stream && (document.hidden || document.visibilityState !== "visible")) {
              stopStreamTracks(stream);
            }
            startBtn.disabled = false;
            return;
          }
          const sResp = sessionResult ? sessionResult.sResp : null;
          const lastFetchErr = sessionResult ? sessionResult.lastFetchErr : null;
          if (!sResp) throw lastFetchErr || new Error("Unable to reach voice server");
          if (sResp.status === 401 && AUTH_REQUIRED) {
            if (guestMode) {
              openGuestPrompt(
                "Sign in to start live voice",
                "Your guest session and local bookmarks stay intact. Sign in or create a free account to unlock live voice calls."
              );
              throw new Error("Sign in to use live voice calls.");
            }
            handleExpiredSession();
            throw new Error("Please log in to continue.");
          }
          if (sResp.status === 429 && guestMode) {
            const errBody = await sResp.json().catch(() => ({}));
            const msg = errBody.error || "Guest voice limit reached. Sign in for higher limits!";
            openGuestPrompt("Guest voice limit reached", msg);
            throw new Error(msg);
          }
          if (!sResp.ok) throw new Error("Unable to initialize voice session");
          const sData = await sResp.json();
          if (!sData.ok || !sData.ws_url) throw new Error(sData.error || "Unable to initialize voice session");
          wsUrl = sData.ws_url;
          edgeModel = sData.model || "";
          activeTtsProvider = sData.tts_provider === "fish" ? "fish" : "gemini";
          activeSessionVoice = sData.voice || selectedVoice;
          if (typeof sData.memory_count === "number") knownMemoryCount = sData.memory_count;
          if (sData.location) Object.assign(cachedLocation, sData.location);
        } else {
          const micResult = await micPromise;
          if (micResult && micResult.__micErr) {
            throw micResult.__micErr;
          }
          stream = micResult;
          if (!stream || gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
            if (stream && (document.hidden || document.visibilityState !== "visible")) {
              stopStreamTracks(stream);
            }
            startBtn.disabled = false;
            return;
          }
        }

        if (gen !== callGeneration || document.hidden || document.visibilityState !== "visible") {
          startBtn.disabled = false;
          return;
        }
        openVoiceWebSocket(wsUrl, edgeModel, gen, false);
      } catch (err) {
        isConnectingCall = false;
        const errMsg = (err && err.message) ? err.message : "Unable to connect right now. Tap Start Call to retry.";
        const isMicErr = err && (err.name === "NotAllowedError" || err.name === "NotFoundError" || /microphone/i.test(errMsg));
        statusText.textContent = isMicErr ? ("Microphone blocked: " + errMsg) : errMsg;
        startBtn.disabled = false;
      }
    }

    function endCall(sendStop = true, endStatus = "Tap Start Call to talk", opts = {}) {
      const releaseHardware = Boolean(opts && opts.releaseHardware);
      manualEnd = true;
      isConnectingCall = false;
      isReconnecting = false;
      reconnectAttempts = 0;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      callLive = false;
      sessionReady = false;
      isMuted = false;
      ambientMicRms = 0.006;
      agentPlaybackPeakRms = 0;
      agentPlaybackStartedAt = 0;
      bargeInHotFrames = 0;
      bargeInPreRoll = [];
      bargeInAwaitingServerInterrupt = false;
      bargeInIgnoreUntil = 0;
      cancelledToolCallIds.clear();
      activeTtsProvider = "gemini";
      activeSessionVoice = "";
      flushTurnMemoryExtraction();
      activeConversationId = "";
      if (activeSessionAbort) {
        try { activeSessionAbort.abort(); } catch (_) {}
        activeSessionAbort = null;
      }
      clearPlayback();
      stopCallCamera();
      if (callTimer) { clearInterval(callTimer); callTimer = null; }
      stopTurnMonitor();
      if (telemetryTimer) { clearInterval(telemetryTimer); telemetryTimer = null; }
      if (torchTrack) { try { torchTrack.stop(); } catch (_) {} torchTrack = null; torchOn = false; }
      disconnectMicNodes();
      disconnectPlaybackNodes();
      if (analyserNode) { try { analyserNode.disconnect(); } catch (_) {} analyserNode = null; }
      if (ws) {
        const closingWs = ws;
        ws = null;
        closingWs.onclose = null;
        closingWs.onerror = null;
        closingWs.onmessage = null;
        if (sendStop && activeTransport === "ws" && closingWs.readyState === WebSocket.OPEN) {
          try { closingWs.send(JSON.stringify({ type: "stop" })); } catch (_) {}
        }
        try { closingWs.close(); } catch (_) {}
      }
      if (releaseHardware) {
        stopStreamTracks(micStream);
        micStream = null;
        if (micAudioCtx) {
          const ctxToClose = micAudioCtx;
          micAudioCtx = null;
          try {
            ctxToClose.suspend().catch(() => {});
            ctxToClose.close().catch(() => {});
          } catch (_) {}
        }
        if (playbackAudioCtx) {
          const ctxToClose = playbackAudioCtx;
          playbackAudioCtx = null;
          try {
            ctxToClose.suspend().catch(() => {});
            ctxToClose.close().catch(() => {});
          } catch (_) {}
        }
      } else {
        if (micStream) {
          try { micStream.getAudioTracks().forEach((t) => { t.enabled = false; }); } catch (_) {}
        }
        if (micAudioCtx && micAudioCtx.state === "running") {
          try { micAudioCtx.suspend().catch(() => {}); } catch (_) {}
        }
        if (playbackAudioCtx && playbackAudioCtx.state === "running") {
          try { playbackAudioCtx.suspend().catch(() => {}); } catch (_) {}
        }
      }
      try {
        if (window.speechSynthesis && window.speechSynthesis.speaking) {
          window.speechSynthesis.cancel();
        }
      } catch (_) {}
      inCallRow.classList.add("hidden");
      startBtn.classList.remove("hidden");
      startBtn.disabled = false;
      muteBtn.classList.remove("on");
      muteBtn.textContent = "Mute";
      timerPill.classList.add("hidden");
      statusText.textContent = endStatus || "Tap Start Call to talk";
    }

    function teardownAudioAndMic(_reason) {
      callGeneration++;
      endCall(true, "Tap Start Call to talk", { releaseHardware: true });
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || document.visibilityState !== "visible") {
        teardownAudioAndMic("visibilitychange");
      }
      // Strictly never auto-resume when returning to foreground.
    });
    window.addEventListener("pagehide", () => teardownAudioAndMic("pagehide"));
    window.addEventListener("beforeunload", () => teardownAudioAndMic("beforeunload"));
    window.addEventListener("freeze", () => teardownAudioAndMic("freeze"));

    startBtn.addEventListener("click", startCall);
    hangupBtn.addEventListener("click", () => endCall(true));
    muteBtn.addEventListener("click", () => {
      isMuted = !isMuted;
      muteBtn.classList.toggle("on", isMuted);
      muteBtn.textContent = isMuted ? "Unmute" : "Mute";
      if (callLive) {
        userSpokeSinceTurn = false;
        setVoiceState(isMuted ? "muted" : (isAgentPlaying() ? "speaking" : "listening"));
      }
    });
    interruptBtn.addEventListener("click", () => triggerLocalBargeIn(false));

    const AUTH_REQUIRED = Boolean(INITIAL_CFG.authRequired);
    const LEGACY_TOKEN_STORAGE_KEY = "nuvos_auth_token";
    const USER_STORAGE_KEY = "nuvos_auth_user";
    const LEGACY_CSRF_STORAGE_KEY = "olirm_csrf_token";
    // Purge any legacy bearer session token or persisted CSRF token from localStorage.
    try {
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      localStorage.removeItem(LEGACY_CSRF_STORAGE_KEY);
    } catch (_) {}
    const authShell = document.getElementById("authShell");
    const appShell = document.getElementById("appShell");
    const authChecking = document.getElementById("authChecking");
    const loginPane = document.getElementById("loginPane");
    const signupPane = document.getElementById("signupPane");
    const resetRequestPane = document.getElementById("resetRequestPane");
    const resetConfirmPane = document.getElementById("resetConfirmPane");
    const verifyEmailPane = document.getElementById("verifyEmailPane");
    const verifyEmailForm = document.getElementById("verifyEmailForm");
    const verifyEmailPwInput = document.getElementById("verifyEmailPwInput");
    const verifyEmailMessage = document.getElementById("verifyEmailMessage");
    const verifyEmailSubmitBtn = document.getElementById("verifyEmailSubmitBtn");
    const backToLoginFromVerifyLink = document.getElementById("backToLoginFromVerifyLink");
    let pendingVerifyToken = "";
    const switchToSignupLink = document.getElementById("switchToSignupLink");
    const switchToLoginLink = document.getElementById("switchToLoginLink");
    const forgotPwLink = document.getElementById("forgotPwLink");
    const backToLoginFromReqLink = document.getElementById("backToLoginFromReqLink");
    const backToLoginFromConfLink = document.getElementById("backToLoginFromConfLink");
    const loginForm = document.getElementById("loginForm");
    const signupForm = document.getElementById("signupForm");
    const resetRequestForm = document.getElementById("resetRequestForm");
    const resetConfirmForm = document.getElementById("resetConfirmForm");
    const loginIdInput = document.getElementById("loginIdInput");
    const loginPasswordInput = document.getElementById("loginPasswordInput");
    const signupNameInput = document.getElementById("signupNameInput");
    const signupIdInput = document.getElementById("signupIdInput");
    const signupPasswordInput = document.getElementById("signupPasswordInput");
    const signupConfirmInput = document.getElementById("signupConfirmInput");
    const resetLoginIdInput = document.getElementById("resetLoginIdInput");
    const resetNewPwInput = document.getElementById("resetNewPwInput");
    const resetConfirmPwInput = document.getElementById("resetConfirmPwInput");
    const loginSubmitBtn = document.getElementById("loginSubmitBtn");
    const signupSubmitBtn = document.getElementById("signupSubmitBtn");
    const resetRequestSubmitBtn = document.getElementById("resetRequestSubmitBtn");
    const resetConfirmSubmitBtn = document.getElementById("resetConfirmSubmitBtn");
    const authMessage = document.getElementById("authMessage");
    const signupMessage = document.getElementById("signupMessage");
    const resetRequestMessage = document.getElementById("resetRequestMessage");
    const resetConfirmMessage = document.getElementById("resetConfirmMessage");
    const verifyEmailResendRow = document.getElementById("verifyEmailResendRow");
    const resendVerifyBtn = document.getElementById("resendVerifyBtn");
    const loginTurnstileSlot = document.getElementById("loginTurnstileSlot");
    const signupTurnstileSlot = document.getElementById("signupTurnstileSlot");
    const resetTurnstileSlot = document.getElementById("resetTurnstileSlot");
    const logoutBtn = document.getElementById("logoutBtn");
    const googleLoginBtn = document.getElementById("googleLoginBtn");
    const googleSignupBtn = document.getElementById("googleSignupBtn");
    const appleLoginBtn = document.getElementById("appleLoginBtn");
    const appleSignupBtn = document.getElementById("appleSignupBtn");

    let isAuthenticated = false;
    let csrfToken = "";
    let authSessionEpoch = 0;
    let authGateInitialized = false;
    let hydrateInFlight = null;
    let hydrateInFlightEpoch = -1;
    let oauthProvidersLoaded = false;
    let oauthProvidersPromise = null;
    let pendingResetToken = "";
    let currentAuthPane = "login";
    let authEdgeBase = "";
    let oauthProviders = {
      google: { enabled: false, client_id: "" },
      apple: { enabled: false, client_id: "" },
      turnstile: { enabled: false, site_key: "" },
    };
    const turnstileState = {
      siteKey: "",
      scriptPromise: null,
      widgets: { login: null, signup: null, reset_request: null },
      tokens: { login: "", signup: "", reset_request: "" },
    };

    function readCookieValue(name) {
      try {
        const prefix = name + "=";
        const parts = String(document.cookie || "").split(";");
        for (let i = 0; i < parts.length; i++) {
          const item = parts[i].trim();
          if (item.startsWith(prefix)) {
            return decodeURIComponent(item.slice(prefix.length));
          }
        }
      } catch (_) {}
      return "";
    }

    function getEffectiveCsrfToken() {
      return csrfToken || readCookieValue("olirm_csrf") || "";
    }

    function setStoredCsrf(val) {
      csrfToken = String(val || "").trim();
    }

    function buildApiHeaders(withJson = false) {
      const headers = {};
      if (withJson) headers["Content-Type"] = "application/json";
      const csrf = guestMode ? "" : getEffectiveCsrfToken();
      if (guestMode) {
        headers["X-Olirm-Guest"] = "1";
      } else if (csrf) {
        headers["X-CSRF-Token"] = csrf;
      }
      return headers;
    }

    function setAuthSession(user, csrf) {
      isAuthenticated = true;
      currentUser = user || null;
      if (csrf) setStoredCsrf(csrf);
      if (user) setStoredUser(user);
      if (typeof renderAccountProfile === "function") renderAccountProfile(true);
      if (typeof syncAdmin2faVisibility === "function") syncAdmin2faVisibility();
    }

    function hasLikelyCookieSession() {
      return Boolean(readCookieValue("olirm_csrf") || readCookieValue("zyvu_csrf"));
    }

    function clearBootViewLock() {
      const docEl = document.documentElement;
      if (docEl && docEl.hasAttribute("data-boot-view")) {
        docEl.removeAttribute("data-boot-view");
      }
      if (docEl && docEl.classList && docEl.classList.contains("boot-no-transition")) {
        requestAnimationFrame(() => {
          docEl.classList.remove("boot-no-transition");
        });
      }
    }

    function expireClientCsrfCookies() {
      try {
        document.cookie = "olirm_csrf=; Path=/; Max-Age=0; SameSite=Lax";
        document.cookie = "olirm_csrf=; Path=/; Max-Age=0; Secure; SameSite=Lax";
        document.cookie = "olirm_csrf=; Path=/; Max-Age=0; Secure; SameSite=None";
        document.cookie = "zyvu_csrf=; Path=/; Max-Age=0; SameSite=Lax";
        document.cookie = "zyvu_csrf=; Path=/; Max-Age=0; Secure; SameSite=Lax";
        document.cookie = "zyvu_csrf=; Path=/; Max-Age=0; Secure; SameSite=None";
      } catch (_) {}
    }

    function applyUserPreferencesIfChanged(prefs, userId) {
      const p = prefs && typeof prefs === "object" ? prefs : null;
      if (!p) return;
      const mappedTheme = p.design_theme ? (LEGACY_THEME_MAP[p.design_theme] || p.design_theme) : activeTheme;
      const nextTheme = THEME_DISPLAY_NAMES[mappedTheme] ? mappedTheme : activeTheme;
      const nextMode = p.call_mode && ALLOWED_MODE_LIST.indexOf(p.call_mode) !== -1 ? p.call_mode : selectedCallMode;
      const nextVoice = p.voice_style && isVoiceSelectable(p.voice_style) ? p.voice_style : selectedVoice;
      let modeVoicesChanged = false;
      if (p.mode_voices && typeof p.mode_voices === "object") {
        ALLOWED_MODE_LIST.forEach((m) => {
          if (p.mode_voices[m] && isVoiceSelectable(p.mode_voices[m]) && modeVoices[m] !== p.mode_voices[m]) {
            modeVoicesChanged = true;
          }
        });
      }
      if (
        nextTheme === activeTheme &&
        nextMode === selectedCallMode &&
        nextVoice === selectedVoice &&
        !modeVoicesChanged
      ) {
        if (userId) saveScopedPreferences(userId);
        return;
      }
      applyUserPreferences(p, userId, true);
    }

    function clearAuthSession() {
      authSessionEpoch += 1;
      hydrateInFlight = null;
      hydrateInFlightEpoch = -1;
      isAuthenticated = false;
      currentUser = null;
      csrfToken = "";
      expireClientCsrfCookies();
      if (typeof syncAdmin2faVisibility === "function") syncAdmin2faVisibility();
      try {
        localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
        localStorage.removeItem(LEGACY_CSRF_STORAGE_KEY);
        localStorage.removeItem(USER_STORAGE_KEY);
      } catch (_) {}
    }

    function setStoredUser(user) {
      try {
        if (user) localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
        else localStorage.removeItem(USER_STORAGE_KEY);
      } catch (_) {}
    }

    function getStoredUser() {
      try {
        const raw = localStorage.getItem(USER_STORAGE_KEY) || "";
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    }

    function showAuthBanner(el, text, kind = "error") {
      if (!el) return;
      if (!text) {
        el.textContent = "";
        el.classList.add("hidden");
        el.classList.remove("error", "info");
        return;
      }
      el.textContent = text;
      el.classList.remove("hidden", "error", "info");
      el.classList.add(kind === "info" ? "info" : "error");
    }

    function switchAuthPane(pane) {
      const allowed = ["login", "signup", "reset_request", "reset_confirm", "verify_email"];
      currentAuthPane = allowed.includes(pane) ? pane : "login";
      if (authChecking) authChecking.classList.add("hidden");
      if (loginPane) loginPane.classList.toggle("hidden", currentAuthPane !== "login");
      if (signupPane) signupPane.classList.toggle("hidden", currentAuthPane !== "signup");
      if (resetRequestPane) resetRequestPane.classList.toggle("hidden", currentAuthPane !== "reset_request");
      if (resetConfirmPane) resetConfirmPane.classList.toggle("hidden", currentAuthPane !== "reset_confirm");
      if (verifyEmailPane) verifyEmailPane.classList.toggle("hidden", currentAuthPane !== "verify_email");
      if (currentAuthPane === "signup" && typeof setSignupStep === "function") setSignupStep(1);
      if (verifyEmailResendRow && currentAuthPane !== "login") {
        verifyEmailResendRow.classList.add("hidden");
      }
      showAuthBanner(authMessage, "");
      showAuthBanner(signupMessage, "");
      showAuthBanner(resetRequestMessage, "");
      showAuthBanner(resetConfirmMessage, "");
      showAuthBanner(verifyEmailMessage, "");
      renderActiveTurnstileWidget();
    }

    function showAuthScreen(pane = "login", bannerMsg = "", bannerKind = "info") {
      closeGuestPrompt();
      if (appShell) appShell.classList.add("hidden");
      if (authShell) authShell.classList.remove("hidden");
      clearBootViewLock();
      ensureAuthEdgeBase()
        .then((eb) => loadOAuthProviders(eb || getDefaultEdgeOrigin()))
        .catch(() => {});
      switchAuthPane(pane);
      updateGuestContinueLabels();
      const targetEl =
        pane === "signup"
          ? signupMessage
          : pane === "reset_request"
          ? resetRequestMessage
          : pane === "reset_confirm"
          ? resetConfirmMessage
          : pane === "verify_email"
          ? verifyEmailMessage
          : authMessage;
      if (bannerMsg) showAuthBanner(targetEl, bannerMsg, bannerKind);
    }

    function openAuthFromGuest(pane = "login") {
      closeGuestPrompt();
      if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
      teardownAudioAndMic("guest-open-auth");
      showAuthScreen(pane);
    }

    function enterGuestMode() {
      const enteringFromHidden = Boolean(appShell && appShell.classList.contains("hidden"));
      setStoredGuestMode(true);
      currentUser = null;
      if (typeof syncAdmin2faVisibility === "function") syncAdmin2faVisibility();
      const guestPrefs = loadScopedPreferences("guest");
      if (guestPrefs) {
        applyUserPreferences(guestPrefs, "guest", enteringFromHidden);
      } else {
        modeVoices = {
          assistant: MODE_CONFIG.assistant.defaultVoice,
          tutor: MODE_CONFIG.tutor.defaultVoice,
          translator: MODE_CONFIG.translator.defaultVoice,
        };
        selectedCallMode = "assistant";
        selectedVoice = MODE_CONFIG.assistant.defaultVoice;
        applyDesignTheme("light", false, enteringFromHidden);
        refreshPickerChips();
      }
      closeGuestPrompt();
      if (authChecking) authChecking.classList.add("hidden");
      if (authShell) authShell.classList.add("hidden");
      if (appShell) appShell.classList.remove("hidden");
      clearBootViewLock();
      if (railLogoutBtn) railLogoutBtn.classList.remove("hidden");
      syncGuestUiChrome();
      if (!callLive && !isConnectingCall && statusText) {
        statusText.textContent = "Tap Start Call to talk";
      }
    }

    function performLogoutFlow(pane = "login", bannerMsg = "", bannerKind = "info", reason = "logout", apiPath = "") {
      const wasAuthenticated = isAuthenticated;
      const savedCsrf = getEffectiveCsrfToken();
      setStoredGuestMode(false);
      if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
      // Immediately hide #appShell and reveal #authShell BEFORE resetting theme/state (zero flash)
      showAuthScreen(pane, bannerMsg, bannerKind);
      teardownAudioAndMic(reason);
      resetClientAccountState();
      if (apiPath && wasAuthenticated) {
        ensureAuthEdgeBase()
          .then((edgeBase) => {
            if (!edgeBase) return;
            const headers = {};
            if (savedCsrf) headers["X-CSRF-Token"] = savedCsrf;
            fetchWithTimeout(`${edgeBase}${apiPath}`, {
              method: "POST",
              credentials: "include",
              keepalive: true,
              headers,
            }, 4000).catch(() => {});
          })
          .catch(() => {});
      }
    }

    function handleExpiredSession() {
      if (guestMode) return;
      performLogoutFlow("login", "Please log in to continue.", "info", "session-expired", "");
    }

    function enterApp(user, serverPrefs) {
      const enteringFromHidden = Boolean(appShell && appShell.classList.contains("hidden"));
      setStoredGuestMode(false);
      try { localStorage.setItem(ONBOARDED_STORAGE_KEY, "1"); } catch (_) {}
      currentUser = user || null;
      if (user) setStoredUser(user);
      if (typeof renderAccountProfile === "function") renderAccountProfile(true);
      if (typeof syncAdmin2faVisibility === "function") syncAdmin2faVisibility();
      if (serverPrefs) {
        applyUserPreferences(serverPrefs, user && user.id, enteringFromHidden);
      } else if (user && user.id) {
        const cachedPrefs = loadScopedPreferences(user.id);
        if (cachedPrefs) {
          applyUserPreferences(cachedPrefs, user.id, enteringFromHidden);
        } else {
          modeVoices = {
            assistant: MODE_CONFIG.assistant.defaultVoice,
            tutor: MODE_CONFIG.tutor.defaultVoice,
            translator: MODE_CONFIG.translator.defaultVoice,
          };
          selectedCallMode = "assistant";
          selectedVoice = MODE_CONFIG.assistant.defaultVoice;
          applyDesignTheme("light", false, enteringFromHidden);
          refreshPickerChips();
        }
      }
      closeGuestPrompt();
      if (authChecking) authChecking.classList.add("hidden");
      if (authShell) authShell.classList.add("hidden");
      if (appShell) appShell.classList.remove("hidden");
      clearBootViewLock();
      if (railLogoutBtn) {
        railLogoutBtn.classList.toggle("hidden", !AUTH_REQUIRED);
      }
      syncGuestUiChrome();
      if (!callLive && !isConnectingCall && statusText) {
        statusText.textContent = "Tap Start Call to talk";
      }
    }

    function fetchWithTimeout(url, opts = {}, timeoutMs = 4500) {
      if (!window.AbortController) return fetch(url, opts);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
    }

    let edgeBaseRefreshStarted = false;
    async function ensureAuthEdgeBase() {
      if (authEdgeBase) return authEdgeBase;
      if (AUTH_REQUIRED) {
        if (location.protocol === "https:" && location.hostname.endsWith(".pages.dev")) {
          authEdgeBase = location.origin;
          return authEdgeBase;
        }
        authEdgeBase = getDefaultEdgeOrigin();
        if (!edgeBaseRefreshStarted) {
          edgeBaseRefreshStarted = true;
          fetchWithTimeout(`./backend.json?t=${Date.now()}`, { cache: "no-store" }, 2000)
            .then((r) => (r.ok ? r.json() : null))
            .then((cfg) => {
              if (cfg && cfg.session_url) {
                try {
                  const parsed = new URL(String(cfg.session_url).trim());
                  if (parsed.protocol === "https:" && parsed.hostname === "olirm.pages.dev") {
                    authEdgeBase = parsed.origin;
                  }
                } catch (_) {}
              }
            })
            .catch(() => {});
        }
        return authEdgeBase;
      }
      const ep = await resolveEndpoint();
      if (ep && ep.type === "edge" && ep.sessionUrl) {
        authEdgeBase = ep.sessionUrl;
        return authEdgeBase;
      }
      return "";
    }

    function getTurnstileSlotForPane(pane) {
      if (pane === "login") return loginTurnstileSlot;
      if (pane === "signup") return signupTurnstileSlot;
      if (pane === "reset_request") return resetTurnstileSlot;
      return null;
    }

    function loadTurnstileScript() {
      if (window.turnstile && typeof window.turnstile.render === "function") {
        return Promise.resolve(true);
      }
      if (turnstileState.scriptPromise) return turnstileState.scriptPromise;
      turnstileState.scriptPromise = new Promise((resolve) => {
        const s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        s.defer = true;
        s.onload = () => resolve(Boolean(window.turnstile));
        s.onerror = () => {
          turnstileState.scriptPromise = null;
          resolve(false);
        };
        document.head.appendChild(s);
      });
      return turnstileState.scriptPromise;
    }

    async function renderActiveTurnstileWidget() {
      const siteKey = turnstileState.siteKey;
      const slots = [loginTurnstileSlot, signupTurnstileSlot, resetTurnstileSlot];
      if (!siteKey) {
        slots.forEach((el) => { if (el) el.classList.add("hidden"); });
        return;
      }
      const pane = currentAuthPane;
      const slot = getTurnstileSlotForPane(pane);
      if (!slot) return;
      slot.classList.remove("hidden");
      const loaded = await loadTurnstileScript();
      if (!loaded || !window.turnstile || currentAuthPane !== pane) return;
      if (turnstileState.widgets[pane] !== null) return;
      try {
        turnstileState.widgets[pane] = window.turnstile.render(slot, {
          sitekey: siteKey,
          theme: "auto",
          callback: (tok) => {
            turnstileState.tokens[pane] = String(tok || "");
          },
          "expired-callback": () => {
            turnstileState.tokens[pane] = "";
          },
          "error-callback": () => {
            turnstileState.tokens[pane] = "";
          },
        });
      } catch (_) {}
    }

    function resetTurnstileWidget(pane) {
      turnstileState.tokens[pane] = "";
      const wid = turnstileState.widgets[pane];
      if (wid !== null && window.turnstile && typeof window.turnstile.reset === "function") {
        try { window.turnstile.reset(wid); } catch (_) {}
      }
    }

    async function loadOAuthProviders(edgeBase) {
      if (!edgeBase || oauthProvidersLoaded) return;
      if (oauthProvidersPromise) return oauthProvidersPromise;
      oauthProvidersPromise = (async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const r = await fetchWithTimeout(`${edgeBase}/api/auth/providers`, { cache: "no-store" }, 4000);
            if (r.ok) {
              const data = await r.json();
              if (data.google) oauthProviders.google = data.google;
              if (data.apple) oauthProviders.apple = data.apple;
              if (data.turnstile) {
                oauthProviders.turnstile = data.turnstile;
                turnstileState.siteKey =
                  data.turnstile.enabled && data.turnstile.site_key
                    ? String(data.turnstile.site_key).trim()
                    : "";
                renderActiveTurnstileWidget();
              }
              const showApple = Boolean(data.apple && data.apple.enabled);
              if (appleLoginBtn) appleLoginBtn.classList.toggle("hidden", !showApple);
              if (appleSignupBtn) appleSignupBtn.classList.toggle("hidden", !showApple);
              oauthProvidersLoaded = true;
              return;
            }
          } catch (_) {}
          if (attempt === 0) await new Promise((res) => setTimeout(res, 300));
        }
      })().finally(() => {
        oauthProvidersPromise = null;
      });
      return oauthProvidersPromise;
    }

    let socialAuthInFlight = false;
    function resetSocialButtons() {
      socialAuthInFlight = false;
      [googleLoginBtn, googleSignupBtn, appleLoginBtn, appleSignupBtn].forEach((b) => {
        if (!b) return;
        b.disabled = false;
        b.style.opacity = "";
      });
    }

    async function handleSocialAuthClick(providerName) {
      if (socialAuthInFlight) return;
      const bannerEl = currentAuthPane === "signup" ? signupMessage : authMessage;
      showAuthBanner(bannerEl, "");
      const edgeBase = await ensureAuthEdgeBase();
      if (!edgeBase) {
        showAuthBanner(bannerEl, "Authentication server is unreachable right now.", "error");
        return;
      }
      if (providerName === "apple") {
        if (!oauthProviders.apple || !oauthProviders.apple.enabled) {
          await loadOAuthProviders(edgeBase);
        }
        if (!oauthProviders.apple || !oauthProviders.apple.enabled) {
          showAuthBanner(
            bannerEl,
            "Apple Sign-In is not connected yet. Please use your Login ID and password.",
            "info"
          );
          return;
        }
      }
      socialAuthInFlight = true;
      [googleLoginBtn, googleSignupBtn, appleLoginBtn, appleSignupBtn].forEach((b) => {
        if (!b) return;
        b.disabled = true;
        b.style.opacity = "0.7";
      });
      teardownAudioAndMic("oauth-redirect");
      const returnTo = location.origin + location.pathname;
      const prov = oauthProviders[providerName] || {};
      const startPath = prov.start_url || `/api/auth/${providerName}/start`;
      const dest = `${edgeBase}${startPath}?return_to=${encodeURIComponent(returnTo)}`;
      window.location.assign(dest);
    }

    document.querySelectorAll("[data-pw-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.getAttribute("data-pw-target") || "");
        if (!target) return;
        const hidden = target.type === "password";
        target.type = hidden ? "text" : "password";
        btn.textContent = hidden ? "Hide" : "Show";
      });
    });

    if (switchToSignupLink) {
      switchToSignupLink.addEventListener("click", () => switchAuthPane("signup"));
    }
    if (switchToLoginLink) {
      switchToLoginLink.addEventListener("click", () => switchAuthPane("login"));
    }
    if (forgotPwLink) {
      forgotPwLink.addEventListener("click", () => switchAuthPane("reset_request"));
    }
    if (backToLoginFromReqLink) {
      backToLoginFromReqLink.addEventListener("click", () => switchAuthPane("login"));
    }
    if (backToLoginFromConfLink) {
      backToLoginFromConfLink.addEventListener("click", () => {
        pendingResetToken = "";
        switchAuthPane("login");
      });
    }
    if (googleLoginBtn) googleLoginBtn.addEventListener("click", () => handleSocialAuthClick("google"));
    if (googleSignupBtn) googleSignupBtn.addEventListener("click", () => handleSocialAuthClick("google"));
    if (appleLoginBtn) appleLoginBtn.addEventListener("click", () => handleSocialAuthClick("apple"));
    if (appleSignupBtn) appleSignupBtn.addEventListener("click", () => handleSocialAuthClick("apple"));
    if (guestContinueBtn) guestContinueBtn.addEventListener("click", () => enterGuestMode());
    if (guestContinueSignupBtn) guestContinueSignupBtn.addEventListener("click", () => enterGuestMode());
    if (guestBadgePill) {
      guestBadgePill.addEventListener("click", (e) => {
        e.stopPropagation();
        openRailPanel("account", false);
      });
    }
    if (topSignInBtn) {
      topSignInBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openAuthFromGuest("login");
      });
    }
    if (guestDrawerSignInBtn) {
      guestDrawerSignInBtn.addEventListener("click", () => openAuthFromGuest("login"));
    }
    if (guestDrawerSignupBtn) {
      guestDrawerSignupBtn.addEventListener("click", () => openAuthFromGuest("signup"));
    }
    if (guestClearLocalBtn) {
      guestClearLocalBtn.addEventListener("click", () => {
        try {
          localStorage.removeItem(GUEST_BOOKMARKS_STORAGE_KEY);
          localStorage.removeItem(GUEST_CHATS_STORAGE_KEY);
          localStorage.removeItem("olirm_prefs_guest");
        } catch (_) {}
        activeConversationId = "";
        viewingConversationId = "";
        viewingConversationData = null;
        if (typeof resetPaperAiState === "function") resetPaperAiState();
        updateBookmarkCountUi(0);
        if (activePanelName === "resources") renderResources();
        if (activePanelName === "chats") loadChatConversations("");
        setStoredGuestMode(false);
        if (typeof toggleAccountPopover === "function") toggleAccountPopover(false);
        showAuthScreen("login", "Local guest data cleared.", "info");
      });
    }
    if (guestChatSyncBtn) {
      guestChatSyncBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openGuestPrompt(
          "Save chat history permanently",
          "Guest chats only stay in this browser. Sign in or create a free Olirm account to save your chats permanently and access them on any device — your current guest session stays intact."
        );
      });
    }
    if (guestResSyncBtn) {
      guestResSyncBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openGuestPrompt(
          "Sync bookmarks across devices",
          "Guest bookmarks are saved locally on this device. Sign in or create a free Olirm account to keep your study history and account preferences synced everywhere — your current guest session stays intact."
        );
      });
    }
    if (guestPromptBackdrop) guestPromptBackdrop.addEventListener("click", (e) => { e.stopPropagation(); closeGuestPrompt(); });
    if (guestPromptModal) guestPromptModal.addEventListener("click", (e) => e.stopPropagation());
    if (guestPromptCloseBtn) guestPromptCloseBtn.addEventListener("click", () => closeGuestPrompt());
    if (guestPromptStayBtn) guestPromptStayBtn.addEventListener("click", () => closeGuestPrompt());
    if (guestPromptSignInBtn) guestPromptSignInBtn.addEventListener("click", () => openAuthFromGuest("login"));
    if (guestPromptSignupBtn) guestPromptSignupBtn.addEventListener("click", () => openAuthFromGuest("signup"));

    if (resendVerifyBtn) {
      resendVerifyBtn.addEventListener("click", async () => {
        const loginId = (loginIdInput && loginIdInput.value || "").trim();
        if (!loginId || !loginId.includes("@")) {
          showAuthBanner(authMessage, "Enter your email address above first.", "error");
          return;
        }
        resendVerifyBtn.disabled = true;
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach server.");
          const payload = { login_id: loginId };
          if (turnstileState.tokens.login) payload.turnstile_token = turnstileState.tokens.login;
          const res = await fetch(`${edgeBase}/api/auth/verify-email/resend`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          showAuthBanner(
            authMessage,
            data.message || "If an unverified account exists for that email, a fresh verification link has been sent.",
            res.ok ? "info" : "error"
          );
          resetTurnstileWidget("login");
        } catch (err) {
          showAuthBanner(authMessage, err.message || "Unable to resend verification link right now.", "error");
        } finally {
          resendVerifyBtn.disabled = false;
        }
      });
    }

    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        showAuthBanner(authMessage, "");
        if (verifyEmailResendRow) verifyEmailResendRow.classList.add("hidden");
        const loginId = (loginIdInput.value || "").trim();
        const password = loginPasswordInput.value || "";
        if (!loginId || !password) {
          showAuthBanner(authMessage, "Please enter your login ID and password.", "error");
          return;
        }
        loginSubmitBtn.disabled = true;
        loginSubmitBtn.textContent = "Logging in...";
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach login server.");
          const bodyObj = { login_id: loginId, password };
          if (turnstileState.tokens.login) bodyObj.turnstile_token = turnstileState.tokens.login;
          const res = await fetch(`${edgeBase}/api/auth/login`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyObj),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            if (data.verification_required && verifyEmailResendRow) {
              verifyEmailResendRow.classList.remove("hidden");
            }
            resetTurnstileWidget("login");
            showAuthBanner(authMessage, data.error || "Incorrect login ID or password. Please try again.", "error");
            return;
          }
          setAuthSession(data.user, data.csrf_token);
          resetTurnstileWidget("login");
          loginPasswordInput.value = "";
          enterApp(data.user, data.preferences);
        } catch (err) {
          resetTurnstileWidget("login");
          showAuthBanner(authMessage, err.message || "Unable to log in right now.", "error");
        } finally {
          loginSubmitBtn.disabled = false;
          loginSubmitBtn.textContent = "Log In";
        }
      });
    }

    const rpwReqLen = document.getElementById("rpwReqLen");
    const rpwReqUpper = document.getElementById("rpwReqUpper");
    const rpwReqLower = document.getElementById("rpwReqLower");
    const rpwReqSpecial = document.getElementById("rpwReqSpecial");

    function updateResetPasswordChecklist() {
      const val = resetNewPwInput ? resetNewPwInput.value || "" : "";
      const c = checkStrongPassword(val);
      if (rpwReqLen) rpwReqLen.classList.toggle("met", c.len);
      if (rpwReqUpper) rpwReqUpper.classList.toggle("met", c.upper);
      if (rpwReqLower) rpwReqLower.classList.toggle("met", c.lower);
      if (rpwReqSpecial) rpwReqSpecial.classList.toggle("met", c.special);
      return c.len && c.upper && c.lower && c.special;
    }
    if (resetNewPwInput) {
      resetNewPwInput.addEventListener("input", updateResetPasswordChecklist);
    }

    if (resetRequestForm) {
      resetRequestForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        showAuthBanner(resetRequestMessage, "");
        const loginId = (resetLoginIdInput && resetLoginIdInput.value || "").trim();
        if (!loginId || loginId.length < 3) {
          showAuthBanner(resetRequestMessage, "Please enter your email or Login ID.", "error");
          return;
        }
        resetRequestSubmitBtn.disabled = true;
        resetRequestSubmitBtn.textContent = "Sending...";
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach server.");
          const bodyObj = { login_id: loginId };
          if (turnstileState.tokens.reset_request) bodyObj.turnstile_token = turnstileState.tokens.reset_request;
          const res = await fetch(`${edgeBase}/api/auth/password-reset/request`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyObj),
          });
          const data = await res.json().catch(() => ({}));
          resetTurnstileWidget("reset_request");
          showAuthBanner(
            resetRequestMessage,
            data.message || "If an account exists for that email or login ID, a password reset link has been prepared.",
            res.ok ? "info" : "error"
          );
        } catch (err) {
          showAuthBanner(resetRequestMessage, err.message || "Unable to send reset request right now.", "error");
        } finally {
          resetRequestSubmitBtn.disabled = false;
          resetRequestSubmitBtn.textContent = "Send Reset Link";
        }
      });
    }

    if (resetConfirmForm) {
      resetConfirmForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        showAuthBanner(resetConfirmMessage, "");
        const newPw = resetNewPwInput ? resetNewPwInput.value || "" : "";
        const confirmPw = resetConfirmPwInput ? resetConfirmPwInput.value || "" : "";
        if (!pendingResetToken) {
          showAuthBanner(resetConfirmMessage, "Reset link is missing or expired.", "error");
          return;
        }
        if (!updateResetPasswordChecklist()) {
          showAuthBanner(
            resetConfirmMessage,
            "Password must be at least 8 characters with 1 uppercase letter, 1 lowercase letter, and 1 special character.",
            "error"
          );
          return;
        }
        if (newPw !== confirmPw) {
          showAuthBanner(resetConfirmMessage, "Passwords do not match.", "error");
          return;
        }
        resetConfirmSubmitBtn.disabled = true;
        resetConfirmSubmitBtn.textContent = "Updating...";
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach server.");
          const res = await fetch(`${edgeBase}/api/auth/password-reset/confirm`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: pendingResetToken, new_password: newPw }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            showAuthBanner(resetConfirmMessage, data.error || "Reset link is invalid or expired.", "error");
            return;
          }
          pendingResetToken = "";
          if (resetNewPwInput) resetNewPwInput.value = "";
          if (resetConfirmPwInput) resetConfirmPwInput.value = "";
          updateResetPasswordChecklist();
          clearAuthSession();
          showAuthScreen("login", data.message || "Password updated. Please log in.", "info");
        } catch (err) {
          showAuthBanner(resetConfirmMessage, err.message || "Unable to update password right now.", "error");
        } finally {
          resetConfirmSubmitBtn.disabled = false;
          resetConfirmSubmitBtn.textContent = "Update Password";
        }
      });
    }

    const pwReqLen = document.getElementById("pwReqLen");
    const pwReqUpper = document.getElementById("pwReqUpper");
    const pwReqLower = document.getElementById("pwReqLower");
    const pwReqSpecial = document.getElementById("pwReqSpecial");

    function checkStrongPassword(pw) {
      const s = String(pw || "");
      return {
        len: s.length >= 8 && s.length <= 128,
        upper: /[A-Z]/.test(s),
        lower: /[a-z]/.test(s),
        special: /[^A-Za-z0-9]/.test(s),
      };
    }

    function updatePasswordChecklist() {
      const val = signupPasswordInput ? signupPasswordInput.value || "" : "";
      const c = checkStrongPassword(val);
      if (pwReqLen) pwReqLen.classList.toggle("met", c.len);
      if (pwReqUpper) pwReqUpper.classList.toggle("met", c.upper);
      if (pwReqLower) pwReqLower.classList.toggle("met", c.lower);
      if (pwReqSpecial) pwReqSpecial.classList.toggle("met", c.special);
      return c.len && c.upper && c.lower && c.special;
    }

    if (signupPasswordInput) {
      signupPasswordInput.addEventListener("input", updatePasswordChecklist);
    }

    if (signupForm) {
      signupForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        showAuthBanner(signupMessage, "");
        const fullName = (signupNameInput.value || "").trim();
        const loginId = (signupIdInput.value || "").trim();
        const password = signupPasswordInput.value || "";
        const confirmPw = signupConfirmInput.value || "";
        if (!fullName) {
          showAuthBanner(signupMessage, "Please enter your full name.", "error");
          return;
        }
        if (!loginId || loginId.length < 3) {
          showAuthBanner(signupMessage, "Please enter a valid email or Login ID (at least 3 characters).", "error");
          return;
        }
        if (!updatePasswordChecklist()) {
          showAuthBanner(
            signupMessage,
            "Password must be at least 8 characters with 1 uppercase letter, 1 lowercase letter, and 1 special character.",
            "error"
          );
          return;
        }
        if (password !== confirmPw) {
          showAuthBanner(signupMessage, "Passwords do not match.", "error");
          return;
        }
        signupSubmitBtn.disabled = true;
        signupSubmitBtn.textContent = "Creating account...";
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach signup server.");
          const bodyObj = { full_name: fullName, login_id: loginId, password };
          if (turnstileState.tokens.signup) bodyObj.turnstile_token = turnstileState.tokens.signup;
          const res = await fetch(`${edgeBase}/api/auth/signup`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyObj),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            resetTurnstileWidget("signup");
            showAuthBanner(signupMessage, data.error || "Unable to create account.", "error");
            return;
          }
          signupPasswordInput.value = "";
          signupConfirmInput.value = "";
          updatePasswordChecklist();
          resetTurnstileWidget("signup");
          if (data.verification_required) {
            if (loginIdInput) loginIdInput.value = loginId;
            showAuthScreen(
              "login",
              data.message || "Account created! Please check your email and verify your address before logging in.",
              "info"
            );
            if (verifyEmailResendRow) verifyEmailResendRow.classList.remove("hidden");
            return;
          }
          setAuthSession(data.user, data.csrf_token);
          enterApp(data.user, data.preferences);
        } catch (err) {
          resetTurnstileWidget("signup");
          showAuthBanner(signupMessage, err.message || "Unable to sign up right now.", "error");
        } finally {
          signupSubmitBtn.disabled = false;
          signupSubmitBtn.textContent = "Create Account";
        }
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", () => {
        performLogoutFlow("login", "You have logged out.", "info", "logout", "/api/auth/logout");
      });
    }

    function consumeAuthHashParams() {
      const rawHash = String(location.hash || "").replace(/^#/, "");
      if (!rawHash) {
        return { error: "", resetToken: "", verifyToken: "", hadFreshAuth: false, hashPrefs: null };
      }
      const params = new URLSearchParams(rawHash);
      const legacyHashToken = params.get("auth_token") || "";
      const hashAuthOk = params.get("auth_ok") || "";
      const hashError = params.get("auth_error") || "";
      const hashReset = params.get("reset_token") || "";
      const hashVerify = params.get("verify_token") || "";
      const hashTheme = params.get("auth_theme") || "";
      const hashVoice = params.get("auth_voice") || "";
      const hashMode = params.get("auth_mode") || "";
      if (legacyHashToken || hashAuthOk || hashError || hashReset || hashVerify || hashTheme || hashVoice || hashMode) {
        try {
          history.replaceState(null, "", location.pathname + location.search);
        } catch (_) {
          location.hash = "";
        }
      }
      const hashPrefs = (hashTheme || hashVoice || hashMode)
        ? {
            design_theme: hashTheme || undefined,
            voice_style: hashVoice || undefined,
            call_mode: hashMode || undefined,
          }
        : null;
      return {
        error: hashError,
        resetToken: hashReset,
        verifyToken: hashVerify,
        hadFreshAuth: hashAuthOk === "1" || Boolean(legacyHashToken),
        hashPrefs,
      };
    }

    function openVerifyEmailPane(verifyToken) {
      pendingVerifyToken = String(verifyToken || "").trim();
      if (verifyEmailPwInput) verifyEmailPwInput.value = "";
      showAuthScreen("verify_email");
    }

    if (backToLoginFromVerifyLink) {
      backToLoginFromVerifyLink.addEventListener("click", () => {
        pendingVerifyToken = "";
        if (verifyEmailPwInput) verifyEmailPwInput.value = "";
        switchAuthPane("login");
      });
    }

    if (verifyEmailForm) {
      verifyEmailForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        showAuthBanner(verifyEmailMessage, "");
        const password = verifyEmailPwInput ? verifyEmailPwInput.value || "" : "";
        if (!pendingVerifyToken) {
          showAuthBanner(verifyEmailMessage, "Verification link is missing or expired.", "error");
          return;
        }
        if (!password) {
          showAuthBanner(verifyEmailMessage, "Please enter your account password to verify your email.", "error");
          if (verifyEmailPwInput) verifyEmailPwInput.focus();
          return;
        }
        if (verifyEmailSubmitBtn) {
          verifyEmailSubmitBtn.disabled = true;
          verifyEmailSubmitBtn.textContent = "Verifying...";
        }
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase) throw new Error("Unable to reach server.");
          const res = await fetchWithTimeout(`${edgeBase}/api/auth/verify-email`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: pendingVerifyToken, password }),
          }, 6000);
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            pendingVerifyToken = "";
            if (verifyEmailPwInput) verifyEmailPwInput.value = "";
            clearAuthSession();
            showAuthScreen(
              "login",
              data.message || "Your email is verified and older sessions were signed out. Please sign in to continue.",
              "info"
            );
            if (verifyEmailResendRow) verifyEmailResendRow.classList.add("hidden");
          } else {
            showAuthBanner(
              verifyEmailMessage,
              data.error || "Incorrect password or invalid verification link.",
              "error"
            );
          }
        } catch (_) {
          showAuthBanner(verifyEmailMessage, "Unable to verify email right now. Please try again.", "error");
        } finally {
          if (verifyEmailSubmitBtn) {
            verifyEmailSubmitBtn.disabled = false;
            verifyEmailSubmitBtn.textContent = "Verify Email";
          }
        }
      });
    }

    function showAuthCheckingScreen() {
      if (appShell) appShell.classList.add("hidden");
      if (authShell) authShell.classList.remove("hidden");
      clearBootViewLock();
      if (loginPane) loginPane.classList.add("hidden");
      if (signupPane) signupPane.classList.add("hidden");
      if (resetRequestPane) resetRequestPane.classList.add("hidden");
      if (resetConfirmPane) resetConfirmPane.classList.add("hidden");
      if (verifyEmailPane) verifyEmailPane.classList.add("hidden");
      if (authChecking) authChecking.classList.remove("hidden");
    }

    function enterWithCookieAndPrefs(edgeBase, hashPrefs) {
      const epoch = authSessionEpoch;
      const storedUser = getStoredUser();
      const cachedPrefs = (storedUser && storedUser.id) ? loadScopedPreferences(storedUser.id) : null;
      if (storedUser || hashPrefs || hasLikelyCookieSession()) {
        isAuthenticated = true;
        enterApp(storedUser, hashPrefs || cachedPrefs);
        hydrateSessionInBackground(edgeBase, epoch);
        return;
      }
      showAuthCheckingScreen();
      fetchWithTimeout(`${edgeBase}/api/auth/me`, {
        credentials: "include",
        cache: "no-store",
      }, 12000)
        .then(async (res) => {
          if (authSessionEpoch !== epoch) return;
          if (res.status === 401) {
            handleExpiredSession();
            return;
          }
          if (res.ok) {
            const data = await res.json();
            if (authSessionEpoch !== epoch) return;
            if (data.ok && data.user) {
              setAuthSession(data.user, data.csrf_token);
              enterApp(data.user, data.preferences);
              return;
            }
          }
          showAuthScreen("login");
        })
        .catch(() => {
          if (authSessionEpoch === epoch) showAuthScreen("login");
        });
    }

    function hydrateSessionInBackground(edgeBase, expectedEpoch) {
      if (!edgeBase) return Promise.resolve();
      if (hydrateInFlight && hydrateInFlightEpoch === expectedEpoch) {
        return hydrateInFlight;
      }
      hydrateInFlightEpoch = expectedEpoch;
      hydrateInFlight = fetchWithTimeout(`${edgeBase}/api/auth/me`, {
        credentials: "include",
        cache: "no-store",
      }, 12000)
        .then(async (res) => {
          if (authSessionEpoch !== expectedEpoch) return;
          if (res.status === 401) {
            handleExpiredSession();
            return;
          }
          if (res.ok) {
            const data = await res.json();
            if (authSessionEpoch !== expectedEpoch) return;
            if (data.ok && data.user) {
              setAuthSession(data.user, data.csrf_token);
              if (data.preferences) applyUserPreferencesIfChanged(data.preferences, data.user.id);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (hydrateInFlightEpoch === expectedEpoch) {
            hydrateInFlight = null;
          }
        });
      return hydrateInFlight;
    }

    function checkCookieSessionInBackground(edgeBase) {
      if (!edgeBase || !AUTH_REQUIRED || isAuthenticated || guestMode) return;
      const epoch = authSessionEpoch;
      fetchWithTimeout(`${edgeBase}/api/auth/me`, {
        credentials: "include",
        cache: "no-store",
      }, 12000)
        .then(async (res) => {
          if (authSessionEpoch !== epoch || isAuthenticated || guestMode || !res.ok) return;
          const data = await res.json();
          if (authSessionEpoch !== epoch || isAuthenticated || guestMode) return;
          if (data.ok && data.user) {
            setAuthSession(data.user, data.csrf_token);
            enterApp(data.user, data.preferences);
          }
        })
        .catch(() => {});
    }

    function runAuthGate() {
      authGateInitialized = true;
      resetSocialButtons();
      if (!AUTH_REQUIRED) {
        enterApp(null);
        return;
      }
      const hashResult = consumeAuthHashParams();
      const edgeBase = authEdgeBase || getDefaultEdgeOrigin();
      ensureAuthEdgeBase().catch(() => {});

      if (hashResult.verifyToken) {
        // Do NOT verify on page load — ask user to confirm with their account password first.
        openVerifyEmailPane(hashResult.verifyToken);
        return;
      }
      if (hashResult.resetToken) {
        pendingResetToken = hashResult.resetToken;
        showAuthScreen("reset_confirm");
        return;
      }
      if (hashResult.hadFreshAuth) {
        enterWithCookieAndPrefs(edgeBase, hashResult.hashPrefs);
        return;
      }
      if (!hashResult.error && (isAuthenticated || hasLikelyCookieSession())) {
        enterWithCookieAndPrefs(edgeBase, hashResult.hashPrefs);
        return;
      }

      if (!hashResult.error && isStoredGuestMode()) {
        enterGuestMode();
        return;
      }

      if (hashResult.error) {
        showAuthScreen("login", hashResult.error, "error");
      } else {
        showAuthScreen("login");
      }
      let wasOnboarded = false;
      try { wasOnboarded = localStorage.getItem(ONBOARDED_STORAGE_KEY) === "1"; } catch (_) {}
      if (!hashResult.error && wasOnboarded) {
        checkCookieSessionInBackground(edgeBase);
      }
    }

    window.addEventListener("pageshow", (ev) => {
      resetSocialButtons();
      const hr = consumeAuthHashParams();
      if (hr.hadFreshAuth || hr.error || hr.resetToken || hr.verifyToken) {
        if (hr.verifyToken) {
          openVerifyEmailPane(hr.verifyToken);
          return;
        }
        if (hr.hadFreshAuth) {
          enterWithCookieAndPrefs(authEdgeBase || getDefaultEdgeOrigin(), hr.hashPrefs);
          return;
        }
        if (hr.resetToken) {
          pendingResetToken = hr.resetToken;
          showAuthScreen("reset_confirm");
          return;
        }
        if (hr.error) {
          showAuthScreen("login", hr.error, "error");
          return;
        }
      }
      const bothHidden =
        authShell &&
        appShell &&
        authShell.classList.contains("hidden") &&
        appShell.classList.contains("hidden");
      if (ev.persisted) {
        if (appShell && !appShell.classList.contains("hidden") && isAuthenticated && !guestMode) {
          hydrateSessionInBackground(authEdgeBase || getDefaultEdgeOrigin(), authSessionEpoch);
          return;
        }
        if (appShell && !appShell.classList.contains("hidden") && guestMode) {
          return;
        }
        if (bothHidden) {
          runAuthGate();
        }
        return;
      }
      if (!authGateInitialized && bothHidden) {
        runAuthGate();
      }
    });

    window.addEventListener("hashchange", () => {
      const hr = consumeAuthHashParams();
      if (hr.verifyToken) {
        openVerifyEmailPane(hr.verifyToken);
        return;
      }
      if (hr.hadFreshAuth) {
        enterWithCookieAndPrefs(authEdgeBase || getDefaultEdgeOrigin(), hr.hashPrefs);
        return;
      }
      if (hr.resetToken) {
        pendingResetToken = hr.resetToken;
        showAuthScreen("reset_confirm");
        return;
      }
      if (hr.error) {
        showAuthScreen("login", hr.error, "error");
      }
    });

    // Mascot tap reactions are handled inside the 3D orb renderer (never starts a call on click).

    // Reactive Live Audio Waveform Renderer
    (function initVoiceWaveform() {
      const waveCanvas = document.getElementById("voiceWaveCanvas");
      if (!waveCanvas) return;
      const ctx = waveCanvas.getContext("2d");
      if (!ctx) return;
      const bars = 36;
      let phase = 0;
      let lastWaveTs = 0;

      function drawWave(now) {
        requestAnimationFrame(drawWave);
        if (document.hidden || (appShell && appShell.classList.contains("hidden")) || (isDrawerOpen() && !callLive)) return;
        if (!callLive && now && now - lastWaveTs < 33) return;
        lastWaveTs = now || performance.now();
        const w = waveCanvas.width;
        const h = waveCanvas.height;
        ctx.clearRect(0, 0, w, h);

        const pal = THEME_ORB_PALETTES[activeTheme] || THEME_ORB_PALETTES.light;
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, pal.waveFrom);
        grad.addColorStop(0.5, pal.waveTo);
        grad.addColorStop(1, pal.waveFrom);
        ctx.fillStyle = grad;

        phase += callLive ? (0.09 + audioEnergy * 0.16) : 0.032;
        const gap = w / bars;
        const barW = Math.max(2.6, gap * 0.48);
        const midY = h * 0.5;
        const amp = callLive ? (0.18 + Math.min(1, audioEnergy * 1.15) * 0.82) : 0.16;

        for (let i = 0; i < bars; i++) {
          const norm = (i / (bars - 1)) * 2 - 1;
          const envelope = Math.max(0.22, 1 - norm * norm * 0.78);
          const wave = Math.sin(phase + i * 0.46) * 0.5 + Math.cos(phase * 0.65 - i * 0.28) * 0.5;
          const barH = Math.max(4, (4 + (h - 10) * amp * envelope * (0.45 + 0.55 * Math.abs(wave))));
          const x = i * gap + (gap - barW) * 0.5;
          const y = midY - barH * 0.5;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x, y, barW, barH, barW * 0.5);
          } else {
            ctx.rect(x, y, barW, barH);
          }
          ctx.fill();
        }
      }
      drawWave();
    })();

    // Studio-Shaded Audio-Reactive Glossy 3D Olirm Jelly Mascot (synced to Theme & Call Mode)
    (function initCall3DCore() {
      const canvas = document.getElementById("nuvosCall3dCanvas");
      if (!canvas) return;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;

      const W = 268, H = 240;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);

      const JELLY_PALS = {
        light:    { hi: "#bce8ff", mid: "#1b76ff", deep: "#0b3ab8", rim: "#7dd3fc", pHi: "#76b9ff", pMid: "#1256e8", pDark: "#08298c" },
        sunset:   { hi: "#fff4b0", mid: "#f7a40a", deep: "#b84404", rim: "#fde047", pHi: "#ffd66b", pMid: "#dc6e04", pDark: "#8c3303" },
        mint:     { hi: "#e8ff9c", mid: "#28d422", deep: "#0d741c", rim: "#bef264", pHi: "#9ef86a", pMid: "#19a628", pDark: "#0a5719" },
        aurora:   { hi: "#efe0ff", mid: "#8245f8", deep: "#4214a4", rim: "#d8b4fe", pHi: "#c39bff", pMid: "#6529dc", pDark: "#311075" },
        cosmic:   { hi: "#efe0ff", mid: "#7c3aed", deep: "#3b0764", rim: "#d8b4fe", pHi: "#c39bff", pMid: "#6d28d9", pDark: "#2e1065" },
        pink:     { hi: "#ffd6dd", mid: "#f3274d", deep: "#9c092d", rim: "#fda4af", pHi: "#ff889d", pMid: "#d9163c", pDark: "#7b0722" },
        wine:     { hi: "#ffd6dd", mid: "#e11d48", deep: "#881337", rim: "#fda4af", pHi: "#ff889d", pMid: "#be123c", pDark: "#6b0a26" },
        ocean:    { hi: "#cbfff2", mid: "#0bb5a0", deep: "#06625c", rim: "#99f6e4", pHi: "#72f0dc", pMid: "#088f82", pDark: "#044a46" },
        midnight: { hi: "#d1fae5", mid: "#10b981", deep: "#065f46", rim: "#6ee7b7", pHi: "#6ee7b7", pMid: "#059669", pDark: "#064e3b" },
        gold:     { hi: "#fef9c3", mid: "#f59e0b", deep: "#9a3412", rim: "#fde047", pHi: "#fde68a", pMid: "#d97706", pDark: "#7c2d12" },
      };

      function jellySphere(x, y, r, pal, alpha) {
        ctx2d.save();
        ctx2d.globalAlpha = alpha === undefined ? 0.94 : alpha;
        const g = ctx2d.createRadialGradient(x - r * 0.28, y - r * 0.30, r * 0.08, x + r * 0.08, y + r * 0.12, r * 1.06);
        g.addColorStop(0, pal.hi);
        g.addColorStop(0.32, pal.mid);
        g.addColorStop(0.82, pal.deep);
        g.addColorStop(1, pal.rim);
        ctx2d.fillStyle = g;
        ctx2d.beginPath();
        ctx2d.arc(x, y, r, 0, Math.PI * 2);
        ctx2d.fill();

        ctx2d.strokeStyle = "rgba(255,255,255,0.58)";
        ctx2d.lineWidth = Math.max(1.8, r * 0.032);
        ctx2d.beginPath();
        ctx2d.arc(x, y, r * 0.985, 0, Math.PI * 2);
        ctx2d.stroke();

        ctx2d.save();
        ctx2d.translate(x - r * 0.40, y - r * 0.42);
        ctx2d.rotate(-0.6);
        ctx2d.fillStyle = "rgba(255,255,255,0.82)";
        ctx2d.beginPath();
        ctx2d.ellipse(0, 0, r * 0.24, r * 0.10, 0, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();

        ctx2d.fillStyle = "rgba(255,255,255,0.86)";
        ctx2d.beginPath();
        ctx2d.arc(x - r * 0.60, y - r * 0.14, r * 0.055, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();
      }

      function glossRoundRect(x, y, w, h, rad, pal) {
        ctx2d.save();
        ctx2d.beginPath();
        ctx2d.moveTo(x + rad, y);
        ctx2d.arcTo(x + w, y, x + w, y + h, rad);
        ctx2d.arcTo(x + w, y + h, x, y + h, rad);
        ctx2d.arcTo(x, y + h, x, y, rad);
        ctx2d.arcTo(x, y, x + w, y, rad);
        ctx2d.closePath();
        const g = ctx2d.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, pal.pHi);
        g.addColorStop(0.45, pal.pMid);
        g.addColorStop(1, pal.pDark);
        ctx2d.fillStyle = g;
        ctx2d.fill();
        ctx2d.strokeStyle = "rgba(255,255,255,0.58)";
        ctx2d.lineWidth = 2;
        ctx2d.stroke();
        ctx2d.fillStyle = "rgba(255,255,255,0.68)";
        ctx2d.beginPath();
        ctx2d.ellipse(x + w * 0.36, y + h * 0.20, Math.max(2, w * 0.22), Math.max(1.5, h * 0.08), -0.15, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();
      }

      // --- Mascot Emotion Engine & Synthesized Web Audio SFX (all 6 agents) ---
      let sfxCtx = null;
      const EMOTIONS = ["happy", "love", "wink", "surprised", "excited", "shy"];
      const THEME_SFX_CFG = {
        light:  { base: 523.25, wave: "sine",     part: "note" },
        sunset: { base: 587.33, wave: "triangle", part: "sparkle" },
        mint:   { base: 493.88, wave: "triangle", part: "star" },
        aurora: { base: 659.25, wave: "sine",     part: "sparkle" },
        pink:   { base: 554.37, wave: "triangle", part: "heart" },
        ocean:  { base: 440.00, wave: "sine",     part: "bubble" },
      };

      function toneNote(ctx, freqStart, freqEnd, start, dur, wave, peak) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave || "sine";
        osc.frequency.setValueAtTime(Math.max(80, freqStart), start);
        if (freqEnd && freqEnd !== freqStart) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), start + dur);
        }
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.025);
      }

      function playMascotSfx(themeKey, emotion) {
        if (callLive) return;
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          if (!sfxCtx) sfxCtx = new AC();
          if (sfxCtx.state === "suspended") sfxCtx.resume().catch(() => {});
          const cfg = THEME_SFX_CFG[themeKey] || THEME_SFX_CFG.light;
          const b = cfg.base;
          const w = cfg.wave;
          const t0 = sfxCtx.currentTime + 0.005;
          if (emotion === "happy") {
            toneNote(sfxCtx, b * 0.9, b * 1.15, t0, 0.11, w, 0.085);
            toneNote(sfxCtx, b * 1.2, b * 1.5, t0 + 0.085, 0.13, w, 0.09);
            toneNote(sfxCtx, b * 1.5, b * 1.85, t0 + 0.175, 0.18, "sine", 0.075);
          } else if (emotion === "love") {
            toneNote(sfxCtx, b, b * 1.02, t0, 0.34, "sine", 0.065);
            toneNote(sfxCtx, b * 1.25, b * 1.27, t0 + 0.04, 0.34, "sine", 0.06);
            toneNote(sfxCtx, b * 1.5, b * 1.52, t0 + 0.08, 0.38, "sine", 0.055);
          } else if (emotion === "wink") {
            toneNote(sfxCtx, b * 1.05, b * 1.48, t0, 0.08, w, 0.085);
            toneNote(sfxCtx, b * 1.65, b * 1.72, t0 + 0.09, 0.19, "sine", 0.08);
          } else if (emotion === "surprised") {
            toneNote(sfxCtx, b * 0.72, b * 1.85, t0, 0.18, "sine", 0.095);
            toneNote(sfxCtx, b * 1.85, b * 1.45, t0 + 0.17, 0.12, "sine", 0.06);
          } else if (emotion === "excited") {
            [1, 1.25, 1.5, 2].forEach((m, idx) => {
              toneNote(sfxCtx, b * m, b * m * 1.06, t0 + idx * 0.055, 0.14, w, 0.075);
            });
          } else if (emotion === "shy") {
            toneNote(sfxCtx, b * 1.15, b * 0.92, t0, 0.14, "sine", 0.075);
            toneNote(sfxCtx, b * 1.02, b * 1.22, t0 + 0.12, 0.2, "sine", 0.065);
          } else if (emotion === "dizzy") {
            const osc = sfxCtx.createOscillator();
            const lfo = sfxCtx.createOscillator();
            const lfoGain = sfxCtx.createGain();
            const gain = sfxCtx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(b * 1.1, t0);
            osc.frequency.exponentialRampToValueAtTime(b * 0.65, t0 + 0.42);
            lfo.frequency.setValueAtTime(14, t0);
            lfoGain.gain.setValueAtTime(52, t0);
            lfo.connect(lfoGain);
            lfoGain.connect(osc.frequency);
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.linearRampToValueAtTime(0.08, t0 + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.44);
            osc.connect(gain);
            gain.connect(sfxCtx.destination);
            osc.start(t0); lfo.start(t0);
            osc.stop(t0 + 0.46); lfo.stop(t0 + 0.46);
          }
          // Signature aqua plop for Tide (ocean)
          if (themeKey === "ocean") {
            toneNote(sfxCtx, 280, 740, t0 + 0.01, 0.095, "sine", 0.06);
          }
        } catch (_) {}
      }

      const react = {
        emotion: "",
        timer: 0,
        dur: 1.55,
        tapCount: 0,
        lastTap: 0,
        lastIdx: -1,
        particles: [],
      };

      function spawnEmoParticles(emotion, themeKey) {
        const cfg = THEME_SFX_CFG[themeKey] || THEME_SFX_CFG.light;
        const kindsByEmo = {
          happy: ["sparkle", "note", cfg.part],
          love: ["heart", "heart", "sparkle"],
          wink: ["star", "sparkle", cfg.part],
          surprised: ["bang", "sparkle", "bubble"],
          excited: ["star", "sparkle", "heart"],
          shy: ["heart", "bubble", "sparkle"],
          dizzy: ["star", "bubble", "sparkle"],
        };
        const kinds = kindsByEmo[emotion] || ["sparkle", "star"];
        const count = emotion === "excited" || emotion === "love" ? 9 : 7;
        for (let i = 0; i < count; i++) {
          const ang = -Math.PI * 0.92 + (Math.PI * 0.84) * (i / Math.max(1, count - 1)) + (Math.random() - 0.5) * 0.35;
          const spd = 55 + Math.random() * 55;
          react.particles.push({
            kind: kinds[i % kinds.length],
            x: Math.cos(ang) * 42,
            y: Math.sin(ang) * 32 - 22,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 24,
            size: 8 + Math.random() * 7,
            life: 1,
            decay: 0.78 + Math.random() * 0.35,
            rot: (Math.random() - 0.5) * 0.8,
            sway: Math.random() * Math.PI * 2,
          });
        }
        if (react.particles.length > 36) react.particles.splice(0, react.particles.length - 36);
      }

      function drawHeartShape(c, s, fill) {
        c.fillStyle = fill;
        c.beginPath();
        c.moveTo(0, s * 0.38);
        c.bezierCurveTo(-s * 0.95, -s * 0.25, -s * 0.55, -s * 0.98, 0, -s * 0.32);
        c.bezierCurveTo(s * 0.55, -s * 0.98, s * 0.95, -s * 0.25, 0, s * 0.38);
        c.closePath();
        c.fill();
      }

      function drawSparkStar(c, s, fill) {
        c.fillStyle = fill;
        c.beginPath();
        for (let i = 0; i < 8; i++) {
          const rad = i % 2 === 0 ? s : s * 0.34;
          const a = (Math.PI / 4) * i - Math.PI / 2;
          if (i === 0) c.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else c.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        c.closePath();
        c.fill();
      }

      function drawReactionParticles(cx, cy, dt, pal) {
        for (let i = react.particles.length - 1; i >= 0; i--) {
          const p = react.particles[i];
          p.life -= dt * p.decay;
          if (p.life <= 0) { react.particles.splice(i, 1); continue; }
          p.x += (p.vx + Math.sin(elapsed * 5 + p.sway) * 18) * dt;
          p.y += p.vy * dt;
          p.vy += 45 * dt;
          p.vx *= 0.96;
          const sc = Math.min(1, p.life * 2.2) * (0.65 + (1 - p.life) * 0.45);
          ctx2d.save();
          ctx2d.translate(cx + p.x, cy + p.y);
          ctx2d.rotate(p.rot + Math.sin(elapsed * 4 + p.sway) * 0.18);
          ctx2d.scale(sc, sc);
          ctx2d.globalAlpha = Math.max(0, Math.min(1, p.life * 1.15));
          if (p.kind === "heart") {
            drawHeartShape(ctx2d, p.size * 1.05, "#ff4d8d");
            drawHeartShape(ctx2d, p.size * 0.52, "rgba(255,255,255,0.55)");
          } else if (p.kind === "star") {
            drawSparkStar(ctx2d, p.size * 1.05, "#ffe45e");
            ctx2d.strokeStyle = "rgba(255,255,255,0.85)";
            ctx2d.lineWidth = 1.4;
            ctx2d.stroke();
          } else if (p.kind === "sparkle") {
            drawSparkStar(ctx2d, p.size * 0.95, "#ffffff");
          } else if (p.kind === "note") {
            ctx2d.fillStyle = "#ffffff";
            ctx2d.strokeStyle = pal.pDark;
            ctx2d.lineWidth = 2;
            ctx2d.beginPath();
            ctx2d.ellipse(-2, 3, p.size * 0.45, p.size * 0.34, -0.35, 0, Math.PI * 2);
            ctx2d.fill(); ctx2d.stroke();
            ctx2d.beginPath();
            ctx2d.moveTo(p.size * 0.32, 2);
            ctx2d.lineTo(p.size * 0.32, -p.size * 0.95);
            ctx2d.lineTo(p.size * 0.92, -p.size * 0.7);
            ctx2d.strokeStyle = "#ffffff";
            ctx2d.lineWidth = 2.6;
            ctx2d.lineCap = "round";
            ctx2d.stroke();
          } else if (p.kind === "bang") {
            ctx2d.fillStyle = "#fff8dc";
            ctx2d.strokeStyle = pal.pDark;
            ctx2d.lineWidth = 2;
            ctx2d.font = "900 " + Math.round(p.size * 1.85) + "px 'Fredoka', sans-serif";
            ctx2d.textAlign = "center";
            ctx2d.textBaseline = "middle";
            ctx2d.strokeText("!", 0, 0);
            ctx2d.fillText("!", 0, 0);
          } else {
            ctx2d.strokeStyle = "rgba(255,255,255,0.92)";
            ctx2d.fillStyle = "rgba(255,255,255,0.28)";
            ctx2d.lineWidth = 1.8;
            ctx2d.beginPath();
            ctx2d.arc(0, 0, p.size * 0.65, 0, Math.PI * 2);
            ctx2d.fill(); ctx2d.stroke();
            ctx2d.fillStyle = "rgba(255,255,255,0.88)";
            ctx2d.beginPath();
            ctx2d.arc(-p.size * 0.22, -p.size * 0.22, p.size * 0.18, 0, Math.PI * 2);
            ctx2d.fill();
          }
          ctx2d.restore();
        }
      }

      function drawCheeks(r, ly, alpha) {
        const cy = r * 0.18 + ly * r * 0.08;
        [-1, 1].forEach((side) => {
          ctx2d.save();
          ctx2d.fillStyle = "rgba(255, 110, 155, " + alpha.toFixed(2) + ")";
          ctx2d.beginPath();
          ctx2d.ellipse(side * r * 0.44, cy, r * 0.15, r * 0.085, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.restore();
        });
      }

      function drawEyes(r, lx, ly, blink, emotion, emoP) {
        const sep = r * 0.30;
        const ey = -r * 0.05 + ly * r * 0.12;
        const ex = lx * r * 0.16;
        const rx = r * 0.125;
        const ry = Math.max(r * 0.025, r * 0.185 * (1 - blink * 0.92));

        if (emotion === "happy") {
          drawCheeks(r, ly, 0.56);
          ctx2d.save();
          ctx2d.strokeStyle = "#06080d";
          ctx2d.lineWidth = Math.max(3, r * 0.085);
          ctx2d.lineCap = "round";
          [-1, 1].forEach((side) => {
            ctx2d.beginPath();
            ctx2d.arc(ex + side * sep, ey + r * 0.05, r * 0.14, Math.PI * 1.12, Math.PI * 1.88);
            ctx2d.stroke();
          });
          // Cute smile
          ctx2d.lineWidth = Math.max(2.5, r * 0.065);
          ctx2d.beginPath();
          ctx2d.arc(ex * 0.7, ey + r * 0.24, r * 0.16, Math.PI * 0.14, Math.PI * 0.86);
          ctx2d.stroke();
          ctx2d.restore();
          return;
        }
        if (emotion === "love") {
          drawCheeks(r, ly, 0.68);
          const beat = 1 + Math.sin(elapsed * 16) * 0.13;
          [-1, 1].forEach((side) => {
            ctx2d.save();
            ctx2d.translate(ex + side * sep, ey + r * 0.02);
            ctx2d.scale(beat, beat);
            drawHeartShape(ctx2d, r * 0.21, "#ff2e7a");
            ctx2d.translate(-r * 0.05, -r * 0.05);
            drawHeartShape(ctx2d, r * 0.075, "rgba(255,255,255,0.78)");
            ctx2d.restore();
          });
          ctx2d.save();
          ctx2d.strokeStyle = "#06080d";
          ctx2d.lineWidth = Math.max(2.4, r * 0.058);
          ctx2d.lineCap = "round";
          ctx2d.beginPath();
          ctx2d.arc(ex * 0.7, ey + r * 0.25, r * 0.14, Math.PI * 0.15, Math.PI * 0.85);
          ctx2d.stroke();
          ctx2d.restore();
          return;
        }
        if (emotion === "wink") {
          drawCheeks(r, ly, 0.44);
          // Left eye wide & sparkly
          ctx2d.save();
          ctx2d.translate(ex - sep, ey);
          ctx2d.fillStyle = "#06080d";
          ctx2d.beginPath(); ctx2d.ellipse(0, 0, rx * 1.12, r * 0.20, 0, 0, Math.PI * 2); ctx2d.fill();
          ctx2d.fillStyle = "#ffffff";
          ctx2d.beginPath(); ctx2d.ellipse(-rx * 0.28, -r * 0.07, rx * 0.36, r * 0.055, -0.35, 0, Math.PI * 2); ctx2d.fill();
          ctx2d.restore();
          // Right eye cheeky wink chevron
          ctx2d.save();
          ctx2d.strokeStyle = "#06080d";
          ctx2d.lineWidth = Math.max(3, r * 0.082);
          ctx2d.lineCap = "round";
          ctx2d.lineJoin = "round";
          ctx2d.beginPath();
          ctx2d.moveTo(ex + sep - r * 0.12, ey - r * 0.08);
          ctx2d.lineTo(ex + sep + r * 0.12, ey + r * 0.01);
          ctx2d.lineTo(ex + sep - r * 0.12, ey + r * 0.10);
          ctx2d.stroke();
          // Cheeky smirk
          ctx2d.lineWidth = Math.max(2.4, r * 0.058);
          ctx2d.beginPath();
          ctx2d.moveTo(ex * 0.7 - r * 0.10, ey + r * 0.32);
          ctx2d.quadraticCurveTo(ex * 0.7 + r * 0.06, ey + r * 0.39, ex * 0.7 + r * 0.19, ey + r * 0.25);
          ctx2d.stroke();
          ctx2d.restore();
          return;
        }
        if (emotion === "surprised") {
          [-1, 1].forEach((side) => {
            ctx2d.save();
            ctx2d.translate(ex + side * sep, ey - r * 0.02);
            ctx2d.fillStyle = "#06080d";
            ctx2d.beginPath(); ctx2d.ellipse(0, 0, rx * 1.24, r * 0.24, 0, 0, Math.PI * 2); ctx2d.fill();
            ctx2d.fillStyle = "#ffffff";
            ctx2d.beginPath(); ctx2d.arc(-rx * 0.30, -r * 0.09, rx * 0.38, 0, Math.PI * 2); ctx2d.fill();
            ctx2d.fillStyle = "rgba(255,255,255,0.82)";
            ctx2d.beginPath(); ctx2d.arc(rx * 0.28, r * 0.09, rx * 0.17, 0, Math.PI * 2); ctx2d.fill();
            ctx2d.restore();
          });
          // Cute round "o" mouth
          ctx2d.save();
          ctx2d.fillStyle = "#06080d";
          ctx2d.beginPath();
          ctx2d.ellipse(ex * 0.6, ey + r * 0.34, r * 0.095, r * 0.12, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.fillStyle = "rgba(255,140,170,0.8)";
          ctx2d.beginPath();
          ctx2d.ellipse(ex * 0.6, ey + r * 0.38, r * 0.055, r * 0.045, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.restore();
          return;
        }
        if (emotion === "excited") {
          drawCheeks(r, ly, 0.58);
          const spin = elapsed * 2.6;
          [-1, 1].forEach((side) => {
            ctx2d.save();
            ctx2d.translate(ex + side * sep, ey);
            ctx2d.fillStyle = "#06080d";
            ctx2d.beginPath(); ctx2d.ellipse(0, 0, rx * 1.18, r * 0.21, 0, 0, Math.PI * 2); ctx2d.fill();
            ctx2d.rotate(spin * side);
            drawSparkStar(ctx2d, r * 0.135, "#ffe45e");
            ctx2d.restore();
          });
          // Joyful open "D" grin
          ctx2d.save();
          ctx2d.fillStyle = "#06080d";
          ctx2d.beginPath();
          ctx2d.arc(ex * 0.7, ey + r * 0.24, r * 0.16, 0, Math.PI, false);
          ctx2d.closePath();
          ctx2d.fill();
          ctx2d.fillStyle = "#ff7aa2";
          ctx2d.beginPath();
          ctx2d.ellipse(ex * 0.7, ey + r * 0.34, r * 0.09, r * 0.05, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.restore();
          return;
        }
        if (emotion === "shy") {
          drawCheeks(r, ly, 0.80);
          ctx2d.save();
          ctx2d.strokeStyle = "#06080d";
          ctx2d.lineWidth = Math.max(2.6, r * 0.072);
          ctx2d.lineCap = "round";
          [-1, 1].forEach((side) => {
            ctx2d.beginPath();
            ctx2d.arc(ex + side * sep, ey + r * 0.01, r * 0.11, Math.PI * 0.18, Math.PI * 0.82);
            ctx2d.stroke();
          });
          // Tiny cute "w" smile
          ctx2d.lineWidth = Math.max(2.2, r * 0.052);
          ctx2d.beginPath();
          ctx2d.moveTo(ex * 0.6 - r * 0.11, ey + r * 0.29);
          ctx2d.quadraticCurveTo(ex * 0.6 - r * 0.05, ey + r * 0.36, ex * 0.6, ey + r * 0.29);
          ctx2d.quadraticCurveTo(ex * 0.6 + r * 0.05, ey + r * 0.36, ex * 0.6 + r * 0.11, ey + r * 0.29);
          ctx2d.stroke();
          ctx2d.restore();
          return;
        }
        if (emotion === "dizzy") {
          drawCheeks(r, ly, 0.42);
          ctx2d.save();
          ctx2d.strokeStyle = "#06080d";
          ctx2d.lineWidth = Math.max(2.4, r * 0.062);
          ctx2d.lineCap = "round";
          [-1, 1].forEach((side) => {
            ctx2d.save();
            ctx2d.translate(ex + side * sep, ey);
            ctx2d.rotate(elapsed * 9 * side);
            ctx2d.beginPath();
            for (let a = 0; a < Math.PI * 3.8; a += 0.28) {
              const sr = (a / (Math.PI * 3.8)) * r * 0.16;
              const px = Math.cos(a) * sr;
              const py = Math.sin(a) * sr;
              if (a === 0) ctx2d.moveTo(px, py);
              else ctx2d.lineTo(px, py);
            }
            ctx2d.stroke();
            ctx2d.restore();
          });
          // Wavy mouth
          ctx2d.beginPath();
          ctx2d.moveTo(ex * 0.6 - r * 0.16, ey + r * 0.31);
          ctx2d.bezierCurveTo(ex * 0.6 - r * 0.06, ey + r * 0.22, ex * 0.6 + r * 0.06, ey + r * 0.40, ex * 0.6 + r * 0.16, ey + r * 0.31);
          ctx2d.stroke();
          ctx2d.restore();
          return;
        }

        [-1, 1].forEach((side) => {
          const cx = ex + side * sep;
          ctx2d.save();
          ctx2d.translate(cx, ey);
          ctx2d.fillStyle = "rgba(0,0,0,0.14)";
          ctx2d.beginPath();
          ctx2d.ellipse(0, ry * 0.08, rx * 1.16, ry * 1.12, 0, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.fillStyle = "#06080d";
          ctx2d.beginPath();
          ctx2d.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx2d.fill();
          if (blink < 0.72) {
            ctx2d.fillStyle = "#ffffff";
            ctx2d.beginPath();
            ctx2d.ellipse(-rx * 0.28, -ry * 0.32, rx * 0.33, Math.max(1.2, ry * 0.25), -0.35, 0, Math.PI * 2);
            ctx2d.fill();
            ctx2d.fillStyle = "rgba(255,255,255,0.75)";
            ctx2d.beginPath();
            ctx2d.arc(rx * 0.28, ry * 0.32, Math.max(0.8, rx * 0.14), 0, Math.PI * 2);
            ctx2d.fill();
          }
          ctx2d.restore();
        });
      }

      let pointerX = W / 2, pointerY = H / 2, tilt = 0, squish = 0, phase = 0, elapsed = 0, blink = 0, nextBlink = 2.5;
      let lastFrameTs = 0;
      const wrap = document.getElementById("orbWrap");
      if (wrap) {
        let downX = 0, downY = 0;
        wrap.addEventListener("pointerdown", (e) => {
          downX = e.clientX;
          downY = e.clientY;
          squish = 1.15;
        });
        wrap.addEventListener("pointerup", (e) => {
          if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 14) return;
          const nowMs = performance.now();
          if (nowMs - react.lastTap < 1800) react.tapCount += 1;
          else react.tapCount = 1;
          react.lastTap = nowMs;

          let nextEmo;
          if (react.tapCount >= 4) {
            nextEmo = "dizzy";
            react.tapCount = 0;
          } else {
            let idx = (react.lastIdx + 1 + Math.floor(Math.random() * 2)) % EMOTIONS.length;
            if (idx === react.lastIdx) idx = (idx + 1) % EMOTIONS.length;
            react.lastIdx = idx;
            nextEmo = EMOTIONS[idx];
          }
          react.emotion = nextEmo;
          react.dur = nextEmo === "dizzy" ? 1.85 : 1.55;
          react.timer = react.dur;
          squish = 1.38;
          wrap.dataset.emotion = nextEmo;
          wrap.dataset.reactCount = String((Number(wrap.dataset.reactCount || 0) + 1));
          spawnEmoParticles(nextEmo, activeTheme || "light");
          playMascotSfx(activeTheme || "light", nextEmo);
        });
      }
      let cachedWrapRect = null;
      let cachedWrapRectAt = 0;
      window.addEventListener("resize", () => { cachedWrapRect = null; }, { passive: true });
      window.addEventListener("pointermove", (e) => {
        if (!wrap || e.pointerType === "touch" || isDrawerOpen() || document.hidden) return;
        const now = performance.now();
        if (!cachedWrapRect || now - cachedWrapRectAt > 500) {
          cachedWrapRect = wrap.getBoundingClientRect();
          cachedWrapRectAt = now;
        }
        pointerX = e.clientX - cachedWrapRect.left;
        pointerY = e.clientY - cachedWrapRect.top;
        tilt = Math.max(-0.16, Math.min(0.16, ((e.clientX - (cachedWrapRect.left + cachedWrapRect.width / 2)) / 360) * 0.18));
      }, { passive: true });

      let lastRenderedMascotKey = "";
      function renderFrame(now) {
        requestAnimationFrame(renderFrame);
        const mascotKey = `${activeTheme || "light"}|${selectedMode || ""}`;
        const needsRedraw = mascotKey !== lastRenderedMascotKey;
        if (document.hidden || (appShell && appShell.classList.contains("hidden")) || (isDrawerOpen() && !callLive && !needsRedraw)) return;
        lastRenderedMascotKey = mascotKey;
        const dt = lastFrameTs ? Math.min(0.05, Math.max(0.008, ((now || performance.now()) - lastFrameTs) / 1000)) : 0.016;
        lastFrameTs = now || performance.now();
        elapsed += dt;
        phase += 0.24;
        squish *= 0.90;
        audioEnergy *= 0.90;
        if (react.timer > 0) {
          react.timer = Math.max(0, react.timer - dt);
          if (react.timer === 0) {
            react.emotion = "";
            if (wrap) wrap.dataset.emotion = "";
          }
        }
        const emoActive = react.timer > 0 ? react.emotion : "";
        const emoP = emoActive ? 1 - react.timer / react.dur : 0;
        const emoBoost = emoActive ? Math.sin(Math.min(1, emoP * 1.4) * Math.PI) : 0;
        const hopY = emoActive ? Math.sin(Math.min(1, emoP * 2.2) * Math.PI) * 18 : 0;
        const emoTilt = emoActive === "dizzy"
          ? Math.sin(elapsed * 18) * 0.22 * (1 - emoP)
          : emoActive === "excited"
            ? Math.sin(elapsed * 22) * 0.11 * (1 - emoP)
            : emoActive === "wink"
              ? 0.09 * Math.sin(emoP * Math.PI)
              : emoActive === "shy"
                ? -0.07 * Math.sin(emoP * Math.PI)
                : 0;

        if (elapsed > nextBlink) {
          const bp = (elapsed - nextBlink) / 0.16;
          if (bp < 1) blink = Math.sin(bp * Math.PI);
          else { blink = 0; nextBlink = elapsed + 2.4 + Math.random() * 2.8; }
        }

        const pal = JELLY_PALS[activeTheme] || JELLY_PALS.light;
        const r = 68 * (1 + (callLive ? audioEnergy * 0.14 : 0));
        const cx = W / 2;
        const cy = H / 2 - 4 + Math.sin(elapsed * 2.2) * 5 - hopY;
        const lx = Math.max(-1, Math.min(1, (pointerX - cx) / 180));
        const ly = Math.max(-1, Math.min(1, (pointerY - cy) / 180));
        const wob = Math.sin(phase) * squish * 0.11 + (callLive ? Math.sin(elapsed * 10) * audioEnergy * 0.08 : 0);

        ctx2d.clearRect(0, 0, W, H);

        // Soft grounded shadow ellipse (shrinks slightly during hop)
        const shadowScale = Math.max(0.68, 1 - hopY * 0.015);
        ctx2d.save();
        ctx2d.translate(cx, H / 2 + 82);
        ctx2d.scale(shadowScale, 0.24 * shadowScale);
        const sg = ctx2d.createRadialGradient(0, 0, 8, 0, 0, 74);
        sg.addColorStop(0, "rgba(10, 22, 42, 0.22)");
        sg.addColorStop(1, "rgba(10, 22, 42, 0)");
        ctx2d.fillStyle = sg;
        ctx2d.beginPath();
        ctx2d.arc(0, 0, 74, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();

        // Voice-reactive or tap-reaction expanding halo pulse
        if (callLive || audioEnergy > 0.05 || emoBoost > 0.08) {
          const pulse = (elapsed * (emoBoost > 0.08 ? 2.4 : 1.4)) % 1;
          ctx2d.save();
          ctx2d.strokeStyle = "rgba(255,255,255," + ((1 - pulse) * Math.max(0.45 + audioEnergy * 0.45, emoBoost * 0.72)).toFixed(2) + ")";
          ctx2d.lineWidth = 4;
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, r * (1.05 + pulse * (0.55 + Math.max(audioEnergy, emoBoost * 0.5) * 0.35)), 0, Math.PI * 2);
          ctx2d.stroke();
          ctx2d.restore();
        }

        ctx2d.save();
        ctx2d.translate(cx, cy);
        ctx2d.rotate(tilt * 0.65 + emoTilt);
        ctx2d.scale(1 + wob, 1 - wob);

        // Distinct glossy 3D mascot shape synced to each of the 6 unique themes
        if (activeTheme === "sunset") {
          // SOLARA — Magnifying Glass + Orbiting Droplets
          ctx2d.save();
          ctx2d.rotate(-0.56);
          ctx2d.lineCap = "round";
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.34;
          ctx2d.beginPath(); ctx2d.moveTo(0, r * 0.96); ctx2d.lineTo(0, r * 1.72); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = r * 0.25;
          ctx2d.beginPath(); ctx2d.moveTo(0, r * 0.96); ctx2d.lineTo(0, r * 1.72); ctx2d.stroke();
          ctx2d.strokeStyle = "rgba(255,255,255,0.62)"; ctx2d.lineWidth = 3.5;
          ctx2d.beginPath(); ctx2d.moveTo(-r * 0.05, r * 1.08); ctx2d.lineTo(-r * 0.05, r * 1.62); ctx2d.stroke();
          ctx2d.restore();
          jellySphere(0, 0, r * 0.94, pal, 0.90);
          drawEyes(r * 0.93, lx, ly, blink, emoActive, emoP);
          ctx2d.save();
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.24;
          ctx2d.beginPath(); ctx2d.arc(0, 0, r * 1.07, 0, Math.PI * 2); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = r * 0.17;
          ctx2d.beginPath(); ctx2d.arc(0, 0, r * 1.07, 0, Math.PI * 2); ctx2d.stroke();
          ctx2d.strokeStyle = "rgba(255,255,255," + (0.82 + emoBoost * 0.16).toFixed(2) + ")"; ctx2d.lineWidth = 3.6 + emoBoost * 1.4; ctx2d.lineCap = "round";
          ctx2d.beginPath(); ctx2d.arc(0, 0, r * 1.09, Math.PI * 1.1, Math.PI * 1.52); ctx2d.stroke();
          ctx2d.restore();
          const orbitSpeed = 1.5 + emoBoost * 2.8;
          jellySphere(Math.cos(elapsed * orbitSpeed) * r * (1.34 + emoBoost * 0.14), -r * 0.80 + Math.sin(elapsed * (2.1 + emoBoost * 3)) * (6 + emoBoost * 5), r * (0.12 + emoBoost * 0.03), pal, 0.94);
          jellySphere(-r * (1.24 + emoBoost * 0.12), r * 0.64 + Math.cos(elapsed * (1.8 + emoBoost * 2.6)) * (5 + emoBoost * 5), r * 0.09, pal, 0.90);
        } else if (activeTheme === "mint") {
          // MATRIX — Chunky Glossy < > Code Brackets + / Slash
          const bob = Math.sin(elapsed * (2.3 + emoBoost * 3.8)) * (4 + emoBoost * 5);
          const flare = emoBoost * r * 0.22;
          const drawCap = (x1, y1, x2, y2, w) => {
            ctx2d.save();
            ctx2d.lineCap = "round";
            ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = w;
            ctx2d.beginPath(); ctx2d.moveTo(x1, y1); ctx2d.lineTo(x2, y2); ctx2d.stroke();
            ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = w * 0.82;
            ctx2d.beginPath(); ctx2d.moveTo(x1, y1); ctx2d.lineTo(x2, y2); ctx2d.stroke();
            ctx2d.strokeStyle = "rgba(255,255,255,0.70)"; ctx2d.lineWidth = Math.max(2, w * 0.18);
            ctx2d.beginPath(); ctx2d.moveTo(x1, y1 - w * 0.12); ctx2d.lineTo(x2, y2 - w * 0.12); ctx2d.stroke();
            ctx2d.restore();
          };
          drawCap(-r * 0.92 - flare, -r * 0.56 + bob, -r * 1.44 - flare, 0 + bob, r * 0.25);
          drawCap(-r * 1.44 - flare, 0 + bob, -r * 0.92 - flare, r * 0.56 + bob, r * 0.25);
          drawCap(r * 0.92 + flare, -r * 0.56 - bob, r * 1.44 + flare, 0 - bob, r * 0.25);
          drawCap(r * 1.44 + flare, 0 - bob, r * 0.92 + flare, r * 0.56 - bob, r * 0.25);
          drawCap(r * 0.16, -r * 1.24 + bob * 0.5 - flare * 0.5, -r * 0.10, -r * 0.92 + bob * 0.5 - flare * 0.5, r * 0.15);
          jellySphere(0, 0, r * 0.96, pal, 0.94);
          drawEyes(r * 0.95, lx, ly, blink, emoActive, emoP);
        } else if (activeTheme === "aurora") {
          // PRISM — Tilted Beret Cap + Studio Glasses + Floating Stylus
          ctx2d.save();
          ctx2d.translate(r * 1.18, -r * 0.06 + Math.sin(elapsed * 2.4) * 5 - emoBoost * 10);
          ctx2d.rotate(0.55 + emoBoost * Math.sin(elapsed * 14) * 0.45);
          ctx2d.lineCap = "round";
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.24;
          ctx2d.beginPath(); ctx2d.moveTo(0, -r * 0.64); ctx2d.lineTo(0, r * 0.48); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = r * 0.18;
          ctx2d.beginPath(); ctx2d.moveTo(0, -r * 0.64); ctx2d.lineTo(0, r * 0.48); ctx2d.stroke();
          ctx2d.strokeStyle = "rgba(255,255,255,0.68)"; ctx2d.lineWidth = 2.5;
          ctx2d.beginPath(); ctx2d.moveTo(-r * 0.05, -r * 0.55); ctx2d.lineTo(-r * 0.05, r * 0.38); ctx2d.stroke();
          ctx2d.fillStyle = pal.hi;
          ctx2d.beginPath(); ctx2d.moveTo(-r * 0.11, r * 0.50); ctx2d.lineTo(r * 0.11, r * 0.50); ctx2d.lineTo(0, r * 0.78); ctx2d.closePath(); ctx2d.fill();
          ctx2d.restore();
          jellySphere(0, 0, r * 0.96, pal, 0.94);
          ctx2d.save();
          ctx2d.translate(-r * 0.12, -r * 0.80 - emoBoost * 8);
          ctx2d.rotate(-0.18 - emoBoost * 0.14);
          ctx2d.fillStyle = pal.pDark;
          ctx2d.beginPath(); ctx2d.ellipse(0, 0, r * 0.68, r * 0.24, 0, 0, Math.PI * 2); ctx2d.fill();
          const cg = ctx2d.createRadialGradient(-r * 0.18, -r * 0.08, 4, 0, 0, r * 0.66);
          cg.addColorStop(0, pal.hi); cg.addColorStop(0.5, pal.pMid); cg.addColorStop(1, pal.pDark);
          ctx2d.fillStyle = cg;
          ctx2d.beginPath(); ctx2d.ellipse(0, -r * 0.04, r * 0.66, r * 0.21, 0, 0, Math.PI * 2); ctx2d.fill();
          jellySphere(0, -r * 0.24, r * 0.10, pal, 0.96);
          ctx2d.restore();
          drawEyes(r * 0.94, lx, ly, blink, emoActive, emoP);
          ctx2d.save();
          ctx2d.strokeStyle = "rgba(255,255,255,0.68)"; ctx2d.lineWidth = 3.2; ctx2d.fillStyle = "rgba(255,255,255,0.14)";
          const gy = -r * 0.06 + ly * r * 0.10;
          [-1, 1].forEach((side) => {
            const gx = lx * r * 0.14 + side * r * 0.29 - r * 0.23;
            ctx2d.beginPath();
            if (ctx2d.roundRect) ctx2d.roundRect(gx, gy - r * 0.22, r * 0.46, r * 0.42, r * 0.14);
            else ctx2d.rect(gx, gy - r * 0.22, r * 0.46, r * 0.42);
            ctx2d.fill(); ctx2d.stroke();
          });
          ctx2d.restore();
        } else if (activeTheme === "pink") {
          // PULSE — Flared Megaphone + Animated Soundwave Arcs
          ctx2d.save();
          ctx2d.lineCap = "round";
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.24;
          ctx2d.beginPath(); ctx2d.moveTo(r * 0.30, r * 0.36); ctx2d.lineTo(r * 0.12, r * 1.14); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = r * 0.18;
          ctx2d.beginPath(); ctx2d.moveTo(r * 0.30, r * 0.36); ctx2d.lineTo(r * 0.12, r * 1.14); ctx2d.stroke();
          const wp = (elapsed * (callLive ? 2.6 : 1.45 + emoBoost * 2.2)) % 1;
          const arcCount = emoBoost > 0.1 ? 3 : 2;
          for (let i = 0; i < arcCount; i++) {
            const p = (wp + i / arcCount) % 1;
            ctx2d.strokeStyle = "rgba(255,255,255," + ((1 - p) * (0.80 + emoBoost * 0.18)).toFixed(2) + ")";
            ctx2d.lineWidth = 4 + emoBoost * 1.4;
            ctx2d.beginPath();
            ctx2d.arc(r * 1.24, -r * 0.24, r * (0.28 + p * (0.55 + emoBoost * 0.25)), -0.78, 0.58);
            ctx2d.stroke();
          }
          ctx2d.restore();
          ctx2d.save();
          ctx2d.rotate(-0.22 - emoBoost * Math.sin(elapsed * 16) * 0.08);
          ctx2d.beginPath();
          ctx2d.moveTo(r * 0.08, -r * 0.34);
          ctx2d.lineTo(r * 1.18, -r * 0.72);
          ctx2d.quadraticCurveTo(r * 1.40, 0, r * 1.18, r * 0.68);
          ctx2d.lineTo(r * 0.08, r * 0.32);
          ctx2d.closePath();
          const mg = ctx2d.createLinearGradient(0, -r * 0.6, r * 0.4, r * 0.6);
          mg.addColorStop(0, pal.hi); mg.addColorStop(0.38, pal.mid); mg.addColorStop(1, pal.deep);
          ctx2d.fillStyle = mg; ctx2d.fill();
          ctx2d.strokeStyle = "rgba(255,255,255,0.6)"; ctx2d.lineWidth = 2.5; ctx2d.stroke();
          ctx2d.fillStyle = pal.pDark;
          ctx2d.beginPath(); ctx2d.ellipse(r * 1.18, -r * 0.02, r * 0.22, r * 0.69, 0, 0, Math.PI * 2); ctx2d.fill();
          ctx2d.strokeStyle = "rgba(255,255,255,0.75)"; ctx2d.lineWidth = 2.5; ctx2d.stroke();
          ctx2d.restore();
          jellySphere(-r * 0.10, r * 0.04, r * 0.92, pal, 0.95);
          ctx2d.save(); ctx2d.translate(-r * 0.10, r * 0.04); drawEyes(r * 0.90, lx, ly, blink, emoActive, emoP); ctx2d.restore();
        } else if (activeTheme === "ocean") {
          // TIDE — 3 Bobbing Glossy 3D Bar-Chart Pillars (jump like an EQ wave on tap!)
          const eqSpd = 1 + emoBoost * 4.5;
          const eqAmp = 0.15 + emoBoost * 0.28;
          const h1 = r * (0.58 + eqAmp * Math.sin(elapsed * 2.2 * eqSpd));
          const h2 = r * (0.86 + eqAmp * Math.sin(elapsed * 2.6 * eqSpd + 1.1));
          const h3 = r * (1.14 + eqAmp * Math.sin(elapsed * 2.0 * eqSpd + 2.2));
          glossRoundRect(-r * 1.34, r * 0.54 - h1, r * 0.34, Math.max(r * 0.32, h1), r * 0.17, pal);
          glossRoundRect(r * 0.92, r * 0.54 - h2, r * 0.34, Math.max(r * 0.32, h2), r * 0.17, pal);
          glossRoundRect(r * 1.34, r * 0.54 - h3, r * 0.34, Math.max(r * 0.32, h3), r * 0.17, pal);
          jellySphere(0, 0, r * 0.96, pal, 0.94);
          drawEyes(r * 0.95, lx, ly, blink, emoActive, emoP);
        } else {
          // AZURE — Support Headphones + Curved Boom Mic
          const hpBob = -emoBoost * 6;
          ctx2d.save();
          ctx2d.translate(0, hpBob * 0.6);
          ctx2d.lineCap = "round";
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.28;
          ctx2d.beginPath(); ctx2d.arc(0, -r * 0.02, r * 1.18, Math.PI * 1.04, Math.PI * 1.96); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pMid; ctx2d.lineWidth = r * 0.21;
          ctx2d.beginPath(); ctx2d.arc(0, -r * 0.02, r * 1.18, Math.PI * 1.05, Math.PI * 1.95); ctx2d.stroke();
          ctx2d.strokeStyle = "rgba(255,255,255,0.78)"; ctx2d.lineWidth = 4;
          ctx2d.beginPath(); ctx2d.arc(0, -r * 0.06, r * 1.21, Math.PI * 1.22, Math.PI * 1.72); ctx2d.stroke();
          ctx2d.restore();
          jellySphere(0, 0, r, pal, 0.94);
          drawEyes(r, lx, ly, blink, emoActive, emoP);
          glossRoundRect(-r * 1.30, -r * 0.34 + hpBob, r * 0.42, r * 0.72, r * 0.20, pal);
          glossRoundRect(r * 0.88, -r * 0.34 + hpBob, r * 0.42, r * 0.72, r * 0.20, pal);
          ctx2d.save();
          ctx2d.lineCap = "round";
          ctx2d.strokeStyle = pal.pDark; ctx2d.lineWidth = r * 0.14;
          ctx2d.beginPath(); ctx2d.moveTo(r * 1.04, r * 0.24 + hpBob); ctx2d.quadraticCurveTo(r * 0.94, r * 0.68, r * 0.30, r * 0.62); ctx2d.stroke();
          ctx2d.strokeStyle = pal.pHi; ctx2d.lineWidth = r * 0.08;
          ctx2d.beginPath(); ctx2d.moveTo(r * 1.04, r * 0.22 + hpBob); ctx2d.quadraticCurveTo(r * 0.94, r * 0.65, r * 0.30, r * 0.59); ctx2d.stroke();
          ctx2d.restore();
          jellySphere(r * 0.24, r * 0.60, r * 0.145, pal, 0.98);
        }

        ctx2d.restore();

        // Floating reaction particles (hearts, stars, sparkles, music notes, bubbles, !)
        if (react.particles.length > 0) {
          drawReactionParticles(cx, cy, dt, pal);
        }
      }
      renderFrame();
    })();

    // Shared HiDPI 3D glossy Olirm mascot renderer (used by Drawer Showcase Cards & Login Typewriter)
    function drawOlirmMascot(canvas, kind, cssW, cssH) {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = cssW || Number(canvas.getAttribute("width")) || 152;
      const H = cssH || Number(canvas.getAttribute("height")) || 118;
      const tw = Math.round(W * dpr);
      const th = Math.round(H * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
        canvas.style.width = W + "px";
        canvas.style.height = H + "px";
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const CARD_PALS = {
        blue:   { hi: "#bce8ff", mid: "#1b76ff", deep: "#0b3ab8", rim: "#7dd3fc", pHi: "#76b9ff", pMid: "#1256e8", pDark: "#08298c" },
        amber:  { hi: "#fff4b0", mid: "#f7a40a", deep: "#b84404", rim: "#fde047", pHi: "#ffd66b", pMid: "#dc6e04", pDark: "#8c3303" },
        green:  { hi: "#e8ff9c", mid: "#28d422", deep: "#0d741c", rim: "#bef264", pHi: "#9ef86a", pMid: "#19a628", pDark: "#0a5719" },
        violet: { hi: "#efe0ff", mid: "#8245f8", deep: "#4214a4", rim: "#d8b4fe", pHi: "#c39bff", pMid: "#6529dc", pDark: "#311075" },
        rose:   { hi: "#ffd6dd", mid: "#f3274d", deep: "#9c092d", rim: "#fda4af", pHi: "#ff889d", pMid: "#d9163c", pDark: "#7b0722" },
        teal:   { hi: "#cbfff2", mid: "#0bb5a0", deep: "#06625c", rim: "#99f6e4", pHi: "#72f0dc", pMid: "#088f82", pDark: "#044a46" },
        peach:  { hi: "#ffe3ec", mid: "#f05487", deep: "#9b1749", rim: "#fbcfe8", pHi: "#ffb0ca", pMid: "#d6336c", pDark: "#781038" },
      };

      function sphere(ctx, x, y, r, pal, alpha) {
        ctx.save();
        ctx.globalAlpha = alpha === undefined ? 0.96 : alpha;
        const g = ctx.createRadialGradient(x - r * 0.28, y - r * 0.30, r * 0.08, x + r * 0.08, y + r * 0.12, r * 1.06);
        g.addColorStop(0, pal.hi);
        g.addColorStop(0.32, pal.mid);
        g.addColorStop(0.82, pal.deep);
        g.addColorStop(1, pal.rim);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.62)";
        ctx.lineWidth = Math.max(1.4, r * 0.036);
        ctx.beginPath();
        ctx.arc(x, y, r * 0.985, 0, Math.PI * 2);
        ctx.stroke();
        ctx.save();
        ctx.translate(x - r * 0.36, y - r * 0.40);
        ctx.rotate(-0.6);
        ctx.fillStyle = "rgba(255,255,255,0.72)";
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.32, r * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.restore();
      }

      function eyes(ctx, r) {
        [-1, 1].forEach((side) => {
          const ex = side * r * 0.30;
          const ey = -r * 0.05;
          ctx.save();
          ctx.fillStyle = "#0b0d14";
          ctx.beginPath();
          ctx.ellipse(ex, ey, r * 0.12, r * 0.20, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(255,255,255,0.92)";
          ctx.beginPath();
          ctx.arc(ex - r * 0.035, ey - r * 0.07, r * 0.05, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }

      function headphones(ctx, r, pal) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = pal.pDark; ctx.lineWidth = r * 0.24;
        ctx.beginPath(); ctx.arc(0, -r * 0.10, r * 1.07, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
        ctx.strokeStyle = pal.pMid; ctx.lineWidth = r * 0.17;
        ctx.beginPath(); ctx.arc(0, -r * 0.10, r * 1.07, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.68)"; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(0, -r * 0.10, r * 1.11, Math.PI * 1.2, Math.PI * 1.6); ctx.stroke();
        [-1, 1].forEach((side) => {
          ctx.save();
          ctx.translate(side * r * 1.02, r * 0.04);
          ctx.fillStyle = pal.pDark;
          ctx.beginPath(); ctx.ellipse(0, 0, r * 0.20, r * 0.44, 0, 0, Math.PI * 2); ctx.fill();
          const cg = ctx.createRadialGradient(-r * 0.05, -r * 0.12, 2, 0, 0, r * 0.42);
          cg.addColorStop(0, pal.hi); cg.addColorStop(0.55, pal.pMid); cg.addColorStop(1, pal.pDark);
          ctx.fillStyle = cg;
          ctx.beginPath(); ctx.ellipse(side * r * 0.02, 0, r * 0.16, r * 0.36, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        });
        ctx.strokeStyle = pal.pDark; ctx.lineWidth = 4.6;
        ctx.beginPath(); ctx.moveTo(r * 0.96, r * 0.26); ctx.quadraticCurveTo(r * 0.65, r * 0.72, r * 0.18, r * 0.54); ctx.stroke();
        ctx.strokeStyle = pal.pMid; ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(r * 0.96, r * 0.26); ctx.quadraticCurveTo(r * 0.65, r * 0.72, r * 0.18, r * 0.54); ctx.stroke();
        sphere(ctx, r * 0.18, r * 0.54, r * 0.12, pal, 1);
        ctx.restore();
      }

      function drawMascot(ctx, kind, W, H) {
        ctx.clearRect(0, 0, W, H);
        const cx = W / 2;
        const cy = H / 2 + 2;
        const r = 34;

        // Ground shadow
        ctx.save();
        ctx.translate(cx, cy + 42);
        ctx.scale(1, 0.26);
        const sg = ctx.createRadialGradient(0, 0, 4, 0, 0, 38);
        sg.addColorStop(0, "rgba(10, 22, 42, 0.26)");
        sg.addColorStop(1, "rgba(10, 22, 42, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(cx, cy);

        if (kind === "theme-light" || kind === "mode-assistant") {
          const pal = CARD_PALS.blue;
          sphere(ctx, 0, 0, r * 0.95, pal, 0.96);
          eyes(ctx, r * 0.95);
          headphones(ctx, r * 0.95, pal);
          if (kind === "mode-assistant") {
            ctx.fillStyle = "#fde047";
            ctx.beginPath();
            const sx = r * 1.25, sy = -r * 0.78, sr = 8.5;
            for (let i = 0; i < 4; i++) {
              const a = (i * Math.PI) / 2;
              ctx.lineTo(sx + Math.cos(a) * sr, sy + Math.sin(a) * sr);
              const a2 = a + Math.PI / 4;
              ctx.lineTo(sx + Math.cos(a2) * sr * 0.32, sy + Math.sin(a2) * sr * 0.32);
            }
            ctx.closePath(); ctx.fill();
          }
        } else if (kind === "theme-sunset") {
          const pal = CARD_PALS.amber;
          ctx.save();
          ctx.rotate(-0.56);
          ctx.lineCap = "round";
          ctx.strokeStyle = pal.pDark; ctx.lineWidth = r * 0.32;
          ctx.beginPath(); ctx.moveTo(0, r * 0.92); ctx.lineTo(0, r * 1.56); ctx.stroke();
          ctx.strokeStyle = pal.pMid; ctx.lineWidth = r * 0.24;
          ctx.beginPath(); ctx.moveTo(0, r * 0.92); ctx.lineTo(0, r * 1.56); ctx.stroke();
          ctx.restore();
          sphere(ctx, 0, 0, r * 0.90, pal, 0.92);
          eyes(ctx, r * 0.90);
          ctx.strokeStyle = pal.pDark; ctx.lineWidth = r * 0.22;
          ctx.beginPath(); ctx.arc(0, 0, r * 1.03, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = pal.pMid; ctx.lineWidth = r * 0.15;
          ctx.beginPath(); ctx.arc(0, 0, r * 1.03, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.arc(0, 0, r * 1.05, Math.PI * 1.1, Math.PI * 1.5); ctx.stroke();
          sphere(ctx, r * 1.32, -r * 0.78, r * 0.13, pal, 0.95);
        } else if (kind === "theme-mint") {
          const pal = CARD_PALS.green;
          const cap = (x1, y1, x2, y2, w) => {
            ctx.save(); ctx.lineCap = "round";
            ctx.strokeStyle = pal.pDark; ctx.lineWidth = w;
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            ctx.strokeStyle = pal.pMid; ctx.lineWidth = w * 0.78;
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            ctx.restore();
          };
          cap(-r * 0.92, -r * 0.54, -r * 1.44, 0, r * 0.25);
          cap(-r * 1.44, 0, -r * 0.92, r * 0.54, r * 0.25);
          cap(r * 0.92, -r * 0.54, r * 1.44, 0, r * 0.25);
          cap(r * 1.44, 0, r * 0.92, r * 0.54, r * 0.25);
          cap(r * 0.16, -r * 1.24, -r * 0.10, -r * 0.92, r * 0.14);
          sphere(ctx, 0, 0, r * 0.94, pal, 0.96);
          eyes(ctx, r * 0.94);
        } else if (kind === "theme-aurora" || kind === "mode-tutor") {
          const pal = CARD_PALS.violet;
          ctx.save();
          ctx.translate(r * 1.18, -r * 0.04);
          ctx.rotate(0.55);
          ctx.lineCap = "round";
          ctx.strokeStyle = pal.pDark; ctx.lineWidth = r * 0.24;
          ctx.beginPath(); ctx.moveTo(0, -r * 0.62); ctx.lineTo(0, r * 0.45); ctx.stroke();
          ctx.strokeStyle = pal.pMid; ctx.lineWidth = r * 0.17;
          ctx.beginPath(); ctx.moveTo(0, -r * 0.62); ctx.lineTo(0, r * 0.45); ctx.stroke();
          ctx.fillStyle = pal.hi;
          ctx.beginPath(); ctx.moveTo(-r * 0.11, r * 0.46); ctx.lineTo(r * 0.11, r * 0.46); ctx.lineTo(0, r * 0.72); ctx.closePath(); ctx.fill();
          ctx.restore();
          sphere(ctx, 0, 0, r * 0.94, pal, 0.96);
          ctx.save();
          ctx.translate(-r * 0.10, -r * 0.80);
          ctx.rotate(-0.18);
          ctx.fillStyle = pal.pDark;
          ctx.beginPath(); ctx.ellipse(0, 0, r * 0.66, r * 0.23, 0, 0, Math.PI * 2); ctx.fill();
          const cg = ctx.createRadialGradient(-r * 0.16, -r * 0.06, 2, 0, 0, r * 0.64);
          cg.addColorStop(0, pal.hi); cg.addColorStop(0.55, pal.pMid); cg.addColorStop(1, pal.pDark);
          ctx.fillStyle = cg;
          ctx.beginPath(); ctx.ellipse(0, -r * 0.04, r * 0.64, r * 0.20, 0, 0, Math.PI * 2); ctx.fill();
          sphere(ctx, 0, -r * 0.22, r * 0.10, pal, 1);
          ctx.restore();
          eyes(ctx, r * 0.94);
          ctx.strokeStyle = "rgba(255,255,255,0.72)"; ctx.lineWidth = 2.2;
          [-1, 1].forEach((side) => {
            const gx = side * r * 0.29 - r * 0.22;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(gx, -r * 0.28, r * 0.44, r * 0.40, 6);
            else ctx.rect(gx, -r * 0.28, r * 0.44, r * 0.40);
            ctx.stroke();
          });
          if (kind === "mode-tutor") {
            // Tiny exam paper sheet icon on bottom left
            ctx.save();
            ctx.translate(-r * 1.24, r * 0.26);
            ctx.rotate(-0.14);
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = pal.pDark;
            ctx.lineWidth = 1.6;
            if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(-10, -13, 20, 26, 4); ctx.fill(); ctx.stroke(); }
            else { ctx.fillRect(-10, -13, 20, 26); ctx.strokeRect(-10, -13, 20, 26); }
            ctx.fillStyle = pal.mid;
            ctx.fillRect(-6, -7, 12, 2.5);
            ctx.fillRect(-6, -1, 10, 2.5);
            ctx.fillRect(-6, 5, 11, 2.5);
            ctx.restore();
          }
        } else if (kind === "theme-pink" || kind === "mode-translator") {
          const pal = CARD_PALS.rose;
          ctx.save();
          ctx.lineCap = "round";
          ctx.strokeStyle = pal.pDark; ctx.lineWidth = r * 0.24;
          ctx.beginPath(); ctx.moveTo(r * 0.28, r * 0.34); ctx.lineTo(r * 0.12, r * 1.05); ctx.stroke();
          ctx.strokeStyle = pal.pMid; ctx.lineWidth = r * 0.17;
          ctx.beginPath(); ctx.moveTo(r * 0.28, r * 0.34); ctx.lineTo(r * 0.12, r * 1.05); ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2.8;
          ctx.beginPath(); ctx.arc(r * 1.22, -r * 0.20, r * 0.38, -0.78, 0.58); ctx.stroke();
          ctx.beginPath(); ctx.arc(r * 1.22, -r * 0.20, r * 0.62, -0.72, 0.52); ctx.stroke();
          ctx.restore();
          ctx.save();
          ctx.rotate(-0.22);
          ctx.beginPath();
          ctx.moveTo(r * 0.08, -r * 0.32);
          ctx.lineTo(r * 1.12, -r * 0.68);
          ctx.quadraticCurveTo(r * 1.32, 0, r * 1.12, r * 0.64);
          ctx.lineTo(r * 0.08, r * 0.30);
          ctx.closePath();
          const mg = ctx.createLinearGradient(0, -r * 0.6, r * 0.4, r * 0.6);
          mg.addColorStop(0, pal.hi); mg.addColorStop(0.4, pal.mid); mg.addColorStop(1, pal.deep);
          ctx.fillStyle = mg; ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,0.68)"; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = pal.pDark;
          ctx.beginPath(); ctx.ellipse(r * 1.12, -r * 0.02, r * 0.20, r * 0.64, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          sphere(ctx, -r * 0.10, r * 0.04, r * 0.90, pal, 0.96);
          ctx.save(); ctx.translate(-r * 0.10, r * 0.04); eyes(ctx, r * 0.88); ctx.restore();
        } else if (kind === "theme-ocean") {
          const pal = CARD_PALS.teal;
          [-1, 0, 1].forEach((idx, i) => {
            const h = r * [0.85, 1.38, 1.08][i];
            const bx = r * 0.92 + idx * r * 0.26;
            const by = r * 0.85 - h;
            ctx.fillStyle = pal.pDark;
            if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(bx - 5, by, 10, h, 5); ctx.fill(); }
            else ctx.fillRect(bx - 5, by, 10, h);
            ctx.fillStyle = pal.pMid;
            if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(bx - 4, by + 1, 8, h - 2, 4); ctx.fill(); }
            else ctx.fillRect(bx - 4, by + 1, 8, h - 2);
          });
          sphere(ctx, -r * 0.16, 0, r * 0.94, pal, 0.96);
          ctx.save(); ctx.translate(-r * 0.16, 0); eyes(ctx, r * 0.92); ctx.restore();
        } else if (kind === "voice-cute") {
          // Rounded glossy melody cloud-squircle with twin ribbon-buds, happy ^ ^ eyes & musical notes
          const rr = r * 0.96;
          function cutePath(c) {
            const w = rr * 1.98, h = rr * 1.66, x = -w / 2, y = -h / 2 + 4, rad = 22;
            c.beginPath();
            c.moveTo(x + rad, y);
            c.lineTo(x + w - rad, y);
            c.quadraticCurveTo(x + w, y, x + w, y + rad);
            c.lineTo(x + w, y + h - rad);
            c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
            c.lineTo(x + rad, y + h);
            c.quadraticCurveTo(x, y + h, x, y + h - rad);
            c.lineTo(x, y + rad);
            c.quadraticCurveTo(x, y, x + rad, y);
            c.closePath();
          }
          // Twin cute ribbon-buds on top
          [-14, 14].forEach((ox, idx) => {
            ctx.save();
            ctx.translate(ox, -rr * 0.86);
            ctx.rotate(idx === 0 ? -0.35 : 0.35);
            const bg = ctx.createLinearGradient(-10, -10, 10, 10);
            bg.addColorStop(0, "#f5d0fe");
            bg.addColorStop(0.6, "#818cf8");
            bg.addColorStop(1, "#4338ca");
            ctx.fillStyle = bg;
            ctx.beginPath(); ctx.ellipse(0, 0, 11, 7.5, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "rgba(255,255,255,0.65)";
            ctx.beginPath(); ctx.ellipse(-3, -2.5, 4, 2, -0.2, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          });
          // Soft shadow
          ctx.save();
          ctx.fillStyle = "rgba(30,27,75,0.22)";
          ctx.beginPath(); ctx.ellipse(0, rr * 1.06, rr * 0.92, 7.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // Glossy squircle body
          const g = ctx.createLinearGradient(-rr, -rr, rr * 0.9, rr);
          g.addColorStop(0, "#e0e7ff");
          g.addColorStop(0.32, "#818cf8");
          g.addColorStop(0.75, "#4f46e5");
          g.addColorStop(1, "#312e81");
          cutePath(ctx);
          ctx.fillStyle = g;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.65)";
          ctx.stroke();
          // Upper specular sheen
          ctx.save();
          cutePath(ctx);
          ctx.clip();
          const sg = ctx.createLinearGradient(0, -rr, 0, 0);
          sg.addColorStop(0, "rgba(255,255,255,0.58)");
          sg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = sg;
          ctx.beginPath(); ctx.ellipse(-8, -rr * 0.56, rr * 0.92, rr * 0.42, -0.1, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // Joyful curved ^ ^ eyes + blush cheeks + sweet smile
          ctx.save();
          ctx.strokeStyle = "#1e1b4b";
          ctx.lineWidth = 4.2;
          ctx.lineCap = "round";
          [-13, 13].forEach((ex) => {
            ctx.beginPath();
            ctx.arc(ex, 2, 7, Math.PI * 1.12, Math.PI * 1.88);
            ctx.stroke();
          });
          ctx.fillStyle = "rgba(244,114,182,0.72)";
          ctx.beginPath(); ctx.ellipse(-20, 11, 6, 3.8, 0, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.ellipse(20, 11, 6, 3.8, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = "#1e1b4b";
          ctx.lineWidth = 2.8;
          ctx.beginPath(); ctx.arc(0, 8, 6, 0.25, Math.PI - 0.25); ctx.stroke();
          ctx.restore();
          // Floating music notes
          ctx.fillStyle = "rgba(255,255,255,0.92)";
          ctx.font = "700 19px Fredoka, sans-serif";
          ctx.fillText("♪", -r * 1.56, -r * 0.35);
          ctx.font = "700 15px Fredoka, sans-serif";
          ctx.fillText("♫", r * 1.16, -r * 0.55);
          ctx.fillStyle = "rgba(255,255,255,0.7)";
          ctx.beginPath(); ctx.arc(-r * 1.38, r * 0.42, 3.5, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(r * 1.36, r * 0.34, 4, 0, Math.PI * 2); ctx.fill();
        } else if (kind === "voice-sweet") {
          // Sculpted coral-rose glossy velvet heart voice capsule with serene smiling eyes & ripples
          const s = r * 0.96;
          ctx.save();
          [1.24, 1.5].forEach((m, i) => {
            ctx.strokeStyle = "rgba(255,255,255," + (i ? "0.34" : "0.62") + ")";
            ctx.lineWidth = 2.6;
            ctx.beginPath(); ctx.arc(0, 2, s * m, -0.75, 0.75); ctx.stroke();
            ctx.beginPath(); ctx.arc(0, 2, s * m, Math.PI - 0.75, Math.PI + 0.75); ctx.stroke();
          });
          ctx.restore();
          function heartPath(c, sc) {
            c.beginPath();
            c.moveTo(0, sc * 0.88);
            c.bezierCurveTo(-sc * 1.15, sc * 0.28, -sc * 1.24, -sc * 0.72, -sc * 0.54, -sc * 0.86);
            c.bezierCurveTo(-sc * 0.16, -sc * 0.93, 0, -sc * 0.62, 0, -sc * 0.48);
            c.bezierCurveTo(0, -sc * 0.62, sc * 0.16, -sc * 0.93, sc * 0.54, -sc * 0.86);
            c.bezierCurveTo(sc * 1.24, -sc * 0.72, sc * 1.15, sc * 0.28, 0, sc * 0.88);
            c.closePath();
          }
          // Soft shadow
          ctx.save();
          ctx.fillStyle = "rgba(131,24,67,0.22)";
          ctx.beginPath(); ctx.ellipse(0, s * 1.08, s * 0.76, 6.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          const hg = ctx.createLinearGradient(-s, -s, s, s);
          hg.addColorStop(0, "#ffe4ec");
          hg.addColorStop(0.28, "#f472b6");
          hg.addColorStop(0.72, "#db2777");
          hg.addColorStop(1, "#831843");
          heartPath(ctx, s * 1.06);
          ctx.fillStyle = hg;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.68)";
          ctx.stroke();
          // Gloss highlight
          ctx.save();
          heartPath(ctx, s * 1.06);
          ctx.clip();
          ctx.fillStyle = "rgba(255,255,255,0.48)";
          ctx.beginPath(); ctx.ellipse(-s * 0.42, -s * 0.42, s * 0.28, s * 0.16, -0.5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // Calm peaceful eyes + sweet smile
          ctx.save();
          ctx.strokeStyle = "#4a0424";
          ctx.lineWidth = 3.5;
          ctx.lineCap = "round";
          [-12, 12].forEach((ex) => {
            ctx.beginPath();
            ctx.arc(ex, -2, 6, 0.2, Math.PI - 0.2);
            ctx.stroke();
          });
          ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.arc(0, 7, 5.5, 0.25, Math.PI - 0.25); ctx.stroke();
          ctx.restore();
          // Floating pearl sparkles
          ctx.fillStyle = "rgba(255,255,255,0.92)";
          ctx.font = "700 15px Fredoka, sans-serif";
          ctx.fillText("✦", -r * 1.48, -r * 0.6);
          ctx.fillText("✦", r * 1.16, r * 0.56);
        } else if (kind === "voice-bright") {
          // Faceted sunlit-amber glossy voice prism with golden equalizer bars on both sides
          const s = r * 0.94;
          const barHeights = [14, 28, 18];
          [-1, 1].forEach((dir) => {
            barHeights.forEach((bh, i) => {
              const bx = dir * (s * 1.18 + i * 9.5);
              ctx.save();
              ctx.fillStyle = i === 1 ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.68)";
              ctx.beginPath();
              ctx.roundRect ? ctx.roundRect(bx - 2.6, -bh / 2, 5.2, bh, 3) : ctx.rect(bx - 2.6, -bh / 2, 5.2, bh);
              ctx.fill();
              ctx.restore();
            });
          });
          // Soft shadow
          ctx.save();
          ctx.fillStyle = "rgba(120,53,15,0.24)";
          ctx.beginPath(); ctx.ellipse(0, s * 1.12, s * 0.72, 6.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          function prismPath(c, sc) {
            c.beginPath();
            c.moveTo(0, -sc * 1.06);
            c.quadraticCurveTo(sc * 0.14, -sc * 0.96, sc * 0.96, -sc * 0.12);
            c.quadraticCurveTo(sc * 1.08, 0, sc * 0.96, sc * 0.12);
            c.quadraticCurveTo(sc * 0.14, sc * 0.96, 0, sc * 1.06);
            c.quadraticCurveTo(-sc * 0.14, sc * 0.96, -sc * 0.96, sc * 0.12);
            c.quadraticCurveTo(-sc * 1.08, 0, -sc * 0.96, -sc * 0.12);
            c.quadraticCurveTo(-sc * 0.14, -sc * 0.96, 0, -sc * 1.06);
            c.closePath();
          }
          const pg = ctx.createLinearGradient(-s, -s, s, s);
          pg.addColorStop(0, "#fef9c3");
          pg.addColorStop(0.32, "#facc15");
          pg.addColorStop(0.7, "#ea580c");
          pg.addColorStop(1, "#9a3412");
          prismPath(ctx, s);
          ctx.fillStyle = pg;
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = "rgba(255,255,255,0.72)";
          ctx.stroke();
          ctx.save();
          prismPath(ctx, s);
          ctx.clip();
          ctx.fillStyle = "rgba(255,255,255,0.34)";
          ctx.beginPath();
          ctx.moveTo(0, -s * 1.05);
          ctx.lineTo(s * 0.56, -s * 0.25);
          ctx.lineTo(-s * 0.56, -s * 0.25);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          ctx.save();
          ctx.fillStyle = "#451a03";
          [-11, 11].forEach((ex) => {
            ctx.beginPath(); ctx.ellipse(ex, -1, 4.8, 6.2, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.beginPath(); ctx.arc(ex - 1.5, -3.5, 2, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#451a03";
          });
          ctx.strokeStyle = "#451a03";
          ctx.lineWidth = 2.6;
          ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(0, 8, 6.5, 0.2, Math.PI - 0.2); ctx.stroke();
          ctx.restore();
        } else if (kind === "voice-breezy") {
          // Aerodynamic sky-aqua wind-chime teardrop with flowing breeze ribbons on both sides
          const s = r * 0.96;
          ctx.save();
          ctx.strokeStyle = "rgba(255,255,255,0.82)";
          ctx.lineWidth = 2.8;
          ctx.lineCap = "round";
          [-16, 2, 20].forEach((dy, i) => {
            ctx.beginPath();
            ctx.moveTo(s * 0.88, dy);
            ctx.bezierCurveTo(s * 1.18, dy - 9, s * 1.44, dy + 9, s * 1.66 - i * 4, dy - 2);
            ctx.stroke();
            ctx.globalAlpha = 0.58;
            ctx.beginPath();
            ctx.moveTo(-s * 0.88, dy - 3);
            ctx.bezierCurveTo(-s * 1.16, dy + 8, -s * 1.4, dy - 8, -s * 1.58 + i * 4, dy + 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
          });
          ctx.restore();
          ctx.save();
          ctx.fillStyle = "rgba(12,74,110,0.22)";
          ctx.beginPath(); ctx.ellipse(0, s * 1.12, s * 0.72, 6.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          function dropPath(c, sc) {
            c.beginPath();
            c.moveTo(0, -sc * 1.08);
            c.bezierCurveTo(sc * 0.28, -sc * 0.65, sc * 0.96, -sc * 0.14, sc * 0.9, sc * 0.34);
            c.bezierCurveTo(sc * 0.84, sc * 0.88, sc * 0.42, sc * 1.02, 0, sc * 1.02);
            c.bezierCurveTo(-sc * 0.42, sc * 1.02, -sc * 0.84, sc * 0.88, -sc * 0.9, sc * 0.34);
            c.bezierCurveTo(-sc * 0.96, -sc * 0.14, -sc * 0.28, -sc * 0.65, 0, -sc * 1.08);
            c.closePath();
          }
          const dg = ctx.createLinearGradient(-s, -s, s, s);
          dg.addColorStop(0, "#e0f2fe");
          dg.addColorStop(0.32, "#38bdf8");
          dg.addColorStop(0.75, "#0284c7");
          dg.addColorStop(1, "#075985");
          dropPath(ctx, s);
          ctx.fillStyle = dg;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.72)";
          ctx.stroke();
          ctx.save();
          dropPath(ctx, s);
          ctx.clip();
          ctx.fillStyle = "rgba(255,255,255,0.52)";
          ctx.beginPath(); ctx.ellipse(-s * 0.32, -s * 0.08, s * 0.16, s * 0.42, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          ctx.save();
          ctx.fillStyle = "#082f49";
          [-11, 11].forEach((ex) => {
            ctx.beginPath(); ctx.ellipse(ex, 12, 4.4, 5.6, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.beginPath(); ctx.arc(ex - 1.3, 9.8, 1.8, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#082f49";
          });
          ctx.strokeStyle = "#082f49";
          ctx.lineWidth = 2.4;
          ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(0, 20, 5, 0.25, Math.PI - 0.25); ctx.stroke();
          ctx.restore();
        } else if (kind === "voice-egirl") {
          // Glossy fuchsia-violet heart-ear kitty-crown mascot for the owner-exclusive E-girl voice
          const rr = r * 0.96;
          ctx.save();
          ctx.fillStyle = "rgba(76,29,149,0.28)";
          ctx.beginPath(); ctx.ellipse(0, rr * 1.06, rr * 0.86, 7.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // Twin cat/heart ears
          [-1, 1].forEach((dir) => {
            ctx.save();
            ctx.translate(dir * rr * 0.56, -rr * 0.66);
            ctx.rotate(dir * 0.28);
            const eg = ctx.createLinearGradient(0, -18, 0, 14);
            eg.addColorStop(0, "#fae8ff");
            eg.addColorStop(0.55, "#d946ef");
            eg.addColorStop(1, "#6b21a8");
            ctx.fillStyle = eg;
            ctx.beginPath();
            ctx.moveTo(0, -18);
            ctx.lineTo(13, 10);
            ctx.lineTo(-13, 10);
            ctx.closePath();
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = "rgba(255,255,255,0.65)";
            ctx.stroke();
            ctx.fillStyle = "rgba(255,209,240,0.85)";
            ctx.beginPath();
            ctx.moveTo(0, -9);
            ctx.lineTo(6.5, 6);
            ctx.lineTo(-6.5, 6);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          });
          // Glossy violet-pink sphere body
          const bg = ctx.createRadialGradient(-rr * 0.28, -rr * 0.32, rr * 0.1, 0, 0, rr * 1.05);
          bg.addColorStop(0, "#fdf4ff");
          bg.addColorStop(0.32, "#e879f9");
          bg.addColorStop(0.72, "#a21caf");
          bg.addColorStop(1, "#4c1d95");
          ctx.fillStyle = bg;
          ctx.beginPath(); ctx.arc(0, 4, rr * 0.88, 0, Math.PI * 2); ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.72)";
          ctx.stroke();
          // Soft blush & playful eyes + wink
          ctx.save();
          ctx.fillStyle = "rgba(251,113,133,0.48)";
          [-18, 18].forEach((bx) => {
            ctx.beginPath(); ctx.ellipse(bx, 11, 7.5, 4.2, 0, 0, Math.PI * 2); ctx.fill();
          });
          ctx.fillStyle = "#2e1065";
          ctx.beginPath(); ctx.ellipse(-12, 2, 4.6, 6.2, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.beginPath(); ctx.arc(-13.5, -0.5, 2, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = "#2e1065";
          ctx.lineWidth = 2.6;
          ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(12, 4, 5.2, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
          ctx.beginPath(); ctx.arc(0, 11, 5.2, 0.22, Math.PI - 0.22); ctx.stroke();
          ctx.restore();
          // Tiny gold crown spark
          ctx.save();
          ctx.translate(0, -rr * 0.82);
          ctx.fillStyle = "#fde047";
          ctx.beginPath();
          ctx.moveTo(-10, 4); ctx.lineTo(-12, -8); ctx.lineTo(-4, -2);
          ctx.lineTo(0, -11); ctx.lineTo(4, -2); ctx.lineTo(12, -8);
          ctx.lineTo(10, 4); ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        ctx.restore();
      }

      const scaleFit = Math.min(W / 152, H / 118, 1);
      if (scaleFit < 0.99) {
        ctx.clearRect(0, 0, W, H);
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.scale(scaleFit, scaleFit);
        ctx.translate(-76, -59);
        drawMascot(ctx, kind || "theme-light", 152, 118);
        ctx.restore();
      } else {
        drawMascot(ctx, kind || "theme-light", W, H);
      }
    }

    (function initDrawerAgentArt() {
      const canvases = document.querySelectorAll("canvas.showcase-art-canvas[data-mascot]");
      if (!canvases.length) return;
      canvases.forEach((canvas) => {
        drawOlirmMascot(canvas, canvas.getAttribute("data-mascot") || "theme-light");
      });
    })();

    (function initThemeAmbientArt() {
      const ambCanvas = document.getElementById("themeAmbientCanvas");
      if (!ambCanvas || !ambCanvas.getContext) return;
      const ctx = ambCanvas.getContext("2d");
      let w = 0, h = 0, dpr = 1, t = 0;

      function resize() {
        dpr = 1;
        w = window.innerWidth || document.documentElement.clientWidth || 390;
        h = window.innerHeight || document.documentElement.clientHeight || 844;
        ambCanvas.width = Math.max(1, Math.floor(w * dpr));
        ambCanvas.height = Math.max(1, Math.floor(h * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      resize();
      window.addEventListener("resize", resize);

      let seed = 4242;
      function rand() {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      }

      const glyphs = ["<", ">", "{", "}", "/", "0", "1", ";", "(", ")"];
      const particles = Array.from({ length: 34 }, (_, i) => ({
        x: rand(),
        y: rand(),
        r: 6 + rand() * 18,
        vy: 0.00045 + rand() * 0.0012,
        vx: (rand() - 0.5) * 0.0005,
        phase: rand() * Math.PI * 2,
        rot: rand() * Math.PI * 2,
        rotSpd: (rand() - 0.5) * 0.025,
        glyph: glyphs[i % glyphs.length],
        alpha: 0.30 + rand() * 0.45,
      }));

      const ripples = Array.from({ length: 7 }, (_, i) => ({
        x: 0.1 + (i % 4) * 0.26,
        y: 0.16 + Math.floor(i / 4) * 0.64,
        p: rand(),
        spd: 0.0038 + rand() * 0.0028,
        maxR: 90 + rand() * 110,
      }));

      function drawSparkle(x, y, r, rot, alpha) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.fillStyle = "rgba(255,255,255," + alpha.toFixed(2) + ")";
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          const a2 = a + Math.PI / 4;
          ctx.lineTo(Math.cos(a2) * (r * 0.24), Math.sin(a2) * (r * 0.24));
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      function drawFacet(x, y, r, rot, alpha) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.strokeStyle = "rgba(255,255,255," + (alpha * 0.85).toFixed(2) + ")";
        ctx.fillStyle = "rgba(255,255,255," + (alpha * 0.22).toFixed(2) + ")";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.72, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.72, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      let lastAmbTs = 0;
      let lastRenderedAmbientTheme = "";
      function renderAmbient(now) {
        requestAnimationFrame(renderAmbient);
        const ambThemeNow = activeTheme || "light";
        const ambNeedsRedraw = ambThemeNow !== lastRenderedAmbientTheme;
        if (document.hidden || (isDrawerOpen() && !ambNeedsRedraw)) return;
        const authOn = authShell && !authShell.classList.contains("hidden");
        if (authOn) {
          ctx.clearRect(0, 0, w, h);
          return;
        }
        if (!ambNeedsRedraw && now && now - lastAmbTs < 32) return;
        lastRenderedAmbientTheme = ambThemeNow;
        lastAmbTs = now || performance.now();

        t += 0.032;
        ctx.clearRect(0, 0, w, h);
        const th = activeTheme || "light";

        if (th === "light") {
          // AZURE: Rising translucent glossy glass bubbles with specular dot
          for (const p of particles) {
            p.y = (p.y - p.vy * 0.85 + 1.08) % 1.08;
            const px = p.x * w + Math.sin(t * 1.1 + p.phase) * 16;
            const py = (p.y - 0.04) * h;
            const r = p.r * 1.05;
            ctx.save();
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(255,255,255," + (p.alpha * 0.24).toFixed(2) + ")";
            ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255," + (p.alpha * 0.65).toFixed(2) + ")";
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.fillStyle = "rgba(255,255,255," + (p.alpha * 0.9).toFixed(2) + ")";
            ctx.beginPath();
            ctx.arc(px - r * 0.34, py - r * 0.34, Math.max(1.8, r * 0.18), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (th === "sunset") {
          // SOLARA: Warm golden rising embers & glowing sun motes
          for (const p of particles) {
            p.y = (p.y - p.vy * 1.05 + 1.08) % 1.08;
            const px = p.x * w + Math.sin(t * 1.4 + p.phase) * 20;
            const py = (p.y - 0.04) * h;
            const pulse = 0.6 + 0.4 * Math.sin(t * 3.1 + p.phase);
            const r = p.r * 0.68 * pulse;
            const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2.2);
            g.addColorStop(0, "rgba(255,250,205," + (0.82 * pulse).toFixed(2) + ")");
            g.addColorStop(0.45, "rgba(255,214,102," + (0.35 * pulse).toFixed(2) + ")");
            g.addColorStop(1, "rgba(255,200,80,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(px, py, r * 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (th === "mint") {
          // MATRIX: Floating crisp translucent code glyphs (<, >, {, }, /, 0, 1)
          ctx.save();
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          for (const p of particles) {
            p.y = (p.y + p.vy * 0.72) % 1.08;
            p.rot += p.rotSpd * 0.28;
            const px = p.x * w + Math.sin(t * 0.8 + p.phase) * 10;
            const py = (p.y - 0.04) * h;
            const fz = Math.round(18 + p.r * 1.3);
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(Math.sin(t * 0.6 + p.phase) * 0.22);
            ctx.font = "700 " + fz + "px ui-monospace, SFMono-Regular, Consolas, monospace";
            ctx.fillStyle = "rgba(255,255,255," + (0.28 + p.alpha * 0.36).toFixed(2) + ")";
            ctx.fillText(p.glyph, 0, 0);
            ctx.restore();
          }
          ctx.restore();
        } else if (th === "aurora") {
          // PRISM: Rotating 4-point diamond sparkles & floating translucent prism facets
          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            p.y = (p.y - p.vy * 0.42 + 1.08) % 1.08;
            p.rot += p.rotSpd;
            const px = p.x * w + Math.sin(t * 0.9 + p.phase) * 14;
            const py = (p.y - 0.04) * h;
            const tw = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.4 + p.phase), 2);
            if (i % 3 === 0) {
              drawFacet(px, py, p.r * 0.95, p.rot, tw * 0.65);
            } else {
              drawSparkle(px, py, p.r * 0.92 * (0.65 + 0.35 * tw), p.rot * 0.6, tw * 0.78);
            }
          }
        } else if (th === "pink") {
          // PULSE: Expanding concentric sound-ripple rings & soft floating coral petals
          for (const rp of ripples) {
            rp.p = (rp.p + rp.spd) % 1;
            const rr = 12 + rp.p * rp.maxR;
            ctx.save();
            ctx.strokeStyle = "rgba(255,255,255," + ((1 - rp.p) * 0.52).toFixed(2) + ")";
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.arc(rp.x * w, rp.y * h, rr, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          for (const p of particles.slice(0, 22)) {
            p.y = (p.y + p.vy * 0.75) % 1.08;
            p.rot += p.rotSpd;
            const px = p.x * w + Math.sin(t * 1.2 + p.phase) * 20;
            const py = (p.y - 0.04) * h;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(p.rot);
            ctx.fillStyle = "rgba(255,255,255," + (p.alpha * 0.42).toFixed(2) + ")";
            ctx.beginPath();
            ctx.ellipse(0, 0, p.r * 0.62, p.r * 0.30, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (th === "ocean") {
          // TIDE: Flowing translucent sine-wave ribbons & floating teal telemetry bars/dots
          const bands = [
            { y: h * 0.76, amp: 20, freq: 0.0042, spd: 0.9, a: 0.16 },
            { y: h * 0.83, amp: 16, freq: 0.0058, spd: -0.75, a: 0.22 },
            { y: h * 0.90, amp: 14, freq: 0.0072, spd: 1.1, a: 0.28 },
          ];
          for (const b of bands) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let x = 0; x <= w; x += 28) {
              const yy = b.y + Math.sin(x * b.freq + t * b.spd) * b.amp;
              ctx.lineTo(x, yy);
            }
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fillStyle = "rgba(255,255,255," + b.a + ")";
            ctx.fill();
            ctx.restore();
          }
          for (const p of particles.slice(0, 20)) {
            p.y = (p.y - p.vy * 0.55 + 1.08) % 1.08;
            const px = p.x * w;
            const py = (p.y - 0.04) * h;
            const bh = 14 + p.r * 1.4;
            ctx.save();
            ctx.fillStyle = "rgba(255,255,255," + (p.alpha * 0.42).toFixed(2) + ")";
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(px, py, 7, bh, 4);
            else ctx.rect(px, py, 7, bh);
            ctx.fill();
            ctx.restore();
          }
        }
      }
      renderAmbient();
    })();

    (function initAuroraCursorTrail() {
      const canvas = document.getElementById("auroraTrailCanvas");
      if (!canvas || !canvas.getContext) return;
      const ctx = canvas.getContext("2d");
      const glowCanvas = document.createElement("canvas");
      const glowCtx = glowCanvas.getContext ? glowCanvas.getContext("2d") : null;
      if (!glowCtx) return;

      const AURORA_TRAIL_PALETTES = {
        light: { core: [165, 224, 255], mid: [96, 178, 250], outer: [37, 99, 235], shadow: [26, 78, 216] },
        sunset: { core: [255, 214, 130], mid: [245, 158, 56], outer: [217, 95, 26], shadow: [168, 59, 20] },
        mint: { core: [186, 248, 120], mid: [104, 212, 68], outer: [34, 158, 66], shadow: [21, 128, 61] },
        aurora: { core: [214, 190, 255], mid: [168, 122, 248], outer: [118, 66, 218], shadow: [76, 29, 149] },
        pink: { core: [255, 196, 210], mid: [244, 114, 152], outer: [215, 58, 98], shadow: [190, 18, 60] },
        ocean: { core: [164, 242, 224], mid: [72, 206, 182], outer: [20, 148, 136], shadow: [15, 118, 110] },
        cosmic: { core: [208, 184, 255], mid: [156, 112, 242], outer: [109, 40, 217], shadow: [76, 29, 149] },
        midnight: { core: [154, 238, 206], mid: [64, 196, 152], outer: [16, 148, 108], shadow: [6, 95, 70] },
        gold: { core: [255, 226, 138], mid: [242, 184, 62], outer: [202, 118, 18], shadow: [154, 52, 18] },
        wine: { core: [255, 196, 210], mid: [244, 114, 152], outer: [215, 58, 98], shadow: [190, 18, 60] },
      };

      const GLOW_SCALE = 0.5;
      let w = 0, h = 0, dpr = 1, gw = 1, gh = 1;
      function resize() {
        dpr = Math.min(1.5, window.devicePixelRatio || 1);
        w = window.innerWidth || document.documentElement.clientWidth || 390;
        h = window.innerHeight || document.documentElement.clientHeight || 844;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        gw = Math.max(1, Math.floor(w * GLOW_SCALE));
        gh = Math.max(1, Math.floor(h * GLOW_SCALE));
        glowCanvas.width = gw;
        glowCanvas.height = gh;
        glowCtx.setTransform(GLOW_SCALE, 0, 0, GLOW_SCALE, 0, 0);
      }
      resize();
      window.addEventListener("resize", resize, { passive: true });

      const MAX_NODES = 110;
      const nodes = [];
      let rafId = null;
      let lastFrameTs = 0;
      let lastPtrX = null;
      let lastPtrY = null;
      let lastPtrTs = 0;
      let strokeId = 0;
      let headGlow = 0;
      let headX = 0;
      let headY = 0;

      function rgba(rgb, alpha) {
        return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + Math.max(0, Math.min(1, alpha)).toFixed(3) + ")";
      }

      function addNode(x, y, vx, vy, baseR) {
        nodes.push({
          x,
          y,
          vx,
          vy,
          age: 0,
          life: 1.05 + Math.random() * 0.25,
          baseR,
          seed: Math.random() * Math.PI * 2,
          strokeId,
        });
        if (nodes.length > MAX_NODES) {
          nodes.splice(0, nodes.length - MAX_NODES);
        }
      }

      function startLoop() {
        if (rafId !== null) return;
        lastFrameTs = performance.now();
        rafId = requestAnimationFrame(render);
      }

      function handlePointer(e, isDown) {
        if (document.hidden || isDrawerOpen()) return;
        const x = e.clientX;
        const y = e.clientY;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const now = performance.now();
        if (isDown || lastPtrX === null || now - lastPtrTs > 130) {
          strokeId += 1;
          lastPtrX = x;
          lastPtrY = y;
          lastPtrTs = now;
          headX = x;
          headY = y;
          headGlow = Math.min(1, headGlow + (isDown ? 0.5 : 0.35));
          addNode(x, y, (Math.random() - 0.5) * 14, -18 - Math.random() * 10, isDown ? 14 : 10);
          startLoop();
          return;
        }
        const dx = x - lastPtrX;
        const dy = y - lastPtrY;
        const dist = Math.hypot(dx, dy);
        if (dist < 3) return;
        const dt = Math.max(0.008, (now - lastPtrTs) / 1000);
        const rawVx = Math.max(-220, Math.min(220, (dx / dt) * 0.16));
        const rawVy = Math.max(-220, Math.min(220, (dy / dt) * 0.16));
        const speedBoost = Math.min(7, dist * 0.10);
        const steps = Math.min(14, Math.max(1, Math.floor(dist / 10)));
        for (let i = 1; i <= steps; i++) {
          const frac = i / steps;
          addNode(
            lastPtrX + dx * frac,
            lastPtrY + dy * frac,
            rawVx * (0.72 + Math.random() * 0.34),
            rawVy * (0.72 + Math.random() * 0.34) - 10,
            8 + speedBoost
          );
        }
        lastPtrX = x;
        lastPtrY = y;
        lastPtrTs = now;
        headX = x;
        headY = y;
        headGlow = Math.min(1, headGlow + Math.min(0.4, dist * 0.012));
        startLoop();
      }

      window.addEventListener("pointermove", (e) => handlePointer(e, false), { passive: true });
      window.addEventListener("pointerdown", (e) => handlePointer(e, true), { passive: true });

      function drawRibbonOn(targetCtx, pts, widthScale, alphaScale, colorRgb) {
        if (pts.length < 2) return;
        targetCtx.lineCap = "round";
        targetCtx.lineJoin = "round";
        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1];
          const p1 = pts[i];
          if (p0.strokeId !== p1.strokeId) continue;
          const lifeFrac = Math.min(1 - p0.age / p0.life, 1 - p1.age / p1.life);
          if (lifeFrac <= 0) continue;
          const fade = Math.pow(lifeFrac, 1.4);
          const growth = 1 + (1 - lifeFrac) * 0.85;
          const segW = Math.max(2, ((p0.baseR + p1.baseR) * 0.5) * widthScale * growth * Math.max(0.28, lifeFrac));
          const mx = (p0.x + p1.x) * 0.5;
          const my = (p0.y + p1.y) * 0.5;
          const prevX = i > 1 && pts[i - 2].strokeId === p0.strokeId ? (pts[i - 2].x + p0.x) * 0.5 : p0.x;
          const prevY = i > 1 && pts[i - 2].strokeId === p0.strokeId ? (pts[i - 2].y + p0.y) * 0.5 : p0.y;
          targetCtx.beginPath();
          targetCtx.moveTo(prevX, prevY);
          targetCtx.quadraticCurveTo(p0.x, p0.y, mx, my);
          targetCtx.lineTo(p1.x, p1.y);
          targetCtx.strokeStyle = rgba(colorRgb, fade * alphaScale);
          targetCtx.lineWidth = segW;
          targetCtx.stroke();
        }
      }

      const supportsFilter = typeof ctx.filter === "string";

      function render(now) {
        const dt = Math.min(0.05, Math.max(0.004, (now - lastFrameTs) / 1000));
        lastFrameTs = now;
        const flowT = now * 0.0016;

        ctx.clearRect(0, 0, w, h);
        glowCtx.clearRect(0, 0, w, h);

        for (let i = nodes.length - 1; i >= 0; i--) {
          const n = nodes[i];
          n.age += dt;
          if (n.age >= n.life) {
            nodes.splice(i, 1);
            continue;
          }
          // Smooth curl-like swirl vortex flow field + buoyant upward aurora drift
          const nx = n.x * 0.0048;
          const ny = n.y * 0.0048;
          const angle = Math.sin(nx + flowT + n.seed * 0.35) * 2.25 + Math.cos(ny - flowT * 0.9) * 2.25;
          n.vx += Math.cos(angle) * 18 * dt;
          n.vy += (Math.sin(angle) * 18 - 10) * dt;
          n.vx *= Math.pow(0.24, dt);
          n.vy *= Math.pow(0.24, dt);
          n.x += n.vx * dt;
          n.y += n.vy * dt;
        }

        headGlow = Math.max(0, headGlow - dt * 2.0);

        if (nodes.length === 0 && headGlow <= 0.01) {
          ctx.clearRect(0, 0, w, h);
          glowCtx.clearRect(0, 0, w, h);
          rafId = null;
          return;
        }

        const th = activeTheme || "light";
        const pal = AURORA_TRAIL_PALETTES[th] || AURORA_TRAIL_PALETTES.light;
        const pulse = 0.88 + 0.12 * Math.sin(now * 0.009);

        // Pass 1 (glowCanvas, source-over): Subtle monochromatic theme-colored mist & soft cursor aura
        glowCtx.globalCompositeOperation = "source-over";
        drawRibbonOn(glowCtx, nodes, 1.35, 0.11, pal.outer);
        drawRibbonOn(glowCtx, nodes, 0.78, 0.15, pal.mid);
        for (let i = 0; i < nodes.length; i += 2) {
          const n = nodes[i];
          const lifeFrac = 1 - n.age / n.life;
          if (lifeFrac <= 0) continue;
          const r = n.baseR * (1.25 + (1 - lifeFrac) * 0.9);
          const g = glowCtx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r);
          g.addColorStop(0, rgba(pal.mid, lifeFrac * 0.11));
          g.addColorStop(0.55, rgba(pal.outer, lifeFrac * 0.05));
          g.addColorStop(1, rgba(pal.outer, 0));
          glowCtx.fillStyle = g;
          glowCtx.beginPath();
          glowCtx.arc(n.x, n.y, r, 0, Math.PI * 2);
          glowCtx.fill();
        }
        if (headGlow > 0.01 && !document.hidden && !isDrawerOpen()) {
          const hr = (22 + headGlow * 14) * pulse;
          const hg = glowCtx.createRadialGradient(headX, headY, 0, headX, headY, hr);
          hg.addColorStop(0, rgba(pal.core, headGlow * 0.18));
          hg.addColorStop(0.45, rgba(pal.mid, headGlow * 0.10));
          hg.addColorStop(1, rgba(pal.outer, 0));
          glowCtx.fillStyle = hg;
          glowCtx.beginPath();
          glowCtx.arc(headX, headY, hr, 0, Math.PI * 2);
          glowCtx.fill();
        }

        // Pass 2: Composite soft blurred theme mist onto full-res canvas (no additive burnout)
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.imageSmoothingEnabled = true;
        if (supportsFilter) {
          ctx.filter = "blur(6px)";
          ctx.globalAlpha = 0.56;
          ctx.drawImage(glowCanvas, 0, 0, gw, gh, 0, 0, w, h);
          ctx.filter = "none";
        } else {
          ctx.globalAlpha = 0.45;
          ctx.drawImage(glowCanvas, 0, 0, gw, gh, 0, 0, w, h);
        }
        ctx.restore();

        // Pass 3 (full-res source-over): Delicate theme-tinted silk ribbon (no white lightning bolt)
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        const freshNodes = nodes.filter((n) => n.age / n.life < 0.55);
        drawRibbonOn(ctx, freshNodes, 0.26, 0.18, pal.core);
        ctx.restore();

        rafId = requestAnimationFrame(render);
      }
    })();

    // Reusable Hold-to-Confirm helper for top "← Home" and bottom-left circular Logout
    (function setupVoiceCallerHoldButtons() {
      function wireHoldButton(btn, fill, label, toast, cfg) {
        if (!btn || !fill || !label) return;
        const holdMs = cfg.holdMs || 850;
        const idleText = label.textContent;
        let rafId = null, startTime = 0, holding = false, confirmed = false, toastTimer = null;

        function showToast(msg) {
          if (!toast) return;
          toast.textContent = msg;
          toast.classList.add("is-visible");
          clearTimeout(toastTimer);
          toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 1300);
        }

        function reset(showHint) {
          if (confirmed) return;
          if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
          if (holding) {
            holding = false;
            btn.classList.remove("is-holding");
            fill.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)";
            fill.style.transform = "scaleX(0)";
            label.textContent = idleText;
            if (showHint) showToast(cfg.cancelToast || "Hold to confirm");
          }
        }

        function step(now) {
          if (!holding || confirmed) return;
          const p = Math.min(1, (now - startTime) / holdMs);
          fill.style.transform = "scaleX(" + p.toFixed(4) + ")";
          if (p >= 1) {
            confirmed = true;
            holding = false;
            rafId = null;
            btn.classList.remove("is-holding");
            btn.classList.add("is-confirmed");
            fill.style.transform = "scaleX(1)";
            label.textContent = cfg.doneText || "✓ Done";
            if (toast) toast.classList.remove("is-visible");
            setTimeout(() => {
              cfg.onConfirm();
              if (cfg.rearm) {
                confirmed = false;
                btn.classList.remove("is-confirmed");
                fill.style.transform = "scaleX(0)";
                label.textContent = idleText;
              }
            }, 170);
            return;
          }
          rafId = requestAnimationFrame(step);
        }

        function begin() {
          if (confirmed || holding) return;
          holding = true;
          startTime = performance.now();
          fill.style.transition = "none";
          fill.style.transform = "scaleX(0)";
          btn.classList.add("is-holding");
          label.textContent = cfg.holdText || "Hold…";
          if (toast) toast.classList.remove("is-visible");
          rafId = requestAnimationFrame(step);
        }

        btn.addEventListener("pointerdown", (ev) => {
          if (ev.button !== undefined && ev.button !== 0) return;
          ev.stopPropagation();
          try { btn.setPointerCapture(ev.pointerId); } catch (_) {}
          begin();
        });
        btn.addEventListener("pointerup", (ev) => { ev.stopPropagation(); reset(true); });
        btn.addEventListener("pointercancel", () => reset(false));
        btn.addEventListener("pointerleave", () => reset(false));
        btn.addEventListener("contextmenu", (ev) => ev.preventDefault());
        btn.addEventListener("keydown", (ev) => {
          if (ev.repeat) return;
          if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); begin(); }
        });
        btn.addEventListener("keyup", (ev) => {
          if (ev.key === " " || ev.key === "Enter") reset(true);
        });
        btn.addEventListener("blur", () => reset(false));
      }

      // 1. Top bar "← Home" hold-to-confirm -> main Olirm website (./)
      const homeBtn = document.getElementById("topHomeHoldBtn");
      wireHoldButton(
        homeBtn,
        document.getElementById("topHomeHoldFill"),
        document.getElementById("topHomeHoldLabel"),
        document.getElementById("topHomeHoldToast"),
        {
          holdMs: 850,
          holdText: "Hold…",
          doneText: "✓ Going home",
          cancelToast: "Hold to go home",
          onConfirm: () => {
            window.location.href = (homeBtn && homeBtn.dataset.holdHref) || "./?home=1";
          },
        }
      );

      // 2. Bottom-left circular Logout -> opens Hold-to-Confirm Logout pill
      const circleBtn = document.getElementById("cornerLogoutBtn");
      const pop = document.getElementById("cornerLogoutPop");
      const wrap = document.getElementById("cornerLogoutWrap");
      const confirmBtn = document.getElementById("cornerLogoutConfirmBtn");

      // 3. Corner Olirm logo -> opens green Hold-to-Confirm "Contact us" -> Gmail compose
      const contactWrap = document.getElementById("cornerContactWrap");
      const contactBtn = document.getElementById("railHomeBtn");
      const contactPop = document.getElementById("cornerContactPop");
      const contactConfirmBtn = document.getElementById("cornerContactConfirmBtn");

      function closeLogoutPop() {
        if (pop) pop.classList.remove("is-open");
        if (circleBtn) {
          circleBtn.classList.remove("is-active");
          circleBtn.setAttribute("aria-expanded", "false");
        }
      }

      function closeContactPop() {
        if (contactPop) contactPop.classList.remove("is-open");
        if (contactBtn) {
          contactBtn.classList.remove("is-active");
          contactBtn.setAttribute("aria-expanded", "false");
        }
      }

      if (circleBtn && pop) {
        circleBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const willOpen = !pop.classList.contains("is-open");
          if (willOpen) closeContactPop();
          pop.classList.toggle("is-open", willOpen);
          circleBtn.classList.toggle("is-active", willOpen);
          circleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        });
        document.addEventListener("click", (ev) => {
          if (wrap && !wrap.contains(ev.target)) closeLogoutPop();
        });
      }

      if (contactBtn && contactPop) {
        contactBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const willOpen = !contactPop.classList.contains("is-open");
          if (willOpen) closeLogoutPop();
          contactPop.classList.toggle("is-open", willOpen);
          contactBtn.classList.toggle("is-active", willOpen);
          contactBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        });
        document.addEventListener("click", (ev) => {
          if (contactWrap && !contactWrap.contains(ev.target)) closeContactPop();
        });
      }

      wireHoldButton(
        confirmBtn,
        document.getElementById("cornerLogoutFill"),
        document.getElementById("cornerLogoutLabel"),
        document.getElementById("cornerLogoutToast"),
        {
          holdMs: 900,
          holdText: "Hold…",
          doneText: "✓ Logging out",
          cancelToast: "Hold to confirm",
          rearm: true,
          onConfirm: () => {
            closeLogoutPop();
            const realLogout = document.getElementById("logoutBtn");
            if (realLogout) realLogout.click();
          },
        }
      );

      wireHoldButton(
        contactConfirmBtn,
        document.getElementById("cornerContactFill"),
        document.getElementById("cornerContactLabel"),
        document.getElementById("cornerContactToast"),
        {
          holdMs: 900,
          holdText: "Hold…",
          doneText: "✓ Opening Gmail",
          cancelToast: "Hold to confirm",
          rearm: true,
          onConfirm: () => {
            closeContactPop();
            const gmailUrl = "https://mail.google.com/mail/?view=cm&fs=1&to=olirm.support%40gmail.com&su=Olirm%20Support";
            const opened = window.open(gmailUrl, "_blank", "noopener,noreferrer");
            if (!opened) window.location.href = gmailUrl;
          },
        }
      );
    })();

    if (INITIAL_CFG.authRequired && "serviceWorker" in navigator && location.protocol === "https:") {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }

    function renderAccountProfile(syncInputs = false) {
      if (guestMode || !currentUser) return;
      const u = currentUser;
      const displayName = String(u.full_name || "").trim() || String(u.username || u.email || u.login_id || "Olirm User").trim();
      const username = String(u.username || "").trim();
      const email = String(u.email || "").trim();
      const loginId = String(u.login_id || "").trim();
      const providerRaw = String(u.provider || "password").trim().toLowerCase();
      const providerLabel = providerRaw === "google" ? "Google" : (providerRaw === "apple" ? "Apple" : "Password");
      const isLocalPw = providerRaw === "password";
      const isVerified = Boolean(u.email_verified);
      const isAdmin = Boolean(u.is_admin === true);

      if (accAvatarBadge) {
        const parts = displayName.split(/\s+/).filter(Boolean);
        let initials = "O";
        if (parts.length >= 2) initials = (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        else if (parts.length === 1) initials = parts[0].slice(0, 2).toUpperCase();
        accAvatarBadge.textContent = initials || "O";
      }
      if (accDisplayName) accDisplayName.textContent = displayName;
      if (accUsernameHandle) accUsernameHandle.textContent = username ? ("@" + username) : "No username set";
      if (accProviderBadge) accProviderBadge.textContent = providerLabel;
      if (accVerifiedBadge) {
        accVerifiedBadge.classList.remove("is-ok", "is-warn");
        if (isVerified) {
          accVerifiedBadge.textContent = "Verified";
          accVerifiedBadge.classList.add("is-ok");
        } else if (email) {
          accVerifiedBadge.textContent = "Unverified";
          accVerifiedBadge.classList.add("is-warn");
        } else {
          accVerifiedBadge.textContent = "Local ID";
        }
      }
      if (accRoleBadge) accRoleBadge.classList.toggle("hidden", !isAdmin);
      if (accEmailValue) accEmailValue.textContent = email || "Not set";
      if (accCopyEmailBtn) accCopyEmailBtn.classList.toggle("hidden", !email);
      if (accResendVerifyBtn) accResendVerifyBtn.classList.toggle("hidden", !(isLocalPw && email && !isVerified));
      if (accLoginIdRow && accLoginIdValue) {
        const showLoginId = Boolean(loginId && loginId.toLowerCase() !== email.toLowerCase());
        accLoginIdRow.classList.toggle("hidden", !showLoginId);
        accLoginIdValue.textContent = showLoginId ? loginId : "—";
      }
      if (accMemberSinceValue) {
        if (u.created_at) {
          try {
            accMemberSinceValue.textContent = new Date(Number(u.created_at)).toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            });
          } catch (_) {
            accMemberSinceValue.textContent = "—";
          }
        } else {
          accMemberSinceValue.textContent = "—";
        }
      }
      if (syncInputs) {
        if (accFullNameInput) accFullNameInput.value = String(u.full_name || "");
        if (accUsernameInput) accUsernameInput.value = username;
      }
      if (changePwSection) changePwSection.classList.toggle("hidden", !isLocalPw);
      if (oauthPasswordNote) oauthPasswordNote.classList.toggle("hidden", isLocalPw);
      if (oauthPasswordNoteText && !isLocalPw) {
        oauthPasswordNoteText.textContent = `Your password is managed through ${providerLabel}. You can manage active devices and export your data below.`;
      }
      if (deleteAcctPwWrap) deleteAcctPwWrap.classList.toggle("hidden", !isLocalPw);
      if (deleteAcctEmailWrap) deleteAcctEmailWrap.classList.toggle("hidden", isLocalPw);
    }

    // ===== Active Logged-In Devices (#8) =====
    async function loadActiveDevices() {
      const host = document.getElementById("activeDevicesList");
      if (!host || guestMode || !AUTH_REQUIRED || !isAuthenticated) return;
      host.textContent = "";
      const loading = document.createElement("div");
      loading.className = "chat-empty";
      loading.textContent = "Loading active sessions...";
      host.appendChild(loading);
      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase) return;
        let resp;
        try {
          resp = await fetchWithTimeout(`${edgeBase}/api/auth/sessions`, {
            credentials: "include",
            headers: buildApiHeaders(false),
            cache: "no-store",
          }, 12000);
        } catch (_) {
          await new Promise((res) => setTimeout(res, 400));
          resp = await fetchWithTimeout(`${edgeBase}/api/auth/sessions`, {
            credentials: "include",
            headers: buildApiHeaders(false),
            cache: "no-store",
          }, 12000);
        }
        if (resp.status === 401) { handleExpiredSession(); return; }
        if (!resp.ok) throw new Error("sessions " + resp.status);
        const data = await resp.json();
        const list = Array.isArray(data.sessions) ? data.sessions : [];
        if (accSessionCountValue) {
          accSessionCountValue.textContent = String(list.length);
        }
        host.textContent = "";
        if (!list.length) {
          const empty = document.createElement("div");
          empty.className = "chat-empty";
          empty.textContent = "No active sessions found.";
          host.appendChild(empty);
          return;
        }
        list.forEach((s) => {
          const card = document.createElement("div");
          card.className = "device-card";
          const meta = document.createElement("div");
          meta.className = "device-meta";
          const name = document.createElement("div");
          name.className = "device-name";
          name.textContent = String(s.device_label || "Browser Session");
          const sub = document.createElement("div");
          sub.className = "device-sub";
          const parts = [];
          if (s.country) parts.push(s.country);
          const seen = formatRelativeTime(s.last_seen_at || s.created_at);
          if (seen) parts.push("Active " + seen);
          sub.textContent = parts.join(" · ") || "Active session";
          meta.appendChild(name);
          meta.appendChild(sub);
          card.appendChild(meta);
          if (s.is_current) {
            const pill = document.createElement("span");
            pill.className = "device-pill";
            pill.textContent = "This device";
            card.appendChild(pill);
          } else {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "device-revoke-btn";
            btn.textContent = "Revoke";
            btn.addEventListener("click", async () => {
              btn.disabled = true;
              btn.textContent = "...";
              try {
                const r = await fetchWithTimeout(`${edgeBase}/api/auth/sessions/revoke`, {
                  method: "POST",
                  credentials: "include",
                  headers: buildApiHeaders(true),
                  body: JSON.stringify({ session_id: s.session_id }),
                }, 5000);
                if (r.ok) loadActiveDevices();
                else { btn.disabled = false; btn.textContent = "Revoke"; }
              } catch (_) {
                btn.disabled = false;
                btn.textContent = "Revoke";
              }
            });
            card.appendChild(btn);
          }
          host.appendChild(card);
        });
      } catch (_) {
        host.textContent = "";
        const errEl = document.createElement("div");
        errEl.className = "chat-empty";
        errEl.textContent = "Could not load active devices right now.";
        host.appendChild(errEl);
      }
    }
    const refreshDevicesBtn = document.getElementById("refreshDevicesBtn");
    if (refreshDevicesBtn) refreshDevicesBtn.addEventListener("click", () => loadActiveDevices());

    // ===== Local Zero-Dependency QR Encoder (ISO/IEC 18004 Byte Mode, ECC-L, V1-V10) =====
    function buildLocalQrMatrix(text) {
      const bytes = Array.from(new TextEncoder().encode(String(text || "")));
      const specs = [
        [1, 19, 7, [[1, 19]], []],
        [2, 34, 10, [[1, 34]], [6, 18]],
        [3, 55, 15, [[1, 55]], [6, 22]],
        [4, 80, 20, [[1, 80]], [6, 26]],
        [5, 108, 26, [[1, 108]], [6, 30]],
        [6, 136, 18, [[2, 68]], [6, 34]],
        [7, 156, 20, [[2, 78]], [6, 22, 38]],
        [8, 194, 24, [[2, 97]], [6, 24, 42]],
        [9, 232, 30, [[2, 116]], [6, 26, 46]],
        [10, 274, 18, [[2, 68], [2, 69]], [6, 28, 50]],
      ];
      let spec = null;
      for (const s of specs) {
        const lenBits = s[0] <= 9 ? 8 : 16;
        const maxBits = s[1] * 8;
        if (4 + lenBits + bytes.length * 8 <= maxBits) { spec = s; break; }
      }
      if (!spec) throw new Error("QR payload too long.");
      const [ver, totalData, ecPerBlock, blockGroups, alignCoords] = spec;
      const size = ver * 4 + 17;

      const gfExp = new Uint8Array(512);
      const gfLog = new Uint8Array(256);
      let x = 1;
      for (let i = 0; i < 255; i++) {
        gfExp[i] = x;
        gfLog[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
      }
      for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];
      const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);
      const polyMul = (p, q) => {
        const out = new Array(p.length + q.length - 1).fill(0);
        for (let i = 0; i < p.length; i++) {
          for (let j = 0; j < q.length; j++) out[i + j] ^= gfMul(p[i], q[j]);
        }
        return out;
      };
      const rsGenPoly = (deg) => {
        let g = [1];
        for (let i = 0; i < deg; i++) g = polyMul(g, [1, gfExp[i]]);
        return g;
      };
      const rsCompute = (data, deg) => {
        const gen = rsGenPoly(deg);
        const rem = new Array(deg).fill(0);
        for (const b of data) {
          const factor = b ^ rem.shift();
          rem.push(0);
          for (let j = 0; j < deg; j++) rem[j] ^= gfMul(gen[j + 1], factor);
        }
        return rem;
      };

      const bits = [];
      const pushBits = (val, count) => {
        for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
      };
      pushBits(0b0100, 4);
      pushBits(bytes.length, ver <= 9 ? 8 : 16);
      for (const b of bytes) pushBits(b, 8);
      const maxBits = totalData * 8;
      for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);
      const dataBytes = [];
      for (let i = 0; i < bits.length; i += 8) {
        let v = 0;
        for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
        dataBytes.push(v);
      }
      let padToggle = 0;
      while (dataBytes.length < totalData) {
        dataBytes.push(padToggle % 2 === 0 ? 0xec : 0x11);
        padToggle += 1;
      }

      const dataBlocks = [];
      const ecBlocks = [];
      let off = 0;
      for (const [count, dLen] of blockGroups) {
        for (let i = 0; i < count; i++) {
          const blk = dataBytes.slice(off, off + dLen);
          off += dLen;
          dataBlocks.push(blk);
          ecBlocks.push(rsCompute(blk, ecPerBlock));
        }
      }
      const codewords = [];
      const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
      for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) if (i < blk.length) codewords.push(blk[i]);
      }
      for (let i = 0; i < ecPerBlock; i++) {
        for (const blk of ecBlocks) codewords.push(blk[i]);
      }
      const finalBits = [];
      for (const cw of codewords) for (let i = 7; i >= 0; i--) finalBits.push((cw >>> i) & 1);
      const remBits = ver >= 2 && ver <= 6 ? 7 : 0;
      for (let i = 0; i < remBits; i++) finalBits.push(0);

      const mat = Array.from({ length: size }, () => new Array(size).fill(0));
      const res = Array.from({ length: size }, () => new Array(size).fill(false));
      const setMod = (r, c, dark) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        mat[r][c] = dark ? 1 : 0;
        res[r][c] = true;
      };
      const placeFinder = (tr, tc) => {
        for (let dr = -1; dr <= 7; dr++) {
          for (let dc = -1; dc <= 7; dc++) {
            const rr = tr + dr;
            const cc = tc + dc;
            if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
            const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            const isBorder = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
            const isCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
            setMod(rr, cc, isBorder || isCore);
          }
        }
      };
      placeFinder(0, 0);
      placeFinder(0, size - 7);
      placeFinder(size - 7, 0);

      if (alignCoords.length) {
        for (const ar of alignCoords) {
          for (const ac of alignCoords) {
            if (res[ar][ac]) continue;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                setMod(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
              }
            }
          }
        }
      }

      for (let i = 8; i < size - 8; i++) {
        if (!res[6][i]) setMod(6, i, i % 2 === 0);
        if (!res[i][6]) setMod(i, 6, i % 2 === 0);
      }
      setMod(size - 8, 8, true);

      for (let i = 0; i < 9; i++) {
        if (!res[8][i]) setMod(8, i, false);
        if (!res[i][8]) setMod(i, 8, false);
      }
      for (let i = 0; i < 8; i++) {
        setMod(8, size - 1 - i, false);
        if (i < 7) setMod(size - 1 - i, 8, false);
      }

      const bchRemainder = (val, gen, shift) => {
        let d = val << shift;
        const gLen = 32 - Math.clz32(gen);
        while (32 - Math.clz32(d) >= gLen) {
          d ^= gen << (32 - Math.clz32(d) - gLen);
        }
        return (val << shift) | d;
      };
      if (ver >= 7) {
        const vInfo = bchRemainder(ver, 0x1f25, 12);
        for (let i = 0; i < 18; i++) {
          const bit = ((vInfo >>> i) & 1) === 1;
          const a = Math.floor(i / 3);
          const b = i % 3;
          setMod(size - 11 + b, a, bit);
          setMod(a, size - 11 + b, bit);
        }
      }

      let bitIdx = 0;
      let upward = true;
      for (let col = size - 1; col >= 1; col -= 2) {
        if (col === 6) col -= 1;
        for (let step = 0; step < size; step++) {
          const r = upward ? size - 1 - step : step;
          for (let d = 0; d < 2; d++) {
            const c = col - d;
            if (res[r][c]) continue;
            const rawBit = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
            mat[r][c] = rawBit ^ (((r + c) % 2 === 0) ? 1 : 0);
          }
        }
        upward = !upward;
      }

      const fmt = bchRemainder((0b01 << 3) | 0b000, 0x537, 10) ^ 0x5412;
      for (let i = 0; i < 15; i++) {
        const bit = ((fmt >>> i) & 1) === 1 ? 1 : 0;
        if (i < 6) mat[i][8] = bit;
        else if (i < 8) mat[i + 1][8] = bit;
        else mat[size - 15 + i][8] = bit;
        if (i < 8) mat[8][size - 1 - i] = bit;
        else if (i < 9) mat[8][15 - i] = bit;
        else mat[8][14 - i] = bit;
      }
      return mat;
    }

    function renderLocalQrCanvas(canvas, text) {
      if (!canvas) return false;
      const mat = buildLocalQrMatrix(text);
      const n = mat.length;
      const quiet = 4;
      const total = n + quiet * 2;
      const scale = Math.max(3, Math.floor(184 / total));
      const px = total * scale;
      canvas.width = px;
      canvas.height = px;
      const c2d = canvas.getContext("2d");
      if (!c2d) return false;
      c2d.fillStyle = "#ffffff";
      c2d.fillRect(0, 0, px, px);
      c2d.fillStyle = "#0f172a";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mat[r][c]) {
            c2d.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
          }
        }
      }
      return true;
    }

    // ===== Admin 2FA Setup & Verification Screen =====
    // Declared with var so hoisted references never hit TDZ when runAuthGate() runs earlier in this file.
    var admin2faSection = document.getElementById("admin2faSection");
    var admin2faBadge = document.getElementById("admin2faBadge");
    var admin2faRefreshBtn = document.getElementById("admin2faRefreshBtn");
    var admin2faMsg = document.getElementById("admin2faMsg");
    var admin2faEnrollWrap = document.getElementById("admin2faEnrollWrap");
    var admin2faSetupBtn = document.getElementById("admin2faSetupBtn");
    var admin2faSetupBox = document.getElementById("admin2faSetupBox");
    var admin2faQrCanvas = document.getElementById("admin2faQrCanvas");
    var admin2faSecretText = document.getElementById("admin2faSecretText");
    var admin2faCopySecretBtn = document.getElementById("admin2faCopySecretBtn");
    var admin2faCopyUriBtn = document.getElementById("admin2faCopyUriBtn");
    var admin2faEnableCode = document.getElementById("admin2faEnableCode");
    var admin2faEnableBtn = document.getElementById("admin2faEnableBtn");
    var admin2faRecoveryBox = document.getElementById("admin2faRecoveryBox");
    var admin2faRecoveryList = document.getElementById("admin2faRecoveryList");
    var admin2faCopyCodesBtn = document.getElementById("admin2faCopyCodesBtn");
    var admin2faDownloadCodesBtn = document.getElementById("admin2faDownloadCodesBtn");
    var admin2faDoneCodesBtn = document.getElementById("admin2faDoneCodesBtn");
    var admin2faVerifyBox = document.getElementById("admin2faVerifyBox");
    var admin2faVerifyCode = document.getElementById("admin2faVerifyCode");
    var admin2faVerifyBtn = document.getElementById("admin2faVerifyBtn");
    var admin2faEnabledBox = document.getElementById("admin2faEnabledBox");
    var admin2faRcCount = document.getElementById("admin2faRcCount");
    var admin2faRegenCode = document.getElementById("admin2faRegenCode");
    var admin2faRegenBtn = document.getElementById("admin2faRegenBtn");
    var admin2faDisableCode = document.getElementById("admin2faDisableCode");
    var admin2faDisableBtn = document.getElementById("admin2faDisableBtn");

    var admin2faPendingSecret = "";
    var admin2faPendingUri = "";
    var admin2faRecoveryCodesMem = [];

    function resetAdmin2faTempMemory() {
      admin2faPendingSecret = "";
      admin2faPendingUri = "";
      admin2faRecoveryCodesMem = [];
      if (admin2faSecretText) admin2faSecretText.textContent = "";
      if (admin2faRecoveryList) admin2faRecoveryList.textContent = "";
      if (admin2faEnableCode) admin2faEnableCode.value = "";
      if (admin2faVerifyCode) admin2faVerifyCode.value = "";
      if (admin2faRegenCode) admin2faRegenCode.value = "";
      if (admin2faDisableCode) admin2faDisableCode.value = "";
    }

    function showAdmin2faMsg(text, kind) {
      if (!admin2faMsg) return;
      if (!text) {
        admin2faMsg.classList.add("hidden");
        admin2faMsg.textContent = "";
        return;
      }
      admin2faMsg.textContent = text;
      admin2faMsg.className = "acc-msg " + (kind === "err" ? "err" : "ok");
      admin2faMsg.classList.remove("hidden");
    }

    function syncAdmin2faVisibility() {
      var sec = admin2faSection || document.getElementById("admin2faSection");
      if (!sec) return;
      var show = !guestMode && Boolean(currentUser && currentUser.is_admin === true);
      sec.classList.toggle("hidden", !show);
      if (!show) {
        resetAdmin2faTempMemory();
        showAdmin2faMsg("", "");
      }
    }
    syncAdmin2faVisibility();

    function applyAdmin2faView(state) {
      [admin2faEnrollWrap, admin2faSetupBox, admin2faRecoveryBox, admin2faVerifyBox, admin2faEnabledBox].forEach((el) => {
        if (el) el.classList.add("hidden");
      });
      if (!admin2faBadge) return;
      if (state.mode === "setup") {
        admin2faBadge.className = "admin-2fa-badge is-warn";
        admin2faBadge.textContent = "Setting up";
        if (admin2faSetupBox) admin2faSetupBox.classList.remove("hidden");
      } else if (state.mode === "recovery") {
        admin2faBadge.className = "admin-2fa-badge is-ok";
        admin2faBadge.textContent = "Save codes";
        if (admin2faRecoveryBox) admin2faRecoveryBox.classList.remove("hidden");
      } else if (state.mode === "verify") {
        admin2faBadge.className = "admin-2fa-badge is-warn";
        admin2faBadge.textContent = "Needs verify";
        if (admin2faVerifyBox) admin2faVerifyBox.classList.remove("hidden");
      } else if (state.mode === "enabled") {
        admin2faBadge.className = "admin-2fa-badge is-ok";
        admin2faBadge.textContent = "Active";
        if (admin2faEnabledBox) admin2faEnabledBox.classList.remove("hidden");
        if (admin2faRcCount) {
          const rem = Number(state.recoveryRemaining || 0);
          admin2faRcCount.textContent = `Authenticator 2FA is active for this session. Recovery codes remaining: ${rem}.`;
        }
      } else {
        admin2faBadge.className = "admin-2fa-badge is-warn";
        admin2faBadge.textContent = "Not enabled";
        if (admin2faEnrollWrap) admin2faEnrollWrap.classList.remove("hidden");
      }
    }

    async function loadAdmin2faStatus() {
      syncAdmin2faVisibility();
      if (!admin2faSection || admin2faSection.classList.contains("hidden")) return;
      if (admin2faRecoveryCodesMem.length) return;
      try {
        const edgeBase = await ensureAuthEdgeBase();
        if (!edgeBase || !isAuthenticated) return;
        let r;
        try {
          r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/status`, {
            method: "GET",
            credentials: "include",
            headers: buildApiHeaders(false),
          }, 12000);
        } catch (_) {
          await new Promise((res) => setTimeout(res, 400));
          r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/status`, {
            method: "GET",
            credentials: "include",
            headers: buildApiHeaders(false),
          }, 12000);
        }
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.ok) {
          if (admin2faBadge) {
            admin2faBadge.className = "admin-2fa-badge is-warn";
            admin2faBadge.textContent = "Unavailable";
          }
          showAdmin2faMsg(data.error || "Unable to load 2FA status.", "err");
          return;
        }
        showAdmin2faMsg("", "");
        if (data.enabled) {
          if (data.mfa_verified) {
            applyAdmin2faView({ mode: "enabled", recoveryRemaining: data.recovery_codes_remaining });
          } else {
            applyAdmin2faView({ mode: "verify" });
          }
        } else {
          applyAdmin2faView({ mode: "enroll" });
        }
      } catch (_) {
        showAdmin2faMsg("Could not reach server to check 2FA status.", "err");
      }
    }

    function flashCopyButton(btn, label) {
      if (!btn) return;
      const orig = btn.textContent;
      btn.textContent = label || "Copied";
      setTimeout(() => { btn.textContent = orig; }, 1400);
    }

    if (admin2faRefreshBtn) admin2faRefreshBtn.addEventListener("click", () => { resetAdmin2faTempMemory(); loadAdmin2faStatus(); });
    if (admin2faSetupBtn) {
      admin2faSetupBtn.addEventListener("click", async () => {
        admin2faSetupBtn.disabled = true;
        showAdmin2faMsg("", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/setup`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: "{}",
          }, 6000);
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data.ok || !data.secret || !data.otpauth_uri) {
            showAdmin2faMsg(data.error || "Could not start 2FA setup.", "err");
            return;
          }
          admin2faPendingSecret = String(data.secret);
          admin2faPendingUri = String(data.otpauth_uri);
          if (admin2faSecretText) admin2faSecretText.textContent = admin2faPendingSecret;
          try {
            renderLocalQrCanvas(admin2faQrCanvas, admin2faPendingUri);
          } catch (_) {
            showAdmin2faMsg("QR preview unavailable; copy the setup key manually into your authenticator app.", "ok");
          }
          applyAdmin2faView({ mode: "setup" });
          if (admin2faEnableCode) {
            admin2faEnableCode.value = "";
            setTimeout(() => { try { admin2faEnableCode.focus(); } catch (_) {} }, 40);
          }
        } catch (_) {
          showAdmin2faMsg("Network error starting 2FA setup.", "err");
        } finally {
          admin2faSetupBtn.disabled = false;
        }
      });
    }
    if (admin2faCopySecretBtn) {
      admin2faCopySecretBtn.addEventListener("click", async () => {
        if (!admin2faPendingSecret) return;
        try { await navigator.clipboard.writeText(admin2faPendingSecret); flashCopyButton(admin2faCopySecretBtn, "Copied"); } catch (_) {}
      });
    }
    if (admin2faCopyUriBtn) {
      admin2faCopyUriBtn.addEventListener("click", async () => {
        if (!admin2faPendingUri) return;
        try { await navigator.clipboard.writeText(admin2faPendingUri); flashCopyButton(admin2faCopyUriBtn, "Copied"); } catch (_) {}
      });
    }
    if (admin2faEnableBtn) {
      admin2faEnableBtn.addEventListener("click", async () => {
        const code = (admin2faEnableCode && admin2faEnableCode.value || "").replace(/\s+/g, "");
        if (!/^\d{6}$/.test(code)) {
          showAdmin2faMsg("Enter the 6-digit code from your authenticator app.", "err");
          return;
        }
        admin2faEnableBtn.disabled = true;
        showAdmin2faMsg("", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/enable`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ code }),
          }, 6000);
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data.ok) {
            showAdmin2faMsg(data.error || "Invalid verification code.", "err");
            return;
          }
          admin2faPendingSecret = "";
          admin2faPendingUri = "";
          if (admin2faSecretText) admin2faSecretText.textContent = "";
          admin2faRecoveryCodesMem = Array.isArray(data.recovery_codes) ? data.recovery_codes.map(String) : [];
          if (admin2faRecoveryList) {
            admin2faRecoveryList.textContent = "";
            admin2faRecoveryCodesMem.forEach((rc) => {
              const el = document.createElement("code");
              el.textContent = rc;
              admin2faRecoveryList.appendChild(el);
            });
          }
          applyAdmin2faView({ mode: "recovery" });
          showAdmin2faMsg("2FA enabled! Save your recovery codes before closing this panel.", "ok");
        } catch (_) {
          showAdmin2faMsg("Network error enabling 2FA.", "err");
        } finally {
          admin2faEnableBtn.disabled = false;
        }
      });
    }
    if (admin2faCopyCodesBtn) {
      admin2faCopyCodesBtn.addEventListener("click", async () => {
        if (!admin2faRecoveryCodesMem.length) return;
        try {
          await navigator.clipboard.writeText(admin2faRecoveryCodesMem.join("\n"));
          flashCopyButton(admin2faCopyCodesBtn, "Copied");
        } catch (_) {}
      });
    }
    if (admin2faDownloadCodesBtn) {
      admin2faDownloadCodesBtn.addEventListener("click", () => {
        if (!admin2faRecoveryCodesMem.length) return;
        const body = [
          "Olirm Admin 2FA One-Time Recovery Codes",
          "Store in your password manager and delete this file afterward.",
          "==============================================================",
          "",
          ...admin2faRecoveryCodesMem,
          "",
        ].join("\n");
        triggerTextFileDownload("olirm-admin-2fa-recovery-codes.txt", body);
      });
    }
    if (admin2faDoneCodesBtn) {
      admin2faDoneCodesBtn.addEventListener("click", () => {
        const count = admin2faRecoveryCodesMem.length;
        resetAdmin2faTempMemory();
        showAdmin2faMsg("Admin 2FA is enabled and verified for this session.", "ok");
        applyAdmin2faView({ mode: "enabled", recoveryRemaining: count });
      });
    }
    if (admin2faVerifyBtn) {
      admin2faVerifyBtn.addEventListener("click", async () => {
        const code = (admin2faVerifyCode && admin2faVerifyCode.value || "").trim();
        if (!code) {
          showAdmin2faMsg("Enter a 6-digit code or recovery code.", "err");
          return;
        }
        admin2faVerifyBtn.disabled = true;
        showAdmin2faMsg("", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/verify`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ code }),
          }, 6000);
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data.ok) {
            showAdmin2faMsg(data.error || "Invalid 2FA or recovery code.", "err");
            return;
          }
          if (admin2faVerifyCode) admin2faVerifyCode.value = "";
          showAdmin2faMsg(data.used_recovery_code ? "Verified using a one-time recovery code." : "Admin 2FA session verified.", "ok");
          loadAdmin2faStatus();
        } catch (_) {
          showAdmin2faMsg("Network error verifying 2FA.", "err");
        } finally {
          admin2faVerifyBtn.disabled = false;
        }
      });
    }
    if (admin2faRegenBtn) {
      admin2faRegenBtn.addEventListener("click", async () => {
        const code = (admin2faRegenCode && admin2faRegenCode.value || "").replace(/\s+/g, "");
        if (!/^\d{6}$/.test(code)) {
          showAdmin2faMsg("Enter a current 6-digit authenticator code to regenerate recovery codes.", "err");
          return;
        }
        admin2faRegenBtn.disabled = true;
        showAdmin2faMsg("", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/recovery-codes/regenerate`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ code }),
          }, 6000);
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data.ok) {
            showAdmin2faMsg(data.error || "Unable to regenerate recovery codes.", "err");
            return;
          }
          if (admin2faRegenCode) admin2faRegenCode.value = "";
          admin2faRecoveryCodesMem = Array.isArray(data.recovery_codes) ? data.recovery_codes.map(String) : [];
          if (admin2faRecoveryList) {
            admin2faRecoveryList.textContent = "";
            admin2faRecoveryCodesMem.forEach((rc) => {
              const el = document.createElement("code");
              el.textContent = rc;
              admin2faRecoveryList.appendChild(el);
            });
          }
          applyAdmin2faView({ mode: "recovery" });
          showAdmin2faMsg("Generated 8 new recovery codes. Old codes no longer work — save these now.", "ok");
        } catch (_) {
          showAdmin2faMsg("Network error regenerating recovery codes.", "err");
        } finally {
          admin2faRegenBtn.disabled = false;
        }
      });
    }
    if (admin2faDisableBtn) {
      admin2faDisableBtn.addEventListener("click", async () => {
        const code = (admin2faDisableCode && admin2faDisableCode.value || "").trim();
        if (!code) {
          showAdmin2faMsg("Enter a current 6-digit code or recovery code to disable 2FA.", "err");
          return;
        }
        admin2faDisableBtn.disabled = true;
        showAdmin2faMsg("", "");
        try {
          const edgeBase = await ensureAuthEdgeBase();
          if (!edgeBase || !isAuthenticated) return;
          const r = await fetchWithTimeout(`${edgeBase}/api/admin/2fa/disable`, {
            method: "POST",
            credentials: "include",
            headers: buildApiHeaders(true),
            body: JSON.stringify({ code }),
          }, 6000);
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data.ok) {
            showAdmin2faMsg(data.error || "Unable to disable 2FA.", "err");
            return;
          }
          resetAdmin2faTempMemory();
          showAdmin2faMsg("Admin 2FA has been disabled.", "ok");
          applyAdmin2faView({ mode: "enroll" });
        } catch (_) {
          showAdmin2faMsg("Network error disabling 2FA.", "err");
        } finally {
          admin2faDisableBtn.disabled = false;
        }
      });
    }

    // ===== 2-Step Sign-Up (#25) =====
    function setSignupStep(step) {
      signupStep = step === 2 ? 2 : 1;
      const p1 = document.getElementById("signupStep1Pane");
      const p2 = document.getElementById("signupStep2Pane");
      const pill1 = document.getElementById("signupStep1Pill");
      const pill2 = document.getElementById("signupStep2Pill");
      if (p1) p1.classList.toggle("hidden", signupStep !== 1);
      if (p2) p2.classList.toggle("hidden", signupStep !== 2);
      if (pill1) {
        pill1.classList.toggle("is-active", signupStep === 1);
        pill1.classList.toggle("is-done", signupStep === 2);
      }
      if (pill2) pill2.classList.toggle("is-active", signupStep === 2);
    }
    const signupNextBtn = document.getElementById("signupNextBtn");
    const signupBackBtn = document.getElementById("signupBackBtn");
    if (signupNextBtn) {
      signupNextBtn.addEventListener("click", () => {
        showAuthBanner(signupMessage, "");
        const fullName = (signupNameInput && signupNameInput.value || "").trim();
        const loginId = (signupIdInput && signupIdInput.value || "").trim();
        if (!fullName) {
          showAuthBanner(signupMessage, "Please enter your full name.", "error");
          if (signupNameInput) signupNameInput.focus();
          return;
        }
        if (!loginId || loginId.length < 3) {
          showAuthBanner(signupMessage, "Please enter a valid email or Login ID (at least 3 characters).", "error");
          if (signupIdInput) signupIdInput.focus();
          return;
        }
        setSignupStep(2);
        if (signupPasswordInput) setTimeout(() => { try { signupPasswordInput.focus(); } catch (_) {} }, 30);
      });
    }
    if (signupBackBtn) signupBackBtn.addEventListener("click", () => setSignupStep(1));

    // ===== Autosave & Restore Drafts (#24, never stores passwords) =====
    (function setupDraftAutosave() {
      const draftIds = [
        "paperAiInput",
        "paperQuickAskInput",
        "loginIdInput",
        "signupNameInput",
        "signupIdInput",
        "resetLoginIdInput",
      ];
      function readDrafts() {
        try {
          const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
          const parsed = raw ? JSON.parse(raw) : {};
          return parsed && typeof parsed === "object" ? parsed : {};
        } catch (_) {
          return {};
        }
      }
      function writeDrafts(obj) {
        try { localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(obj)); } catch (_) {}
      }
      const initial = readDrafts();
      draftIds.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (typeof initial[id] === "string" && initial[id] && !el.value) {
          el.value = initial[id];
        }
        let t = null;
        el.addEventListener("input", () => {
          if (t) clearTimeout(t);
          t = setTimeout(() => {
            const d = readDrafts();
            if (el.value) d[id] = el.value.slice(0, 1200);
            else delete d[id];
            writeDrafts(d);
          }, 180);
        });
      });
      function clearDraftKey(id) {
        const d = readDrafts();
        if (id in d) { delete d[id]; writeDrafts(d); }
      }
      if (paperAiForm) paperAiForm.addEventListener("submit", () => clearDraftKey("paperAiInput"));
      if (paperQuickAskForm) paperQuickAskForm.addEventListener("submit", () => clearDraftKey("paperQuickAskInput"));
      if (loginForm) loginForm.addEventListener("submit", () => clearDraftKey("loginIdInput"));
      if (signupForm) signupForm.addEventListener("submit", () => { clearDraftKey("signupNameInput"); clearDraftKey("signupIdInput"); });
      if (resetRequestForm) resetRequestForm.addEventListener("submit", () => clearDraftKey("resetLoginIdInput"));
      const clearDraftsBtn = document.getElementById("clearDraftsBtn");
      if (clearDraftsBtn) {
        clearDraftsBtn.addEventListener("click", () => {
          try { localStorage.removeItem(DRAFTS_STORAGE_KEY); } catch (_) {}
          draftIds.forEach((id) => { const el = document.getElementById(id); if (el) el.value = ""; });
          clearDraftsBtn.textContent = "Drafts Cleared ✓";
          setTimeout(() => { clearDraftsBtn.textContent = "Clear Saved Drafts"; }, 1600);
        });
      }
    })();

    // ===== Search Filters & Bulk Actions (#26, #29) =====
    const chatFilterBar = document.getElementById("chatFilterBar");
    if (chatFilterBar) {
      chatFilterBar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-chat-filter]");
        if (!btn) return;
        chatFilterValue = btn.getAttribute("data-chat-filter") || "all";
        chatFilterBar.querySelectorAll("[data-chat-filter]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderChatRows(lastLoadedChats);
      });
    }
    const chatBulkToggleBtn = document.getElementById("chatBulkToggleBtn");
    const chatBulkDoneBtn = document.getElementById("chatBulkDoneBtn");
    const chatBulkAllBtn = document.getElementById("chatBulkAllBtn");
    const chatBulkExportBtn = document.getElementById("chatBulkExportBtn");
    const chatBulkDeleteBtn = document.getElementById("chatBulkDeleteBtn");
    if (chatBulkToggleBtn) {
      chatBulkToggleBtn.addEventListener("click", () => {
        chatBulkMode = !chatBulkMode;
        if (!chatBulkMode) selectedChatIds.clear();
        renderChatRows(lastLoadedChats);
      });
    }
    if (chatBulkDoneBtn) {
      chatBulkDoneBtn.addEventListener("click", () => {
        chatBulkMode = false;
        selectedChatIds.clear();
        renderChatRows(lastLoadedChats);
      });
    }
    if (chatBulkAllBtn) {
      chatBulkAllBtn.addEventListener("click", () => {
        const vis = lastLoadedChats.filter(matchesChatFilter);
        const allSelected = vis.length > 0 && vis.every((c) => selectedChatIds.has(String(c.id || "")));
        if (allSelected) vis.forEach((c) => selectedChatIds.delete(String(c.id || "")));
        else vis.forEach((c) => selectedChatIds.add(String(c.id || "")));
        renderChatRows(lastLoadedChats);
      });
    }
    if (chatBulkExportBtn) {
      chatBulkExportBtn.addEventListener("click", () => {
        const chosen = lastLoadedChats.filter((c) => selectedChatIds.has(String(c.id || "")));
        if (!chosen.length) return;
        const lines = ["Olirm Exported Chat Summary", "===========================", ""];
        chosen.forEach((c) => {
          lines.push(`Title: ${c.title || "Conversation"}`);
          lines.push(`Updated: ${formatLocaleDateTime(c.updated_at || c.created_at)}`);
          lines.push(`Messages: ${c.message_count || 0}`);
          if (c.preview) lines.push(`Preview: ${c.preview}`);
          lines.push("---");
        });
        triggerTextFileDownload(`olirm-chats-export-${new Date().toISOString().slice(0, 10)}.txt`, lines.join("\n"));
      });
    }
    if (chatBulkDeleteBtn) {
      chatBulkDeleteBtn.addEventListener("click", async () => {
        const ids = Array.from(selectedChatIds);
        if (!ids.length) return;
        for (const id of ids) {
          await deleteChatConversation(id);
        }
        selectedChatIds.clear();
        chatBulkMode = false;
        updateChatBulkBar();
      });
    }

    const resFilterBar = document.getElementById("resFilterBar");
    if (resFilterBar) {
      resFilterBar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-res-type]");
        if (!btn) return;
        resTypeFilter = btn.getAttribute("data-res-type") || "all";
        if (resTypeFilter === "book" && activeResourceFolder) {
          const folderFiles = Array.isArray(activeResourceFolder.files) ? activeResourceFolder.files : [];
          if (!folderFiles.some((f) => matchesResourceFilters(f))) {
            activeResourceFolder = null;
          }
        }
        resFilterBar.querySelectorAll("[data-res-type]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderResources();
      });
    }
    const bmBulkToggleBtn = document.getElementById("bmBulkToggleBtn");
    const bmBulkDoneBtn = document.getElementById("bmBulkDoneBtn");
    const bmBulkAllBtn = document.getElementById("bmBulkAllBtn");
    const bmBulkExportBtn = document.getElementById("bmBulkExportBtn");
    const bmBulkDeleteBtn = document.getElementById("bmBulkDeleteBtn");
    if (bmBulkToggleBtn) {
      bmBulkToggleBtn.addEventListener("click", () => {
        bmBulkMode = !bmBulkMode;
        if (!bmBulkMode) selectedBookmarkKeys.clear();
        renderResources();
      });
    }
    if (bmBulkDoneBtn) {
      bmBulkDoneBtn.addEventListener("click", () => {
        bmBulkMode = false;
        selectedBookmarkKeys.clear();
        renderResources();
      });
    }
    if (bmBulkAllBtn) {
      bmBulkAllBtn.addEventListener("click", () => {
        const items = loadBookmarkedPapers();
        const allSelected = items.length > 0 && items.every((b) => selectedBookmarkKeys.has(b.key));
        if (allSelected) selectedBookmarkKeys.clear();
        else items.forEach((b) => selectedBookmarkKeys.add(b.key));
        renderResources();
      });
    }
    if (bmBulkExportBtn) {
      bmBulkExportBtn.addEventListener("click", () => {
        const chosen = loadBookmarkedPapers().filter((b) => selectedBookmarkKeys.has(b.key));
        if (!chosen.length) return;
        const lines = ["Olirm Bookmarked Past Papers", "============================", ""];
        chosen.forEach((b) => {
          lines.push(`${b.title || b.file} (${b.folderLabel || "Past Papers"})`);
          if (b.path) lines.push(`https://olirm.pages.dev/${String(b.path).replace(/^\/+/, "")}`);
          lines.push("");
        });
        triggerTextFileDownload(`olirm-bookmarks-${new Date().toISOString().slice(0, 10)}.txt`, lines.join("\n"));
      });
    }
    if (bmBulkDeleteBtn) {
      bmBulkDeleteBtn.addEventListener("click", () => {
        if (!selectedBookmarkKeys.size) return;
        const remaining = loadBookmarkedPapers().filter((b) => !selectedBookmarkKeys.has(b.key));
        saveBookmarkedPapers(remaining);
        selectedBookmarkKeys.clear();
        bmBulkMode = false;
        renderResources();
      });
    }

    // ===== Deep Links (#27) =====
    function syncDeepLinkHash() {
      if (_applyingDeepLink) return;
      if (!activePanelName || !isDrawerOpen()) return;
      const params = new URLSearchParams();
      params.set("screen", activePanelName);
      if (activePanelName === "resources") {
        if (resViewTab === "bookmarked") params.set("tab", "bookmarked");
        if (activeCampusId) params.set("campus", activeCampusId);
        if (activeResourceFolder && activeResourceFolder.name) params.set("course", activeResourceFolder.name);
      } else if (activePanelName === "chats" && viewingConversationId) {
        params.set("id", viewingConversationId);
      }
      try {
        history.replaceState(null, "", `${location.pathname}${location.search}#${params.toString()}`);
      } catch (_) {}
    }

    function applyDeepLinkFromHash() {
      const raw = String(location.hash || "").replace(/^#/, "");
      if (!raw || raw.includes("auth_token") || raw.includes("auth_error") || raw.includes("reset_token") || raw.includes("verify_token")) return;
      const params = new URLSearchParams(raw);
      const screen = params.get("screen") || "";
      if (!["chats", "resources", "design", "voice", "mode", "account"].includes(screen)) return;
      if (appShell && appShell.classList.contains("hidden")) return;
      _applyingDeepLink = true;
      try {
        openRailPanel(screen, false);
        if (screen === "resources") {
          const tab = params.get("tab");
          const campus = params.get("campus");
          const course = params.get("course");
          if (tab === "bookmarked") setResourceViewTab("bookmarked");
          if (campus) activeCampusId = campus;
          if (course && resourcesManifest && Array.isArray(resourcesManifest.folders)) {
            const match = resourcesManifest.folders.find((f) => String(f.name || "") === course);
            if (match) activeResourceFolder = match;
          }
          renderResources();
        } else if (screen === "chats") {
          const cid = params.get("id");
          if (cid) openChatThread(cid, "Conversation");
        }
      } finally {
        _applyingDeepLink = false;
      }
    }
    const drawerCopyLinkBtn = document.getElementById("drawerCopyLinkBtn");
    if (drawerCopyLinkBtn) {
      drawerCopyLinkBtn.addEventListener("click", async () => {
        syncDeepLinkHash();
        const urlStr = location.href;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(urlStr);
          }
          drawerCopyLinkBtn.textContent = "Copied ✓";
          setTimeout(() => { drawerCopyLinkBtn.textContent = "Copy Link"; }, 1400);
        } catch (_) {
          drawerCopyLinkBtn.textContent = "Link Ready";
          setTimeout(() => { drawerCopyLinkBtn.textContent = "Copy Link"; }, 1400);
        }
      });
    }
    window.addEventListener("hashchange", () => applyDeepLinkFromHash());
    runAuthGate();
    applyDeepLinkFromHash();

    // ===== Hierarchical Search Menu (silent Ctrl+K / Cmd+K shortcut) =====
    const cmdPaletteBackdrop = document.getElementById("cmdPaletteBackdrop");
    const cmdPaletteModal = document.getElementById("cmdPaletteModal");
    const cmdPaletteInput = document.getElementById("cmdPaletteInput");
    const cmdPaletteList = document.getElementById("cmdPaletteList");
    const cmdPaletteCloseBtn = document.getElementById("cmdPaletteCloseBtn");
    const cmdPaletteCrumb = document.getElementById("cmdPaletteCrumb");
    const cmdPaletteBackBtn = document.getElementById("cmdPaletteBackBtn");
    const cmdPaletteCrumbTitle = document.getElementById("cmdPaletteCrumbTitle");
    const topCmdPaletteBtn = document.getElementById("topCmdPaletteBtn");
    let cmdPaletteItems = [];
    let cmdPaletteIdx = 0;
    let cmdPaletteCategory = null;
    let cmdPaletteLoadingManifest = false;

    const CMDK_VOICE_LABELS = {
      Achernar: "Cute",
      Vindemiatrix: "Sweet",
      Zephyr: "Bright",
      Aoede: "Breezy",
      FishEGirl: "E-Girl",
      Leda: "Leda",
      Puck: "Puck",
    };
    const CMDK_MODE_LABELS = {
      assistant: "FAST Guide",
      tutor: "Past Papers Tutor",
      translator: "Live Translator",
    };
    const CMDK_THEME_LABELS = {
      light: "Azure",
      sunset: "Solara",
      mint: "Matrix",
      aurora: "Prism",
      pink: "Pulse",
      ocean: "Tide",
    };

    function applyCommandVoiceChoice(voiceId) {
      if (OWNER_ONLY_VOICE_LIST.indexOf(voiceId) !== -1 && !canUseOwnerVoice()) {
        if (!callLive && statusText) {
          const prev = statusText.textContent;
          statusText.textContent = "E-girl voice is coming soon.";
          setTimeout(() => {
            if (!callLive && statusText.textContent === "E-girl voice is coming soon.") {
              statusText.textContent = prev || "Tap Start Call to talk";
            }
          }, 2200);
        }
        return;
      }
      if (ALLOWED_VOICE_LIST.indexOf(voiceId) === -1) return;
      selectedVoice = voiceId;
      modeVoices[selectedCallMode] = voiceId;
      refreshPickerChips();
      saveScopedPreferences();
      syncUserPreferencesToServer();
    }

    function applyCommandModeChoice(modeId) {
      if (ALLOWED_MODE_LIST.indexOf(modeId) === -1) return;
      selectedCallMode = modeId;
      selectedVoice = getVoiceForMode(modeId);
      refreshPickerChips();
      saveScopedPreferences();
      syncUserPreferencesToServer();
    }

    function applyCommandChatFilter(filterVal) {
      chatFilterValue = filterVal || "all";
      if (chatFilterBar) {
        chatFilterBar.querySelectorAll("[data-chat-filter]").forEach((b) => {
          b.classList.toggle("is-active", (b.getAttribute("data-chat-filter") || "all") === chatFilterValue);
        });
      }
      openRailPanel("chats", true);
      if (typeof renderChatRows === "function") renderChatRows(lastLoadedChats);
    }

    function ensureManifestForSearch() {
      if (resourcesManifest || cmdPaletteLoadingManifest || typeof loadResourcesManifest !== "function") return;
      cmdPaletteLoadingManifest = true;
      Promise.resolve(loadResourcesManifest())
        .catch(() => {})
        .finally(() => {
          cmdPaletteLoadingManifest = false;
          if (cmdPaletteModal && !cmdPaletteModal.classList.contains("hidden")) {
            renderCommandPaletteList();
          }
        });
    }

    function buildCommandCategories() {
      const activeVoiceName = CMDK_VOICE_LABELS[selectedVoice] || selectedVoice || "Cute";
      const activeModeName = CMDK_MODE_LABELS[selectedCallMode] || "FAST Guide";
      const currentThemeKey = document.body.getAttribute("data-theme") || "light";
      const activeThemeName = CMDK_THEME_LABELS[currentThemeKey] || "Azure";
      const chatCount = Array.isArray(lastLoadedChats) ? lastLoadedChats.length : 0;
      const campusCount = resourcesManifest && Array.isArray(resourcesManifest.campuses) ? resourcesManifest.campuses.length : 0;
      const folderCount = resourcesManifest && Array.isArray(resourcesManifest.folders) ? resourcesManifest.folders.length : 0;

      return [
        {
          id: "voices",
          title: "Voices",
          subtitle: `Active: ${activeVoiceName} · Switch or preview voices`,
          badge: "V",
          keywords: "voice audio speak sound tone cute sweet bright breezy achernar vindemiatrix zephyr aoede",
          getSubItems: () => {
            const list = [
              { title: "Cute (Achernar)", subtitle: "Soft, playful & friendly · FAST Guide default", badge: "C", group: "Voices", active: selectedVoice === "Achernar", keywords: "voice cute achernar fast guide", run: () => applyCommandVoiceChoice("Achernar") },
              { title: "Sweet (Vindemiatrix)", subtitle: "Gentle, calm & comforting study tone", badge: "S", group: "Voices", active: selectedVoice === "Vindemiatrix", keywords: "voice sweet vindemiatrix warm", run: () => applyCommandVoiceChoice("Vindemiatrix") },
              { title: "Bright (Zephyr)", subtitle: "Crisp, energetic & clear · Past Papers default", badge: "B", group: "Voices", active: selectedVoice === "Zephyr", keywords: "voice bright zephyr past papers", run: () => applyCommandVoiceChoice("Zephyr") },
              { title: "Breezy (Aoede)", subtitle: "Smooth, effortless · Live Translator default", badge: "A", group: "Voices", active: selectedVoice === "Aoede", keywords: "voice breezy aoede translator", run: () => applyCommandVoiceChoice("Aoede") },
            ];
            if (canUseOwnerVoice()) {
              list.push({ title: "E-Girl (FishEGirl)", subtitle: "Owner custom voice", badge: "E", group: "Voices", active: selectedVoice === "FishEGirl", keywords: "voice egirl fishegirl owner", run: () => applyCommandVoiceChoice("FishEGirl") });
            }
            list.push({ title: "Open Voice Studio Panel", subtitle: "Preview voice cards & audio settings", badge: "V", group: "Voices", keywords: "voice studio panel settings", run: () => openRailPanel("voice", false) });
            return list;
          },
        },
        {
          id: "models",
          title: "Models & Modes",
          subtitle: `Active: ${activeModeName} · Switch AI mode or call`,
          badge: "M",
          keywords: "model mode ai assistant tutor translator call voice paper ai fast guide",
          getSubItems: () => [
            { title: "FAST Guide (Assistant)", subtitle: "Everyday campus, degree & study guidance", badge: "F", group: "Models", active: selectedCallMode === "assistant", keywords: "mode model fast guide assistant", run: () => applyCommandModeChoice("assistant") },
            { title: "Past Papers Tutor", subtitle: "Step-by-step exam prep & solution walkthroughs", badge: "P", group: "Models", active: selectedCallMode === "tutor", keywords: "mode model past papers tutor exam", run: () => applyCommandModeChoice("tutor") },
            { title: "Live Translator", subtitle: "Real-time English & Roman Urdu translation", badge: "T", group: "Models", active: selectedCallMode === "translator", keywords: "mode model live translator urdu english", run: () => applyCommandModeChoice("translator") },
            { title: callLive ? "End Active Call" : "Start Live Voice Call", subtitle: "Talk hands-free with Olirm Live AI", badge: "L", group: "Models", keywords: "call live start end microphone voice", run: () => { if (callLive) endCall(); else startCall(); } },
            { title: "Ask Olirm Paper AI", subtitle: "Open the floating Paper AI text & voice assistant", badge: "A", group: "Models", keywords: "paper ai ask chat floating assistant", run: () => openPaperAiBox({ folderName: activeResourceFolder ? activeResourceFolder.name : "" }, false) },
            { title: "Open Call Modes Panel", subtitle: "View mode cards & instructions", badge: "M", group: "Models", keywords: "call modes panel cards", run: () => openRailPanel("mode", false) },
          ],
        },
        {
          id: "chats",
          title: "Chats & History",
          subtitle: chatCount ? `${chatCount} recent chats · Filter or open` : "Browse & filter saved conversations",
          badge: "C",
          keywords: "chat chats history conversations recent transcripts paper voice filter",
          getSubItems: (searching) => {
            const list = [
              { title: "Open All Chat History", subtitle: "View all saved voice & Paper AI chats", badge: "H", group: "Chats", keywords: "chat history all open", run: () => applyCommandChatFilter("all") },
              { title: "Filter: Paper AI Chats", subtitle: "Show only Past Paper AI threads", badge: "P", group: "Chats", keywords: "chat filter paper ai threads", run: () => applyCommandChatFilter("paper") },
              { title: "Filter: Voice Chats", subtitle: "Show only live voice call transcripts", badge: "V", group: "Chats", keywords: "chat filter voice transcripts", run: () => applyCommandChatFilter("voice") },
              { title: "Filter: Last 7 Days", subtitle: "Recent study sessions from this week", badge: "7", group: "Chats", keywords: "chat filter recent 7 days week", run: () => applyCommandChatFilter("recent") },
            ];
            if (Array.isArray(lastLoadedChats) && lastLoadedChats.length) {
              const subset = searching ? lastLoadedChats : lastLoadedChats.slice(0, 8);
              subset.forEach((c) => {
                if (!c || !c.id) return;
                const cTitle = String(c.title || "Conversation");
                const cSub = String(c.preview || formatLocaleDateTime(c.updated_at || c.created_at) || "Saved conversation");
                list.push({
                  title: cTitle,
                  subtitle: cSub,
                  badge: "C",
                  group: "History",
                  keywords: `chat history ${cTitle} ${cSub}`,
                  run: () => {
                    openRailPanel("chats", false);
                    openChatThread(c.id, cTitle);
                  },
                });
              });
            }
            return list;
          },
        },
        {
          id: "papers",
          title: "Past Papers",
          subtitle: campusCount ? `${campusCount} campuses · ${folderCount} courses & bookmarks` : "Browse campuses, courses, bookmarks & Paper AI",
          badge: "P",
          keywords: "past papers pdf campus courses bookmarks library exams mid final quiz",
          getSubItems: (searching) => {
            const list = [
              { title: "Browse All Past Papers", subtitle: "Open the Past Papers library", badge: "P", group: "Papers", keywords: "browse all past papers library pdf", run: () => { activeResourceFolder = null; setResourceViewTab("all"); openRailPanel("resources", false); } },
              { title: "Bookmarked Papers", subtitle: "Open your saved & bookmarked exam papers", badge: "B", group: "Papers", keywords: "bookmarked saved papers favorites", run: () => { setResourceViewTab("bookmarked"); openRailPanel("resources", false); } },
              { title: "Ask Olirm Paper AI", subtitle: "Ask questions about any past paper", badge: "A", group: "Papers", keywords: "ask paper ai question solve", run: () => openPaperAiBox({ folderName: activeResourceFolder ? activeResourceFolder.name : "" }, false) },
            ];
            if (resourcesManifest && Array.isArray(resourcesManifest.campuses)) {
              resourcesManifest.campuses.forEach((camp) => {
                if (!camp || !camp.id) return;
                const campName = String(camp.name || camp.id);
                list.push({
                  title: `Campus: ${campName}`,
                  subtitle: "Filter past papers by this campus",
                  badge: "C",
                  group: "Papers",
                  keywords: `campus ${campName} papers`,
                  run: () => { activeCampusId = camp.id; activeResourceFolder = null; setResourceViewTab("all"); openRailPanel("resources", false); renderResources(); },
                });
              });
            }
            if (resourcesManifest && Array.isArray(resourcesManifest.folders)) {
              const folders = searching ? resourcesManifest.folders : resourcesManifest.folders.slice(0, 12);
              folders.forEach((folder) => {
                if (!folder || !folder.name) return;
                const fname = String(folder.name);
                const fcount = Array.isArray(folder.files) ? folder.files.length : 0;
                const fsub = `${folder.campus || folder.subtitle || "FAST"} · ${fcount} files`;
                list.push({
                  title: fname,
                  subtitle: fsub,
                  badge: "F",
                  group: "Papers",
                  keywords: `course folder paper ${fname} ${fsub}`,
                  run: () => { activeResourceFolder = folder; setResourceViewTab("all"); openRailPanel("resources", false); renderResources(); },
                });
              });
            }
            return list;
          },
        },
        {
          id: "themes",
          title: "Themes & Worlds",
          subtitle: `Active: ${activeThemeName} · Switch interactive backdrop`,
          badge: "T",
          keywords: "theme themes design world color backdrop azure solara matrix prism pulse tide",
          getSubItems: () => {
            const list = ["light", "sunset", "mint", "aurora", "pink", "ocean"].map((th) => ({
              title: CMDK_THEME_LABELS[th],
              subtitle: `Apply ${CMDK_THEME_LABELS[th]} theme world`,
              badge: "T",
              group: "Themes",
              active: currentThemeKey === th,
              keywords: `theme world ${CMDK_THEME_LABELS[th]} ${th}`,
              run: () => { applyDesignTheme(th, true, false); saveScopedPreferences(); syncUserPreferencesToServer(); },
            }));
            list.push({ title: "Open Themes Studio", subtitle: "Preview animated theme cards", badge: "T", group: "Themes", keywords: "themes studio panel design", run: () => openRailPanel("design", false) });
            return list;
          },
        },
        {
          id: "account",
          title: "Account & Actions",
          subtitle: "Logged-in devices, deep link, tour & home",
          badge: "A",
          keywords: "account devices sessions security logout sign out link copy tour home",
          getSubItems: () => {
            const list = [
              { title: "Logged-In Devices & Account", subtitle: "View sessions, security & sign-out options", badge: "D", group: "Account", keywords: "account devices logged in sessions security logout", run: () => openRailPanel("account", false) },
            ];
            if (currentUser && currentUser.is_admin === true) {
              list.push({ title: "Admin 2FA & Security", subtitle: "Set up or verify your authenticator app", badge: "2", group: "Account", keywords: "admin 2fa totp authenticator recovery codes", run: () => openRailPanel("account", false) });
            }
            list.push(
              {
                title: "Copy Link to Current View",
                subtitle: "Copy shareable link to clipboard",
                badge: "L",
                group: "Account",
                keywords: "copy deep link share url",
                run: () => {
                  const copyBtn = document.getElementById("drawerCopyLinkBtn");
                  if (copyBtn) { copyBtn.click(); return; }
                  try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href); } catch (_) {}
                },
              },
              { title: "Replay Quick Tour", subtitle: "Walk through Olirm's main features", badge: "?", group: "Account", keywords: "help replay quick tour onboarding", run: () => startOnboardingTour(true) },
              { title: "Return to Olirm Home Page", subtitle: "Go to landing website", badge: "H", group: "Account", keywords: "home landing website return", run: () => { window.location.href = "./?home=1"; } }
            );
            return list;
          },
        },
      ];
    }

    function returnToCommandCategories() {
      cmdPaletteCategory = null;
      cmdPaletteIdx = 0;
      if (cmdPaletteInput) cmdPaletteInput.value = "";
      renderCommandPaletteList();
      try { if (cmdPaletteInput) cmdPaletteInput.focus(); } catch (_) {}
    }

    function drillIntoCommandCategory(catId) {
      cmdPaletteCategory = catId;
      cmdPaletteIdx = 0;
      if (cmdPaletteInput) cmdPaletteInput.value = "";
      if (catId === "papers") ensureManifestForSearch();
      renderCommandPaletteList();
      try { if (cmdPaletteInput) cmdPaletteInput.focus(); } catch (_) {}
    }

    function matchesCommandQuery(item, q) {
      if (!q) return true;
      const hay = `${item.title || ""} ${item.subtitle || ""} ${item.group || ""} ${item.keywords || ""}`.toLowerCase();
      return hay.includes(q);
    }

    function renderCommandPaletteList() {
      if (!cmdPaletteList) return;
      const q = (cmdPaletteInput && cmdPaletteInput.value || "").trim().toLowerCase();
      const categories = buildCommandCategories();
      const activeCat = cmdPaletteCategory ? categories.find((c) => c.id === cmdPaletteCategory) : null;

      if (cmdPaletteCrumb) {
        if (activeCat) {
          cmdPaletteCrumb.classList.remove("hidden");
          if (cmdPaletteCrumbTitle) cmdPaletteCrumbTitle.textContent = activeCat.title;
        } else {
          cmdPaletteCrumb.classList.add("hidden");
          if (cmdPaletteCrumbTitle) cmdPaletteCrumbTitle.textContent = "";
        }
      }

      let rows = [];
      if (activeCat) {
        rows = activeCat.getSubItems(!!q).filter((it) => matchesCommandQuery(it, q));
      } else if (!q) {
        rows = categories.map((cat) => ({
          title: cat.title,
          subtitle: cat.subtitle,
          badge: cat.badge,
          group: "",
          isCategory: true,
          run: () => drillIntoCommandCategory(cat.id),
        }));
      } else {
        categories.forEach((cat) => {
          if (matchesCommandQuery({ title: cat.title, subtitle: cat.subtitle, keywords: cat.keywords }, q)) {
            rows.push({
              title: cat.title,
              subtitle: cat.subtitle,
              badge: cat.badge,
              group: "Menu",
              isCategory: true,
              run: () => drillIntoCommandCategory(cat.id),
            });
          }
          cat.getSubItems(true).forEach((sub) => {
            if (matchesCommandQuery(sub, q)) rows.push(sub);
          });
        });
      }

      cmdPaletteItems = rows;
      if (cmdPaletteIdx >= cmdPaletteItems.length) cmdPaletteIdx = 0;
      cmdPaletteList.textContent = "";

      if (!cmdPaletteItems.length) {
        const empty = document.createElement("div");
        empty.className = "cmdk-empty";
        empty.textContent = activeCat ? `No matching options in ${activeCat.title}.` : "No matching options.";
        cmdPaletteList.appendChild(empty);
        return;
      }

      cmdPaletteItems.forEach((it, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cmdk-item" + (idx === cmdPaletteIdx ? " is-selected" : "");
        btn.setAttribute("role", "option");

        const main = document.createElement("span");
        main.className = "cmdk-item-main";

        const badge = document.createElement("span");
        badge.className = "cmdk-item-badge";
        badge.setAttribute("aria-hidden", "true");
        badge.textContent = it.badge || "•";

        const textWrap = document.createElement("span");
        textWrap.className = "cmdk-item-text";

        const titleEl = document.createElement("span");
        titleEl.className = "cmdk-item-title";
        titleEl.textContent = it.title || "";
        textWrap.appendChild(titleEl);

        if (it.subtitle) {
          const subEl = document.createElement("span");
          subEl.className = "cmdk-item-sub";
          subEl.textContent = it.subtitle;
          textWrap.appendChild(subEl);
        }

        main.appendChild(badge);
        main.appendChild(textWrap);
        btn.appendChild(main);

        const right = document.createElement("span");
        right.className = "cmdk-item-right";
        if (it.active) {
          const pill = document.createElement("span");
          pill.className = "cmdk-active-pill";
          pill.textContent = "Active";
          right.appendChild(pill);
        }
        if (it.group && !activeCat) {
          const grp = document.createElement("span");
          grp.className = "cmdk-item-group";
          grp.textContent = it.group;
          right.appendChild(grp);
        }
        if (it.isCategory) {
          const chev = document.createElement("span");
          chev.className = "cmdk-chevron";
          chev.setAttribute("aria-hidden", "true");
          chev.textContent = "›";
          right.appendChild(chev);
        }
        btn.appendChild(right);

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (it.isCategory) {
            it.run();
          } else {
            closeCommandPalette();
            it.run();
          }
        });
        cmdPaletteList.appendChild(btn);
      });

      const activeBtn = cmdPaletteList.querySelector(".cmdk-item.is-selected");
      if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
        activeBtn.scrollIntoView({ block: "nearest" });
      }
    }

    function openCommandPalette() {
      if (!cmdPaletteModal || (appShell && appShell.classList.contains("hidden"))) return;
      cmdPaletteCategory = null;
      cmdPaletteIdx = 0;
      if (cmdPaletteInput) cmdPaletteInput.value = "";
      if (cmdPaletteBackdrop) cmdPaletteBackdrop.classList.remove("hidden");
      cmdPaletteModal.classList.remove("hidden");
      ensureManifestForSearch();
      renderCommandPaletteList();
      setTimeout(() => { try { if (cmdPaletteInput) cmdPaletteInput.focus(); } catch (_) {} }, 30);
    }

    function closeCommandPalette() {
      cmdPaletteCategory = null;
      if (cmdPaletteBackdrop) cmdPaletteBackdrop.classList.add("hidden");
      if (cmdPaletteModal) cmdPaletteModal.classList.add("hidden");
    }

    if (topCmdPaletteBtn) topCmdPaletteBtn.addEventListener("click", (e) => { e.stopPropagation(); openCommandPalette(); });
    if (cmdPaletteModal) cmdPaletteModal.addEventListener("click", (e) => e.stopPropagation());
    if (cmdPaletteBackdrop) cmdPaletteBackdrop.addEventListener("click", (e) => { e.stopPropagation(); closeCommandPalette(); });
    if (cmdPaletteCloseBtn) cmdPaletteCloseBtn.addEventListener("click", (e) => { e.stopPropagation(); closeCommandPalette(); });
    if (cmdPaletteBackBtn) cmdPaletteBackBtn.addEventListener("click", (e) => { e.stopPropagation(); returnToCommandCategories(); });
    if (cmdPaletteInput) {
      cmdPaletteInput.addEventListener("input", () => { cmdPaletteIdx = 0; renderCommandPaletteList(); });
      cmdPaletteInput.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          cmdPaletteIdx = (cmdPaletteIdx + 1) % Math.max(1, cmdPaletteItems.length);
          renderCommandPaletteList();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          cmdPaletteIdx = (cmdPaletteIdx - 1 + Math.max(1, cmdPaletteItems.length)) % Math.max(1, cmdPaletteItems.length);
          renderCommandPaletteList();
        } else if ((e.key === "Backspace" || e.key === "ArrowLeft") && !cmdPaletteInput.value && cmdPaletteCategory) {
          e.preventDefault();
          returnToCommandCategories();
        } else if (e.key === "Enter" && cmdPaletteItems[cmdPaletteIdx]) {
          e.preventDefault();
          const chosen = cmdPaletteItems[cmdPaletteIdx];
          if (chosen.isCategory) {
            chosen.run();
          } else {
            closeCommandPalette();
            chosen.run();
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          if (cmdPaletteCategory) returnToCommandCategories();
          else closeCommandPalette();
        }
      });
    }
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "k") {
        if (appShell && !appShell.classList.contains("hidden")) {
          e.preventDefault();
          if (cmdPaletteModal && !cmdPaletteModal.classList.contains("hidden")) closeCommandPalette();
          else openCommandPalette();
        }
      } else if (e.key === "Escape" && cmdPaletteModal && !cmdPaletteModal.classList.contains("hidden")) {
        if (cmdPaletteCategory) returnToCommandCategories();
        else closeCommandPalette();
      }
    });

    // ===== Onboarding Tour (#22) =====
    const tourBackdrop = document.getElementById("tourBackdrop");
    const tourCard = document.getElementById("tourCard");
    const tourStepBadge = document.getElementById("tourStepBadge");
    const tourTitle = document.getElementById("tourTitle");
    const tourBody = document.getElementById("tourBody");
    const tourSkipBtn = document.getElementById("tourSkipBtn");
    const tourNextBtn = document.getElementById("tourNextBtn");
    const TOUR_STEPS = [
      { title: "Live Voice Help", body: "Tap Start Call anytime for natural voice tutoring in English or Roman Urdu. Interrupt Olirm whenever you want." },
      { title: "Past Papers & Paper AI", body: "Open the folder icon on the right sidebar to browse 2,918+ papers by campus, filter by exam type/year, bookmark, or double-click any paper to ask Olirm AI." },
      { title: "Quick Search Menu", body: "Click Search in the top bar anytime to browse Voices, Models, Chats & History, Past Papers, and Themes with instant sub-options." },
      { title: "Your Themes & Devices", body: "Pick from 6 interactive worlds, manage logged-in devices under Account, and copy deep links straight from any drawer header." },
    ];
    let tourStepIdx = 0;

    function finishTour() {
      try { localStorage.setItem(TOUR_DONE_STORAGE_KEY, "1"); } catch (_) {}
      if (tourBackdrop) tourBackdrop.classList.add("hidden");
      if (tourCard) tourCard.classList.add("hidden");
    }
    function renderTourStep() {
      const s = TOUR_STEPS[tourStepIdx];
      if (!s) { finishTour(); return; }
      if (tourStepBadge) tourStepBadge.textContent = `Step ${tourStepIdx + 1} of ${TOUR_STEPS.length}`;
      if (tourTitle) tourTitle.textContent = s.title;
      if (tourBody) tourBody.textContent = s.body;
      if (tourNextBtn) tourNextBtn.textContent = tourStepIdx === TOUR_STEPS.length - 1 ? "Got it!" : "Next →";
    }
    function startOnboardingTour(force = false) {
      if (!tourCard || (appShell && appShell.classList.contains("hidden"))) return;
      if (!force) {
        try { if (localStorage.getItem(TOUR_DONE_STORAGE_KEY) === "1") return; } catch (_) {}
      }
      tourStepIdx = 0;
      if (tourBackdrop) tourBackdrop.classList.remove("hidden");
      tourCard.classList.remove("hidden");
      renderTourStep();
    }
    if (tourSkipBtn) tourSkipBtn.addEventListener("click", () => finishTour());
    if (tourBackdrop) tourBackdrop.addEventListener("click", () => finishTour());
    if (tourNextBtn) {
      tourNextBtn.addEventListener("click", () => {
        if (tourStepIdx >= TOUR_STEPS.length - 1) finishTour();
        else { tourStepIdx++; renderTourStep(); }
      });
    }
    const replayTourBtn = document.getElementById("replayTourBtn");
    const guestReplayTourBtn = document.getElementById("guestReplayTourBtn");
    if (replayTourBtn) replayTourBtn.addEventListener("click", () => { toggleAccountPopover(false); startOnboardingTour(true); });
    if (guestReplayTourBtn) guestReplayTourBtn.addEventListener("click", () => { toggleAccountPopover(false); startOnboardingTour(true); });
    setTimeout(() => startOnboardingTour(false), 900);

    // Keyboard typewriter + backspace erase loop for login backdrop watermark (synced with 3D mascot)
    (function () {
      const textEl = document.getElementById("authTypeText");
      const caretEl = document.getElementById("authTypeCaret");
      const shellEl = document.getElementById("authShell");
      const mascotWrap = document.getElementById("authMascotWrap");
      const mascotCanvas = document.getElementById("authMascotCanvas");
      if (!textEl || !shellEl) return;

      const entries = [
        { word: "Coder", mascot: "theme-mint" },
        { word: "Researcher", mascot: "theme-sunset" },
        { word: "Support", mascot: "theme-light" },
        { word: "Designer", mascot: "theme-aurora" },
        { word: "Translator", mascot: "theme-pink" },
        { word: "Analyst", mascot: "theme-ocean" },
        { word: "Olirm", mascot: "mode-assistant" },
      ];
      let wordIdx = 0;
      let charIdx = 0;
      let isDeleting = false;
      let swapTimer = null;

      function syncAuthMascot(idx, animate) {
        if (!mascotCanvas || typeof drawOlirmMascot !== "function") return;
        const entry = entries[idx % entries.length];
        if (!animate || !mascotWrap) {
          drawOlirmMascot(mascotCanvas, entry.mascot, 112, 96);
          return;
        }
        mascotWrap.classList.add("is-swapping");
        clearTimeout(swapTimer);
        swapTimer = setTimeout(() => {
          drawOlirmMascot(mascotCanvas, entry.mascot, 112, 96);
          mascotWrap.classList.remove("is-swapping");
        }, 120);
      }

      syncAuthMascot(wordIdx, false);

      function tick() {
        if (shellEl.classList.contains("hidden")) {
          setTimeout(tick, 400);
          return;
        }
        const word = entries[wordIdx].word;
        if (!isDeleting) {
          charIdx++;
          textEl.textContent = word.slice(0, charIdx);
          if (caretEl) caretEl.classList.add("is-typing");
          if (charIdx >= word.length) {
            if (caretEl) caretEl.classList.remove("is-typing");
            isDeleting = true;
            setTimeout(tick, 1450);
          } else {
            setTimeout(tick, 95 + Math.floor(Math.random() * 45));
          }
        } else {
          charIdx--;
          textEl.textContent = word.slice(0, Math.max(0, charIdx));
          if (caretEl) caretEl.classList.add("is-typing");
          if (charIdx <= 0) {
            if (caretEl) caretEl.classList.remove("is-typing");
            isDeleting = false;
            wordIdx = (wordIdx + 1) % entries.length;
            syncAuthMascot(wordIdx, true);
            setTimeout(tick, 320);
          } else {
            setTimeout(tick, 58 + Math.floor(Math.random() * 24));
          }
        }
      }

      tick();
    })();
