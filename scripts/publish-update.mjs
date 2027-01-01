#!/usr/bin/env node
// Publishes an over-the-air update, after checking that it can reach someone.
//
//   npm run update:preview -- --check                      every check, publishes nothing
//   npm run update:preview -- -m "Fix the settle up total"
//   npm run update:production -- -m "..." --rollout 10     10% of users first
//
// `eas update` succeeds even when no build can receive the update (different native
// fingerprint), and bundles whatever is in the working tree. This refuses both.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const CHANNELS = ['preview', 'production'];
/** Production updates must already be merged into this branch. */
export const RELEASE_BRANCH = 'origin/main';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseOptions(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { message: { type: 'string', short: 'm' }, rollout: { type: 'string' }, check: { type: 'boolean', default: false } },
  });
  const [channel, ...extra] = positionals;
  if (!CHANNELS.includes(channel) || extra.length) throw new Error(`Name one channel: ${CHANNELS.join(' or ')}. Put the message in quotes after -m.`);
  const message = values.message?.trim();
  if (!values.check && !message) throw new Error('Say what changed: -m "Fix the settle up total"');
  if (values.rollout !== undefined && !(/^\d{1,3}$/.test(values.rollout) && +values.rollout >= 1 && +values.rollout <= 100)) {
    throw new Error('--rollout is a percentage from 1 to 100.');
  }
  return { channel, message, rollout: values.rollout, check: values.check };
}

/** Why this checkout can't be published, or null. */
export function checkoutProblem({ channel, dirty, merged, hasGoogleServices, dependenciesMatch }) {
  if (dirty) return 'There are uncommitted changes. Commit them first, so the update matches a commit.';
  if (channel === 'production' && !merged) return `This commit isn't on ${RELEASE_BRANCH}. Merge it before sending it to production.`;
  if (!hasGoogleServices) return 'google-services.json is missing. Without it the fingerprint is wrong and the update reaches nobody.';
  if (!dependenciesMatch) return 'node_modules does not match package-lock.json. Run: npm ci';
  return null;
}

/** The fingerprint from `eas fingerprint:generate --json`, which prints a notice before its JSON. */
export function readFingerprint(output) {
  const start = output.search(/^\{/m);
  const hash = start < 0 ? null : JSON.parse(output.slice(start)).hash;
  if (!/^[0-9a-f]{40}$/.test(hash ?? '')) throw new Error('EAS did not return a fingerprint.');
  return hash;
}

/**
 * The next update's version: the app version and a running number, e.g. 1.0.0.2. It is
 * kept at the start of each update's message, so EAS shows which one a phone reports.
 * Both channels share the numbers, so one number is never two different updates. They
 * start again at 1 for a new app version. Updates from before the numbering count as one each
 * until the first numbered one.
 */
export function nextVersion(version, messages) {
  const numbered = new RegExp(`(?<![\\d.])${version.replaceAll('.', '\\.')}\\.(\\d+)(?![\\d.])`);
  const numbers = messages.map((message) => Number(numbered.exec(message)?.[1] ?? 0));
  const anyNumbered = messages.some((message) => /(?<![\d.])\d+\.\d+\.\d+\.\d+(?![\d.])/.test(message));
  return `${version}.${Math.max(0, anyNumbered ? 0 : messages.length, ...numbers) + 1}`;
}

export function updateArgs({ channel, message, rollout }) {
  return ['update', '--channel', channel, '--environment', channel, '--platform', 'android', '--message', message,
    '--clear-cache', '--non-interactive', ...(rollout ? ['--rollout-percentage', rollout] : [])];
}

// A developer's .env must not fill in a value the EAS environment leaves out.
const env = { ...process.env, EXPO_NO_DOTENV: '1' };
const run = (command, args, stdio = 'pipe', extra = {}) => spawnSync(command, args, { cwd: ROOT, env: { ...env, ...extra }, stdio, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
function output(command, args) {
  const result = run(command, args);
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed:\n${(result.stderr || result.stdout || String(result.error)).trim()}`);
  return result.stdout;
}
const eas = (args) => ['--yes', 'eas-cli@28', ...args];

function main() {
  const options = parseOptions(process.argv.slice(2));
  output('git', ['fetch', '--quiet', 'origin']);
  const problem = checkoutProblem({
    channel: options.channel,
    dirty: output('git', ['status', '--porcelain']).trim() !== '',
    merged: run('git', ['merge-base', '--is-ancestor', 'HEAD', RELEASE_BRANCH]).status === 0,
    hasGoogleServices: Boolean(process.env.GOOGLE_SERVICES_JSON) || existsSync(path.join(ROOT, 'google-services.json')),
    dependenciesMatch: run('npm', ['ls', '--depth=0']).status === 0,
  });
  if (problem) throw new Error(problem);

  const commit = output('git', ['rev-parse', '--short', 'HEAD']).trim();
  const fingerprint = readFingerprint(output('npx', eas(['fingerprint:generate', '--platform', 'android', '--environment', options.channel, '--json', '--non-interactive'])));
  const builds = JSON.parse(output('npx', eas(['build:list', '--platform', 'android', '--status', 'finished', '--channel', options.channel,
    '--fingerprint-hash', fingerprint, '--limit', '10', '--json', '--non-interactive'])));
  console.log(`Commit ${commit}, ${options.channel}, fingerprint ${fingerprint.slice(0, 12)}`);
  if (!builds.length) {
    throw new Error(`No ${options.channel} build can receive this: something native changed since the last one.\nMake a new build first: npx eas-cli build --platform android --profile ${options.channel}`);
  }
  for (const build of builds) console.log(`  reaches build ${build.id.slice(0, 8)} (${build.gitCommitHash?.slice(0, 7) ?? 'unknown commit'}, ${build.createdAt?.slice(0, 10)})`);
  const updates = JSON.parse(output('npx', eas(['update:list', '--all', '--limit', '50', '--json', '--non-interactive']))).currentPage ?? [];
  const version = nextVersion(JSON.parse(readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo.version, updates.map((update) => update.message ?? ''));
  console.log(`  shows as Version ${version} in Account`);
  if (options.check) return console.log('Ready to publish. Nothing was published.');
  const result = run('npx', eas(updateArgs({ ...options, message: `${version}: ${options.message}` })), 'inherit',
    { EXPO_PUBLIC_UPDATE_VERSION: version });
  if (result.status !== 0) throw new Error('eas update failed: see above.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
}
