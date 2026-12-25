import { headerRules, pagePolicy, type HeaderRule } from './headers.ts';

/**
 * Anything that does not look like a file goes to the desktop. This is not a rewrite, because the
 * page finds its files relative to its own address, and its worker only answers for "/". Paths with
 * a dot, or under assets/, are files: if they are missing, they are a real 404.
 */
const NOT_A_FILE = '(?!assets/|_vercel/)[^.]+';

/**
 * vercel.json, with which Vercel builds the self-hosted version. It is generated, because Vercel
 * reads it before building and ignores dist/_headers. The self-hosted policy has no hashes, so it
 * does not change from build to build. The CDN build's does: see vercelOutput.
 */
export const vercelConfig = () => ({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  // Only a person deploys. Connecting the repository, or pushing to it, does nothing.
  git: { deploymentEnabled: false },
  // Set here so that dashboard settings and framework detection cannot change what is built.
  framework: null,
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  redirects: [{ source: `/:path(${NOT_A_FILE})`, destination: '/', permanent: false }],
  headers: headerRules(null, pagePolicy(null)).map(({ path, headers }) => ({
    source: path.replace('*', '(.*)'),
    headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
  })),
});

/**
 * The same behaviour for a release that is already built, in Vercel's Build Output format. Vercel
 * then serves those exact files and builds nothing, so they always match the copy on the CDN.
 * `rules` are the ones in that build's release.json.
 */
export function vercelOutput(rules: HeaderRule[]) {
  const route = ({ path, headers }: HeaderRule) => ({ src: `^${path.replaceAll('.', '\\.').replace('*', '.*')}$`, headers, continue: true });
  const assets = (rule: HeaderRule) => rule.path === '/assets/*';
  return {
    version: 3,
    routes: [
      { src: `^/${NOT_A_FILE}$`, status: 307, headers: { Location: '/' } },
      ...rules.filter((rule) => !assets(rule)).map(route),
      // Only for files that exist, so that no browser remembers a missing one for a year.
      { handle: 'hit' },
      ...rules.filter(assets).map(route),
    ],
  };
}
