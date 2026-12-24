# Staging on Vercel

How to put a private test copy of NexoOS on Vercel, and how to check it. Nothing here publishes a release or
uses the CDN: staging is the self-hosted build, with no functions, secrets, analytics or environment variables.

`vercel.json` sets the build, the headers and the fallback. It is generated from `delivery/vercel.ts`, which
takes the headers from `delivery/headers.ts`, the same source every other host uses. After changing either, run
`npm run headers:vercel`. `npm run check` fails if it is out of date.

## Keep it separate

- **Use a new Vercel project** that holds nothing else, and add no domain that anything else uses.
- **Do not connect it to Git.** Say no if the command line offers to. As a second safeguard, `vercel.json` turns
  off deployments on push, so only a person can deploy.
- **The first deployment of any new project is a production deployment**, even with `--target=preview`. That is
  Vercel's rule. Here it only means the staging project's own address, but by default that address is public. So
  protect the project before deploying, as below.

## Deploy

Deploy from a fresh clone of the commit you want to test. Vercel uploads the folder as it is, including changes
you have not committed.

1. Sign in and create the project:

   ```
   npx vercel@69.10.0 login
   npx vercel@69.10.0 project create nexo-os-staging
   npx vercel@69.10.0 link --project nexo-os-staging
   ```

2. In the project's settings on vercel.com:
   - **Deployment Protection**: Vercel Authentication, for **All Deployments**.
   - **Vercel Toolbar**: off for Preview and Production. It adds a script from `vercel.live` to the page, which
     the Content-Security-Policy blocks. Turn it off; do not loosen the policy.

3. Deploy twice. The first becomes the project's production deployment. The second, and every later one, is a
   Preview:

   ```
   npx vercel@69.10.0 deploy
   npx vercel@69.10.0 deploy --target=preview
   ```

Each prints its own address. Never add `--prod`, and never use `--temporary`, which makes a public copy.

## Check the headers

```
npm run verify:staging -- https://<deployment>.vercel.app
```

It downloads every file and checks its content, type, security headers and caching. It also checks that missing
files are a 404, that other addresses lead to the desktop, and that Vercel added nothing to the page.

A protected deployment needs a bypass secret: create one under Deployment Protection > Protection Bypass for
Automation, and set it as `VERCEL_AUTOMATION_BYPASS_SECRET` in that terminal only. Never commit it, and never put
it in an address.

What to expect:

| Address | Answer | `Cache-Control` |
| --- | --- | --- |
| `/`, `/index.html`, `/sw.js`, `/release.json` | 200 | `no-cache` |
| `/assets/<name>-<hash>.*` | 200 | `public, max-age=31536000, immutable` |
| Other files, such as `/favicon.svg` | 200 | Vercel's default, `public, max-age=0, must-revalidate` |
| A missing file: anything with a dot, or under `/assets/` | 404 | |
| Anything else, such as `/files` | 307 to `/` | |

The fallback is a redirect, not a rewrite. NexoOS has no addresses of its own below `/`. Its files are found
relative to the page, and its service worker answers only for `/`, so showing the page at `/files/notes` would
break both.

## Check the service worker

Use a normal window, signed in to Vercel. Private windows may limit storage. In Chrome's developer tools, open
Application.

1. **Install.** Open the address and wait a few seconds. Under Service workers there is one, activated, with the
   source `sw.js`. Its scope in `chrome://serviceworker-internals` is the root of the address. Settings > About in
   NexoOS shows "Works offline: Yes".
2. **Offline.** Create a note, tick Offline and reload. The desktop starts, every app opens, and the note is there.
3. **Policy.** The console shows no Content-Security-Policy errors.
4. **Update.** Every deployment has its own address, so it has its own worker and files, and a new one never
   updates an old one. Give one fixed name to a deployment, open it, then move the name to a later deployment that
   contains a change:

   ```
   npx vercel@69.10.0 alias set <first deployment> <name>.vercel.app
   npx vercel@69.10.0 alias set <second deployment> <name>.vercel.app
   ```

   Reload once. NexoOS keeps running the old release and says a new version is ready. "Restart now" switches,
   and the note is still there.

## What only a live deployment can show

`vercel.json` was compiled with Vercel's own tool, and NexoOS was tested through a local server that follows the
compiled rules. These depend on Vercel's servers:

- **HSTS.** Vercel sends its own header, and documents that a project can replace it. If it does not, the check
  prints a note. All of `vercel.app` is already on the browsers' preload list, so on such an address NexoOS's header
  changes little. It never includes `includeSubDomains` or `preload`, which matters on a domain of your own.
- **Missing files under `/assets/`.** Vercel applies header rules before it looks for the file, so the 404 may carry
  the one-year caching too. The check prints a note if so. See below.
- **An expired sign-in.** An installed NexoOS still starts, because it starts from the device. Updates fail, and are
  tried again on a later visit once you have signed in.
- **Node.js.** Vercel picks the newest version that `package.json` allows. Its build log shows which.

### Rolling back

If a browser asked for a file while it was missing, and remembered that, it can go on failing after you return to
the deployment that has the file. This needs a page that was open, but not yet saved for offline use, while
the name moved. Clearing the site's data in that browser fixes it, and also deletes the NexoOS files kept there.
Deploying the older code again does not help, because unchanged files keep their names.

## Remove it

`npx vercel@69.10.0 project delete nexo-os-staging` deletes the project and all its deployments. Browsers that opened it
keep their offline copy until its site data is cleared.
