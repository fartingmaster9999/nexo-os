# Delivery

NexoOS is static files. Every URL is relative, so `dist/` works from any folder on any HTTPS host.

## Two builds

**Self-hosted** (`npm run build`). Everything comes from your server. This is the simplest choice.

**CDN** (`npm run build:cdn`). Your server provides the page and the fonts. Code and styles come from a CDN,
and your server is the fallback. The base is `nexo.cdnBase` in the committed `package.json`:

```
https://cdn.jsdelivr.net/gh/fartingmaster9999/nexo-os@v{version}/dist/
```

Nothing else can set it: environment variables are ignored and removed before building. The base must be a
public HTTPS host with no port, pinned to exactly the version in `package.json`, and end in `/dist/`.

Development never uses the CDN. Neither build reads `.env` files.

Always host a build you have just made. `npm run verify:builds` makes both, twice each, and checks that every
file is expected, unchanged and identical between runs.

## Starting from the CDN

1. `index.html` loads from your server, with the hash of every script in an import map.
2. `cdn-loader` downloads the stylesheet and the three core scripts. The browser checks each hash. Nothing
   runs yet.
3. When all of them have arrived, they run in one step. If one is missing, altered, or later than 8 seconds,
   the CDN is dropped and the same files load from your server.

The CDN is therefore never half used. A reply that arrives after step 3 is ignored, not run. If the CDN copy
did begin to run and then failed, no second copy is started and the page reports the error.

Opening an app works the same way. If the CDN has failed since startup, the app comes from your server and
connects to the core that is already running. After one failure the CDN is not asked again on that visit.

## What the hashes cover

| | Self-hosted build | CDN build |
| --- | --- | --- |
| Page, loader, service worker | Trusted: your server | Trusted: your server |
| Core scripts and stylesheet | Trusted: your server | Hash on each download |
| App scripts | Trusted: your server | Hash on each download |
| Fonts | Trusted: your server | Trusted: your server |
| Files saved for offline use | Hash | Hash |

- **The page is the root of trust.** It holds the hashes, so whoever can change `index.html` can change
  everything. Hashes protect against the CDN, not against your own server.
- The self-hosted build has no hashes in the page. They would come from the same server as the files.
- CSS cannot carry a hash for a font, so fonts always come from your server.
- Import maps with hashes are recent. The loader tests for them: it imports a small local file that is listed
  with a wrong hash. A browser that runs it does not check, so it gets everything from your server instead.
  Otherwise the browser logs that one refusal, on the first visit only.
- Every `modulepreload` link carries its own hash. WebKit does not take it from the import map.

## Offline use and updates

A service worker keeps one complete release on the device.

- **Installing** downloads every file and checks its hash. If one fails, the install fails, the release in use
  stays as it was, and the browser tries again on a later visit. Files that did not change are copied from the
  previous release.
- **The page belongs to the worker.** It is saved only if it names the same release as the worker, and `/` and
  `/index.html` are both answered from that copy. A page, worker and scripts from different releases cannot mix.
- **Starting never waits for the network** once installed, so an outage, an error page or a stalled server has
  no effect.
- **An update waits** until every NexoOS tab is closed. Only then is the old release removed. "Restart now"
  switches sooner, but refuses while another tab is open.
- With **Data Saver** on, NexoOS does not install itself. Settings > About says so.

The host must have the whole `dist/` folder, including for the CDN build.

## Hosting

Serve over HTTPS, from an origin used for nothing else.

The page contains its own Content-Security-Policy, but some protections only work as HTTP headers. In
particular, nothing in a page can stop other sites from framing it. Every build writes the headers it needs:

| Host | What to do |
| --- | --- |
| Cloudflare Pages, Netlify | Nothing. They read `dist/_headers` |
| Vercel | Nothing. It reads the committed `vercel.json`, which is for the self-hosted build. For the CDN build, use `npm run vercel:output`. See [Staging](STAGING.md) |
| nginx | `npm run -s headers:nginx > nexo-headers.conf`, and `include` it in the `server` block |
| Anything else | Copy the rules from `headers` in `dist/release.json` |

Do this again for every build, because the policy contains hashes and the CDN version. The rules assume NexoOS
is at the root of its origin. In a folder, put the folder in front of each path.

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | The page's policy plus `frame-ancestors 'none'` | Everything is denied unless listed. The CDN is allowed only for scripts and styles, and only from its pinned folder |
| `Strict-Transport-Security` | `max-age=31536000` | See below |
| `X-Content-Type-Options` | `nosniff` | |
| `Referrer-Policy` | `no-referrer` | Sites in the Browser app do not learn where they are shown |
| `Permissions-Policy` | Only full screen and clipboard, for NexoOS itself | Embedded sites get nothing |
| `Cross-Origin-Opener-Policy` | `same-origin` | |
| `Origin-Agent-Cluster` | `?1` | |

- **HSTS** makes browsers insist on HTTPS for this host for a year, and that cannot be taken back sooner. The
  rule leaves out `includeSubDomains` and `preload`, because they affect every other service on the domain.
  Add them only if all of those are on HTTPS for good.
- **`Cross-Origin-Embedder-Policy` is left out on purpose.** `require-corp` would block nearly every site in
  the Browser app, and NexoOS uses nothing that needs it.
- `style-src` allows inline styles, which window positions and the terminal depend on. Inline scripts and
  `eval` are not allowed.
- `frame-src https:` lets the Browser app open any HTTPS site, in a sandbox.

## Why the page is not on jsDelivr

jsDelivr serves HTML as plain text by design, so it cannot host the page itself. Points checked when this
was written, in December 2026:

- A URL with an exact version is cached for a year as immutable. A branch URL can be stale for hours.
- Files allow cross-origin use, which modules and integrity checks need.
- There are limits on file and package size. NexoOS is under 2 MB. See the
  [jsDelivr documentation](https://github.com/jsdelivr/jsdelivr) for current figures.
- Its [terms](https://jsdelivr.com/terms/terms-of-use) forbid using it as general file hosting. It serves
  open-source projects, which NexoOS is under the MIT license.
- **Published versions are permanent.** Deleting a tag does not remove its files from the CDN.

## Where releases are published

Built files are not in the source, so jsDelivr cannot serve `main` or an ordinary commit. A release tag points at a
commit that adds them. The alternatives were considered, and this is why it stays that way:

| | Protection against a changed release | What it adds |
| --- | --- | --- |
| **A tag in this repository** (used) | Hashes in the page. jsDelivr also keeps the first copy it fetched | Nothing. The files sit beside the source they were built from |
| A separate repository for built files | The same | A second place to secure, and no link between a build and its source |
| An npm package | The same, and npm refuses to replace a version | An npm account and publishing token, which become a way to attack every user |

A commit hash in the address, in place of a version, would add little: the page already refuses any file that is not
the one it was built with. If a tag were moved, NexoOS would load from your server instead.

jsDelivr recommends npm for packages that people install, which NexoOS is not. To protect the tags, add a GitHub rule
for `v*` that forbids updating and deleting them.

The CDN learns each visitor's IP address and the address of your site, which browsers send along so that hashes can be
checked. It never receives files, settings or anything else a person does in NexoOS. Use the self-hosted build if
even that is too much.

## Releasing

1. Raise `version` in `package.json` and commit to `main`.
2. Run `npm run release`. Nothing is pushed.
3. Inspect the tag, including the name and email address it carries, then push it with the command the script
   prints. This publishes and cannot be undone.
4. Run `npm run verify:cdn -- v<version>`, which checks every file on the CDN against the tag.
5. Put the files in that tag's `dist/` on your host, with the headers above. For Vercel, see [Staging](STAGING.md).

The release is made in a separate, clean checkout of the commit, so files that Git ignores cannot reach it. The
script stops if:

- the branch is not `main`, anything is uncommitted, or Git was told to overlook a change
- an ignored file sits in `public/`, `src/` or `delivery/`
- the tag exists here or on `origin`, or `origin` cannot be asked
- the checks, the browser tests or the build fail
- two builds differ, or `dist/` holds anything unexpected, or something that looks like a secret
- Git would store any built file differently from how it was built

The tag points at a commit beside `main` that adds only `dist/`, so built files stay out of the history.

Never move a tag. Hashes in deployed pages would stop matching, and those pages would fall back to your
server.

Only public code is ever placed on a CDN. User files stay in the browser.
