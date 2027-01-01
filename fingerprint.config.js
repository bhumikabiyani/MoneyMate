/**
 * What counts as a native change (the runtime version: see docs/BUILD_AND_RELEASE.md §5).
 *
 * An update only reaches builds with the same fingerprint. By default the npm
 * scripts and .gitignore are part of it, so adding a test file to `npm test` would
 * cut every installed app off from updates. Neither changes the native app.
 *
 * Changing this file changes the fingerprint too: the next update then needs a new build.
 */
module.exports = {
  sourceSkips: ['PackageJsonAndroidAndIosScriptsIfNotContainRun', 'PackageJsonScriptsAll', 'GitIgnore'],
};
