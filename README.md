# Olirm

**Olirm** (pronounced *"Oh-lirm"*) is a real-time AI voice assistant, live translator, and FAST-NUCES past papers study tutor built for natural spoken conversations in **English** and **Roman Urdu / Urdu**.

- **Website:** [https://olirm.pages.dev/](https://olirm.pages.dev/)
- **Voice & Past Papers App:** [https://olirm.pages.dev/voice-app.html](https://olirm.pages.dev/voice-app.html)

---

## What's Inside Olirm

### Real-Time Voice Calls with Instant Interruption
- Start a live voice call directly from the browser on desktop or mobile with a single tap on **Start Call**.
- Interrupt naturally while Olirm is speaking — it stops immediately and listens to you.

### 3 Dedicated Call Modes
- **FAST Guide:** Guidance for FAST-NUCES students — starting with Chiniot-Faisalabad (CFD) campus and covering all campuses — including FLEX, GPA & attendance rules, and everyday campus questions.
- **Past Papers:** Interactive voice tutor for exam practice, dry runs, lab prep, and walkthroughs.
- **Translator:** Instant spoken Urdu / Roman Urdu ↔ English live translation.

### FAST-NUCES Past Papers Library (`2,918` Papers across `102` Course Folders)
- Organized across all **6 campuses**: Chiniot-Faisalabad, Islamabad, Karachi, Lahore, Peshawar, and Multan.
- Fast campus and course browsing, instant search filtering, smooth touch scrolling, and local bookmarking.
- Built-in **Ask Olirm AI** (text or voice) to ask questions about any paper or course folder.

### Voices & Interactive Themes
- Multiple selectable voice personalities (**Cute**, **Sweet**, **Bright**, **Breezy**, plus upcoming voices).
- Customizable interactive glass themes with animated worlds, saved per account.

### Accounts, Guest Mode & Call History
- **Continue as Guest:** Explore Olirm immediately with local bookmarks and preferences stored on your device.
- **Signed-In Accounts:** Sign in with **Google** or **Email & Password** to sync your theme, voice, and private call transcripts across sessions.
- **Recent Call History:** Stores up to the **10 most recent** conversations per account (automatically removing the oldest on the 11th call), with options to view, export, or delete any chat. Urdu conversations are saved in Roman Urdu and other languages in English.

### Privacy & Security
- Strict per-account data isolation — each user can only access their own data and chat history.
- All API keys and secrets are kept exclusively server-side (never exposed in the browser).
- Protected with `HttpOnly` / `Secure` session cookies, session-bound CSRF checks, strict Content Security Policy (CSP), and rate limiting.

---

## Repository Structure

```text
Olirm/
├── docs/                   # Web app frontend (landing page, voice app, PWA & Past Papers)
│   ├── index.html          # Olirm homepage
│   ├── voice-app.html      # Live voice & Past Papers web app
│   ├── app.js              # Client logic (voice calls, modes, themes, chats, Past Papers)
│   ├── sw.js               # Service worker & offline shell caching
│   ├── manifest.webmanifest# PWA manifest
│   ├── privacy.html        # Privacy Policy
│   ├── terms.html          # Terms of Service
│   └── resources/          # Scanned & redacted Past Papers PDFs and manifest.json
├── cloudflare-worker/      # Edge API backend (auth, D1 database, voice sessions & Paper AI)
│   ├── worker.js
│   └── wrangler.jsonc
└── tests/                  # Automated security & verification tests
```

---

## Links & Support

- **Privacy Policy:** [https://olirm.pages.dev/privacy.html](https://olirm.pages.dev/privacy.html)
- **Terms of Service:** [https://olirm.pages.dev/terms.html](https://olirm.pages.dev/terms.html)
- **Support:** [olirm.support@gmail.com](mailto:olirm.support@gmail.com)
