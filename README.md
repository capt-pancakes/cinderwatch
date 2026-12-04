# Cinderwatch

A single-player MOBA, in progress, built on the renderer, models and sound of the Cinderwatch tower defense.

The plan, milestones and architecture are in [docs/PLAN.md](docs/PLAN.md). The original tower defense is kept, still playable, in [`legacy/`](legacy/README.md).

**Status: milestone M0 (tooling).** The page shows a placeholder scene while the backend ticks underneath.

## Layout

| Path | Contents |
| --- | --- |
| `shared/` | Code both sides use: math, seeded random numbers, noise, and `protocol.ts`, the commands, events and snapshots that pass between them |
| `sim/` | The backend: all game logic, as a fixed 30 Hz simulation |
| `client/` | The frontend: rendering, input, sound and UI |
| `tools/` | Development scripts |
| `legacy/` | The original game and its build and recording tools |
| `docs/` | The plan |

## The one rule

`sim/` and `shared/` must run with no browser: no three.js, no DOM, no `performance` or `requestAnimationFrame`, and no `Math.random` (use `shared/rng.ts`). The frontend never changes backend state; it sends commands. This is what will let the backend move onto a server for multiplayer.

The rule is enforced twice. `sim/` and `shared/` are type-checked without DOM types, so browser globals don't compile there, and ESLint rejects three.js imports, `Math.random` and `Date.now`.

## Develop

Needs Node 22 or newer.

```bash
npm install
npm run dev        # dev server with hot reload
npm run check      # type-check, lint, unit tests and build: what CI runs
npm run build      # dist/index.html, one self-contained file that works from file://
npm test           # unit tests only
npm run smoke      # load dist/index.html in headless Chromium and fail on errors (needs playwright)
```

URL flags: `#seed=N` fixes the match seed.

## License

[MIT](LICENSE). Uses [three.js](https://threejs.org), also MIT.
