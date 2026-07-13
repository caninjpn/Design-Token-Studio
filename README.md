# Design Token Studio

A single-file, zero-dependency web tool for generating design systems with live preview.

## Features

- **Global tokens**: primary/success/warning/danger/text/border/background colors, font, and per-corner radius — separate Light and Dark mode sets.
- **Design System tab**: 29 component sections (typography, colors with 50–900 scales + hex/RGB copy, buttons, inputs, navbars, cards, and more), all live-updating.
- **Live Preview tab**: a sample marketing site rendered with the current tokens.
- **Design Tokens tab**: interactive primitive → semantic → component token flow diagram with drag-to-connect, click-to-filter, drag-to-reorder, preset-based primitive picker, and rename modal.
- **Export**: standalone HTML (with tabs, theme switcher, working color-copy and node filtering) or design tokens JSON.

## Usage

Open `designTokenStudio.html` in any modern browser. No build step, no dependencies (Google Fonts loaded async with graceful fallback).

## Analytics (optional)

The page includes a small tracking script that records button clicks and scroll
depth. It only sends data when served through the included backend — opening the
HTML file directly (`file://`) is a no-op.

A private dashboard at `/admin` shows daily/monthly/yearly visits with
period-over-period change, a scroll-depth funnel, tab engagement, top-clicked
elements, and a rule-based "intelligent report" that calls out where visitors
tend to drop off.

### Running the server

```sh
cd server
npm install
cp .env.example .env   # set ADMIN_PASSWORD and SESSION_SECRET
npm start
```

Then visit `http://localhost:3000/` for the tool itself and
`http://localhost:3000/admin` for the password-protected dashboard. Generate a
`SESSION_SECRET` with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Data is stored locally in `server/data/analytics.sqlite` (gitignored).

## License

MIT
