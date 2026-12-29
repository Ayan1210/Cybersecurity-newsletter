# ⏱ Countdown Timer

A clean, mobile-ready countdown timer with interval beep alerts.

## Features

- Set any duration in seconds
- **Beep alerts:**
  - Every 10-second interval → 1 beep
  - At 5 seconds → 2 beeps
  - At 3 seconds → 3 beeps
  - At 0 (done) → 4 beeps
- Animated ring progress display
- Color shifts: cyan → amber (≤10s) → red (≤5s)
- Event log panel
- Pause / Resume support

---

## Running as a Web App

Simply open `index.html` in any modern browser. No build step needed.

---

## Converting to a Mobile App

### Option A — Progressive Web App (PWA) — Easiest

Add these two files to the same folder:

**`manifest.json`**
```json
{
  "name": "Countdown Timer",
  "short_name": "Timer",
  "start_url": "/index.html",
  "display": "standalone",
  "background_color": "#0a0c10",
  "theme_color": "#00e5ff",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

Add inside `<head>` of index.html:
```html
<link rel="manifest" href="manifest.json">
<meta name="theme-color" content="#00e5ff">
```

Then serve over HTTPS (e.g. Netlify free tier, GitHub Pages).
Users can tap **"Add to Home Screen"** on iOS/Android — it behaves like a native app.

---

### Option B — Capacitor (true native APK/IPA) — Recommended

Capacitor wraps your HTML/JS into a real native app.

```bash
# 1. Install
npm install @capacitor/core @capacitor/cli @capacitor/android

# 2. Init (run in this folder)
npx cap init "Countdown Timer" com.yourname.timer

# 3. Add Android
npx cap add android

# 4. Copy web files
npx cap copy

# 5. Open in Android Studio
npx cap open android
```

Then build → Run on device or export APK from Android Studio.
For iOS you need a Mac + Xcode: `npx cap add ios && npx cap open ios`

---

### Option C — Tauri (Desktop: Windows / Mac / Linux)

```bash
npm create tauri-app
# point it to index.html as the frontend
npm run tauri build
```

Produces a lightweight native binary (~3 MB).

---

## Test Results

Tests run automatically on page load. Open **DevTools → Console** to see:

- **Test 1** — `formatTime()` edge cases (0s, 60s, 90s, 599s …)
- **Test 2** — Milestone beep logic (10× intervals, 5s double, 3s triple)
- **Test 3** — Ring progress offset calculation (full, half, empty, quarter)

All 15 assertions should show ✔ PASS.
