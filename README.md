# Screvo — Mobile (Expo SDK 57)

Screvo turns a screen recording into a polished 9:16 product demo, tutorial or
SOP: it finds the steps, writes and speaks the narration, and cuts the footage
down to the parts worth showing.

Screvo is a product of **VishTech**. The company page, privacy policy and terms
live in `public/` (`/vishtech`, `/privacy`, `/terms` on the site).

A full **native** React Native port of Screvo, built with **Expo SDK 57**
(`expo@57.0.22`, React Native 0.86.3, React 19.2, Reanimated 4.5, expo-router 57).

Everything the app needs lives in this folder. Domain logic mirrors the web
builds of Screvo: the Zustand store,
`lib/opus.ts` (the Claude Opus reasoning layer), types, and demo data are ported
almost verbatim; every screen and editor component is rebuilt on native
primitives (`View` / `Text` / `Pressable`, Reanimated, gesture-handler,
react-native-svg, AsyncStorage).

## Run

```bash
npm install            # already done if node_modules/ exists
```

### Expo Go (simplest — needs Expo Go on SDK 57)

```bash
npx expo start
```

Then press `a` (Android) / `i` (iOS), or scan the QR from the Expo Go app.

> Ask Screvo's microphone permission is a **native** permission. It works in
> Expo Go, but if you hit a native-module error, use the dev-client path below.

### Android dev client (USB debugging on, device authorised)

```bash
npx expo run:android
```

Builds a dev client, installs it to the connected device over adb, and starts
Metro. Needs Android Studio / the Android SDK + a JDK on your machine.

### iOS dev client (Mac + Xcode, device trusted)

```bash
npx expo run:ios --device
```

## Type-check

```bash
npx tsc --noEmit      # clean
npx expo-doctor
```

## Structure

```
Screvo-Mobile/
  app/                       expo-router routes
    _layout.tsx              providers (gesture-handler root, safe-area, Stack)
    (tabs)/                  Home · Projects · Create · Templates · Profile
    record.tsx               screen recording + touchpoint capture
    processing/[id].tsx      10-stage AI pipeline animation
    result/[id].tsx          generated 9:16 video
    editor/[id].tsx          the editor
    export/[id].tsx          export / render / share
  src/
    store/useStore.ts        full domain model + every edit op (AsyncStorage persist)
    lib/opus.ts              Claude Opus reasoning layer (deterministic stand-in)
    lib/{types,format}.ts
    data/{frames,demoProjects,templates,assets}.ts
    components/
      ui/                    Screen, Sheet, Button, Controls, Misc, Motion
      editor/                VideoStage, PlaybackControls, Timeline,
                             EditingToolbar, AskScrevo, PanelHost
      editor/panels/all.tsx  the 17 tool panels
```

## What works

Bottom-nav (Create emphasised), recording with per-touch ripples + timestamps,
the AI pipeline, a portrait 9:16 `VideoStage` that composits zoom / tint /
touchpoint FX / subtitles / text / CTA / transitions off store state, a
pinch-zoom multi-track timeline with a **scissor split** (flash confirm), quick
zoom presets (In · Out · In-&-Out) and subtitle background presets (Plain · Dark
· Light · Dark smoky · Light smoky), all 20 toolbar tools opening
real bottom-sheet panels, **Ask Screvo** voice/text NL commands → edit ops →
Undo / Keep, and the export flow. The flagship demo project
**"How to Create a Customer Workspace"** is seeded on first launch.

## Beta sign-up page

`/beta` on the Vercel deployment serves [public/beta.html](public/beta.html), which
posts to the serverless function [api/beta-signup.ts](api/beta-signup.ts). Sign-ups
land in the Postgres table `beta_signups` (created on first submit; one row per
email, a repeat sign-up updates the row).

Setup: in the Vercel project, add a Neon Postgres database from **Storage** (or set
`DATABASE_URL` to any Postgres connection string), then redeploy. Read sign-ups with:

```sql
SELECT name, email, designation, company, phone, created_at
FROM beta_signups ORDER BY created_at DESC;
```

### AI clips

[api/clips.ts](api/clips.ts) makes the app's generated intros, outros and scenes on
Screvo's MuAPI account. Set `MUAPI_KEY` in Vercel and redeploy to switch it on. It
only serves emails in `beta_signups`, and has two limits you can change there:

- `CLIP_LIMIT`: clips per beta user (default 3; failed clips don't count)
- `CLIP_BUDGET_USD`: most to spend per calendar month (default 20)

### Admin page

`/beta/admin` ([public/beta-admin.html](public/beta-admin.html)) lists sign-ups with
search, sorting and CSV export. It reads from [api/beta-admin.ts](api/beta-admin.ts),
which requires a password: set `BETA_ADMIN_TOKEN` (12+ characters, e.g.
`openssl rand -hex 24`) in the Vercel project's environment variables and redeploy.
