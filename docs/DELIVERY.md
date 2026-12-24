# Delivery

NexoOS is static files. Every URL is relative, so `dist/` works from any folder on any HTTPS host.

## Two builds

**Self-hosted** (`npm run build`). Everything comes from your server. This is the simplest choice.

**CDN** (`npm run build:cdn`). Your server provides the page, and code, styles and fonts come from a CDN.
The base is `nexo.cdnBase` in `package.json`, or the `NEXO_CDN_BASE` environment variable:

```
https://cdn.jsdelivr.net/gh/fartingmaster9999/nexo-os@v{version}/dist/
```

The build refuses a base that is not HTTPS or not pinned to an exact version or full commit. `@main` and
`@latest` fail.

Development never uses the CDN.

## What happens at startup

1. `index.html` loads from your server, with the hash of every script in an import map.
2. `cdn-loader` fetches the stylesheet and entry script from the CDN. The browser checks each against its hash.
3. If the CDN is down, blocked, altered, or silent for 8 seconds, the same files load from your server.
4. A service worker then stores every file on the device, again checking hashes.

After step 4 NexoOS needs neither the CDN nor a network, and opening an app does not wait for either.
That is why the host must have the whole `dist/` folder, not only the page.

## Why the page is not on jsDelivr

jsDelivr serves HTML as plain text by design, so it cannot host the page itself. Points checked when this
was written, in December 2026:

- A URL with an exact version is cached for a year as immutable. A branch URL can be stale for hours.
- Files allow cross-origin use, which modules and integrity checks need.
- There are limits on file and package size. NexoOS is under 2 MB. See the
  [jsDelivr documentation](https://github.com/jsdelivr/jsdelivr) for current figures.
- Its [terms](https://jsdelivr.com/terms/terms-of-use) forbid using it as general file hosting. It serves
  open-source projects, so **choose a license before relying on it**.
- **Published versions are permanent.** Deleting a tag does not remove its files from the CDN.

## Releasing

1. Raise `version` in `package.json` and commit.
2. Run `npm run release`. It builds for the CDN and tags a commit beside `main` that contains `dist/`.
   Nothing is pushed.
3. Inspect it, then push the tag with the command it prints. This publishes and cannot be undone.
4. Put the same `dist/` on your host.

Never move a tag. Hashes in deployed pages would stop matching, and those pages would fall back to your
server.

## Hosting

- Serve over HTTPS, from an origin used for nothing else.
- Cache `assets/` for a year as immutable. Send `index.html`, `sw.js` and `release.json` with `no-cache`.
- Send `Content-Security-Policy: frame-ancestors 'none'` as a header, because a page cannot set that itself.

Only public code is ever placed on a CDN. User files stay in the browser.
