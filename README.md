# Slow March

A daily strategy game: friends share one battlefield, everyone gives their units orders, and the
whole day resolves at once. Plain HTML and JavaScript, no build step.

**Status:** early testbed. One team, one browser, no combat yet.

## Running locally

```
python -m http.server 8000   # http://localhost:8000
```

It needs a local server: the map list doesn't load when the page is opened straight from disk.

## Files

| Path | What it is |
|---|---|
| `index.html` | Everything around the game: sign-in, then the main menu and its pages |
| `site/` | Sign-in, menu, account and donation page. Accounts are a username plus passkey, no email, on Supabase. Theme colors are at the top of `site.css` |
| `supabase/sm_schema.sql` | Database setup for accounts, run by hand in the SQL editor of the shared slotsdle Supabase project |
| `testbed/index.html`, `app.js` | Map editor: turn an image into a land/water grid, paint it, set unit scale, save |
| `testbed/play.html`, `game.js` | The game: units, buildings, orders, turn resolution |
| `testbed/mapio.js` | Shared by both: `.slowmarch` save format, terrain and movement rules |
| `testbed/maps/` | Source images, listed in `manifest.json` |
| `testbed/saves/` | Example `.slowmarch` maps |

Maps saved under the old name (`.battdle`) still load.

## Not built yet

- Combat (units already have health, rank and range)
- More than one team
- Shared games: saved state, the daily turn

Links are relative, so the site works under `/SlowMarch/` on GitHub Pages.
