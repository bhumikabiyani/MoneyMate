/**
 * Dynamic layer over app.json (which stays the source of truth).
 *
 * GOOGLE_SERVICES_JSON: on EAS, set it as a "file" environment variable so the
 * Firebase config never has to be committed (google-services.json is gitignored).
 * Locally the file in the project root is used.
 *
 * EXPO_PUBLIC_INVITE_LINK_HOST (#44): the host invitations are shared on, e.g.
 * invite.example.com. When set, Android opens https://<host>/invite/<token> (and
 * the earlier https://<host>/invite#<token>) in MoneyMate through a verified App
 * Link. The host must serve /.well-known/assetlinks.json: see docs/INVITE_LINKS.md.
 * Unset, invitations keep the moneymateapp:// link.
 */

// Same rule as normalizeInviteHost in src/navigation/inviteLinks.ts (a test keeps them equal).
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

function inviteHost() {
  const raw = process.env.EXPO_PUBLIC_INVITE_LINK_HOST;
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  if (!HOST_RE.test(value)) {
    throw new Error(`EXPO_PUBLIC_INVITE_LINK_HOST must be a hostname such as invite.example.com, not "${raw}".`);
  }
  return value;
}

module.exports = ({ config }) => {
  const host = inviteHost();
  const intentFilters = [
    ...(config.android?.intentFilters ?? []),
    ...(host ? [{
      action: 'VIEW',
      autoVerify: true,
      data: [{ scheme: 'https', host, path: '/invite' }, { scheme: 'https', host, pathPrefix: '/invite/' }],
      category: ['BROWSABLE', 'DEFAULT'],
    }] : []),
  ];
  return {
    ...config,
    android: {
      ...config.android,
      googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? config.android?.googleServicesFile,
      ...(intentFilters.length ? { intentFilters } : {}),
    },
  };
};
