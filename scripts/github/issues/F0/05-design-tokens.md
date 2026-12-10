---
title: Design tokens and theme from the approved prototype
labels: type:feat,area:web
---

## Why

The approved prototype (https://claude.ai/artifact/97feAfriKHPEBPVT6VQBym) defines the look: graphite surfaces, a teal accent, semantic status colours, Geist and Geist Mono, dark and light themes. Every new screen should build on one set of tokens instead of one-off styles.

## Depends on

Rename agent-manager to Crewfloor

## Scope — in

- CSS custom properties for both themes: surfaces (`bg`, `bg2`, `panel`, `panel2`), lines, text levels, accent, status colours (working, tool, waiting, stopped, done, idle), department palette, radii, shadows, type scale.
- Tailwind theme mapped to the tokens; shadcn/Radix components re-themed (button, input, select, tabs, dialog, drawer, toast, tooltip, badge).
- Theme toggle that follows the system by default and remembers the choice.
- A `/design` page (dev only) showing every token and component in both themes.
- UI copy in English by default; strings kept in one place per screen to allow i18n later.

## Scope — out

- New layout (New app shell issue). The 3D office scene (F1).

## Technical shape

`apps/web/app/globals.css` tokens, `tailwind.config` extension, `components/ui/*` updates. Replaces the earlier "+3px everywhere" readability tweak with a proper type scale.

## Acceptance criteria

- [ ] Both themes match the prototype's palette and type on the `/design` page.
- [ ] No hard-coded hex colours in `apps/web` outside the token file.
- [ ] Text contrast meets WCAG AA (4.5:1 body, 3:1 large) in both themes.
- [ ] Existing screens still render and pass the browser tests.

## Tests

Existing Playwright suite; a screenshot test of `/design` in both themes.
