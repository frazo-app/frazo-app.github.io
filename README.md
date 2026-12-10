# frazo-app.github.io

Static site served by GitHub Pages at https://frazo-app.github.io.

- `.well-known/assetlinks.json`: lets Android verify the Frazo App Link, so a link to an Assignment opens the app.
  Add the Play app signing key fingerprint (Play Console > Setup > App integrity) for `com.tomsoftix.english` before
  the closed test.
- `index.html`: the home page for carers (first-upload 09). Every sentence has a source row in the main repo's
  `.scratch/closed-test/store/site.md`; `assets/` is built by `.scratch/closed-test/store/graphics/make_site_assets.py`
  (owl from the icon vectors, the app's fonts, store shots). No analytics, no cookies, no request to another host.
- `z/`: the page a phone without Frazo sees for an Assignment link; it points to Google Play.
- `.nojekyll`: without it Jekyll drops the `.well-known` folder.

Check on a phone: `adb shell pm get-app-links <package>` should say `verified` for `frazo-app.github.io`.

Domain: keep the site on `frazo-app.github.io` (founder, 2026-12-10). A custom domain set on THIS repo makes GitHub
redirect `frazo-app.github.io` to it, and Android does not accept a redirect when it verifies `assetlinks.json`, so
`/z` Assignment links would stop opening the app. A domain goes on a separate repo, or comes with an app update
that adds its host.
