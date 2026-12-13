# Web design system v0.5.0

Scope: external project home, OAuth consent, privacy, terms, revocation form/success and error pages. OpenAI's [UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines) are intended for optional in-chat UI; we adapt the visual/accessibility principles for standalone HTML, not the in-chat component library or branding. The project retains UNSIAO identity and clearly identifies itself as independent. No in-chat MCP Apps widget is added because no concrete workflow requires one in this release.

- Semantic CSS color tokens with system/light/dark modes; platform system font stack; consistent spacing, neutral surfaces, restrained monochrome primary actions.
- Chinese and English localization, browser-language default; explicit language/theme URL preferences retained in navigation and form results. Changing preferences reloads the page: choose before entering PAT or saving the recovery code.
- Native HTML labels, fieldsets, headings, landmarks, skip navigation, keyboard focus, no nested scroll panels, responsive text wrapping. WCAG AA design target; automated axe checks and browser reflow checks are not a complete manual accessibility audit.
- PAT uses a masked field, recovery code selectable, no client-side script, external font or analytics. Existing OAuth provider cookies, PKCE, Origin checks, callback CSP, no-store and strict-origin referrer policy preserved. No modification of grant scopes or MCP tool behavior.
- CI tests 7 page types across 2 languages, 2 themes and 2 viewport widths. Screenshots are CI artifacts; OAuth integration tests continue to exercise actual provider code with mocked upstreams.

Sources: [OpenAI UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines), [MCP UI documentation](https://developers.openai.com/plugins/build/chatgpt-ui), [WCAG 2.2](https://www.w3.org/TR/WCAG22/).
