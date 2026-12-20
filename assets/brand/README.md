# MoneyMate brand assets

Mark: concept 12 "Hand in Hand", an M drawn as two people holding hands, with
heads above the peaks and a gold coin where the hands meet.

| Colour | Hex |
|---|---|
| Deep teal (background) | `#0B2B33` |
| Ivory | `#F4F1E8` |
| Aqua | `#6FE0D2` |
| Gold | `#F2C14E` |

The SVGs here are the sources; the PNGs are rendered from them at exact size
(headless Chrome, `--window-size=<n>,<n> --screenshot`).

| Source | Rendered to | Used by |
|---|---|---|
| `icon.svg` | `assets/icon.png` (1024, opaque) | app icon, iOS |
| `android-icon-foreground.svg` | `assets/android-icon-foreground.png` (1024) | Android adaptive icon; content inside the 66 dp safe circle, background colour `#0B2B33` in `app.json` |
| `android-icon-monochrome.svg` | `assets/android-icon-monochrome.png` (1024) | Android themed icon |
| `notification-icon.svg` | `assets/notification-icon.png` (96, white on transparent) | Android status bar and notifications, tinted `#0E5E63` in `app.json` |
| `splash-icon.svg` | `assets/splash-icon.png` (1024) | splash screen on `#0B2B33` |
| `favicon.svg` | `assets/favicon.png` (48) | web |
| `play-icon-512.svg` | `assets/store/play-icon-512.png` | Google Play listing icon (upload) |
| `google-consent-logo-120.svg` | `assets/store/google-consent-logo-120.png` | Google sign-in consent screen logo (upload) |

## Logo variants (`logo/`)

Each comes as an SVG source and a PNG render. Transparent unless the name says
otherwise.

| File | Use on |
|---|---|
| `mark-color` | dark backgrounds: the full-colour mark |
| `mark-color-on-teal` | anywhere: full-colour mark on a teal square |
| `mark-mono-white` | dark or photo backgrounds, single colour |
| `mark-mono-teal` | light backgrounds, single colour |
| `tile-teal` | app-tile look (rounded teal square), e.g. websites, slides |
| `lockup-color` | dark backgrounds: mark + "moneymate" wordmark |
| `lockup-color-on-teal` | anywhere: lockup on a teal band |
| `lockup-mono-white` | dark backgrounds, single colour |
| `lockup-mono-teal` | light backgrounds, single colour |

The full-colour mark uses ivory, so it needs a dark background; on light ones use
the teal single-colour version. The wordmark is Plus Jakarta Sans ExtraBold (800,
letter-spacing -0.03em; Google Fonts, OFL). The lockup SVGs use it as live text,
so they need the font installed; use the PNGs where it isn't.
