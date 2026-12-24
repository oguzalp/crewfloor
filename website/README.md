# Crewfloor website

The public site: a landing page and the plain-language help, built with [Astro Starlight](https://starlight.astro.build/) and published on GitHub Pages at <https://oguzalp.github.io/crewfloor/>.

It is a separate pnpm project with its own lockfile, so installing Crewfloor never downloads the site's packages.

```sh
cd website
pnpm install
pnpm dev      # http://localhost:4321/crewfloor/
pnpm build    # builds dist/ and checks every internal link
```

| Path                     | What it is                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `src/pages/index.astro`  | Landing page                                                                        |
| `src/components/`        | The office drawing in the hero (an SVG made at build time) and the copyable command |
| `src/images/`            | Dark screenshots for the landing page, taken from the live demo                     |
| `src/content/docs/docs/` | Help pages. A new page also needs a line in the sidebar in `astro.config.mjs`       |
| `site.mjs`               | The site, repository and demo addresses. A custom domain means changing `site` here |
| `../docs/images/`        | Screenshots, shared with the main README. They show the public demo's made-up team  |

`scripts/install.sh` in the main repository is copied into the build and served as `/install.sh`. Without that file a local build only skips the copy, but a build in CI fails.

## Writing help pages

- Write for someone who has never used an AI agent. Explain a term the first time, or link to **Words you will see**.
- Say what to select, with the exact words on the screen in bold.
- Link between pages with relative paths (`../agents/`), so the site can move to another address.
- Leave out settings most people never touch, and link to [the user guide](../docs/USER_GUIDE.md), the full reference.

## Publishing

`.github/workflows/website.yml` builds and publishes on every push to `main` that touches the site. It skips itself while the repository is private. Once, in **Settings → Pages**, set **Source** to **GitHub Actions**.
