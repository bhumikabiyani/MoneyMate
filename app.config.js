/**
 * Dynamic layer over app.json (which stays the source of truth).
 *
 * GOOGLE_SERVICES_JSON: on EAS, set it as a "file" environment variable so the
 * Firebase config never has to be committed (google-services.json is gitignored).
 * Locally the file in the project root is used.
 */
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? config.android?.googleServicesFile,
  },
});
