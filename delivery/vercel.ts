import { headerRules, pagePolicy } from './headers.ts';

/**
 * vercel.json, for a self-hosted build on Vercel. It is generated, because Vercel reads it before
 * building and ignores dist/_headers. The self-hosted policy has no hashes, so it does not change
 * from build to build. The CDN build is not for Vercel: its policy does change, and its release
 * must have been published first.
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
  redirects: [
    // Anything that does not look like a file goes to the desktop. This is not a rewrite, because
    // the page finds its files relative to its own address, and its worker only answers for "/".
    // Paths with a dot, or under assets/, are files: if they are missing, they are a real 404.
    { source: '/:path((?!assets/|_vercel/)[^.]+)', destination: '/', permanent: false },
  ],
  headers: headerRules(null, pagePolicy(null)).map(({ path, headers }) => ({
    source: path.replace('*', '(.*)'),
    headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
  })),
});
