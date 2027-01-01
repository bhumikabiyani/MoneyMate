/**
 * Local debug signing with MoneyMate's dedicated key (issue #8).
 *
 * Why: the app id `com.moneymate.app` is also used by another app on some of our
 * devices. React Native's template signs debug builds with a debug key shared by
 * every RN developer, so a local build could silently install over another app
 * with the same id and inherit its data. With a dedicated key, such an install is
 * refused by Android (signature mismatch) instead, and Google sign-in works
 * because this key's SHA-1 is registered for the app.
 *
 * The key and its password never enter the repository. They are read from Gradle
 * properties, normally in the developer's own ~/.gradle/gradle.properties:
 *   MONEYMATE_DEBUG_STORE_FILE, MONEYMATE_DEBUG_STORE_PASSWORD,
 *   MONEYMATE_DEBUG_KEY_ALIAS, MONEYMATE_DEBUG_KEY_PASSWORD
 *
 * - Local builds: debug (and local release) APKs are signed with that key. If it
 *   is not configured, packaging a locally signed APK fails with an explanation;
 *   there is no fallback to the shared debug key.
 * - EAS builds (EAS_BUILD=true): untouched; EAS injects its own signing.
 *
 * Applied on every `expo prebuild`, so it survives regenerating android/.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// MoneyMate debug signing (plugins/withMoneyMateDebugSigning.js)';

const STOCK_DEBUG_CONFIG = /        debug \{\n            storeFile file\('debug\.keystore'\)\n            storePassword 'android'\n            keyAlias 'androiddebugkey'\n            keyPassword 'android'\n        \}/;

const DEBUG_CONFIG = `        debug {
            ${MARKER}
            if (System.getenv('EAS_BUILD') != 'true' && findProperty('MONEYMATE_DEBUG_STORE_FILE')) {
                storeFile file(findProperty('MONEYMATE_DEBUG_STORE_FILE'))
                storePassword findProperty('MONEYMATE_DEBUG_STORE_PASSWORD')
                keyAlias findProperty('MONEYMATE_DEBUG_KEY_ALIAS')
                keyPassword findProperty('MONEYMATE_DEBUG_KEY_PASSWORD')
            } else {
                // Only reachable on EAS (its own signing replaces this) or when
                // misconfigured, in which case the guard below stops packaging.
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }`;

const GUARD = `
${MARKER}: never package a locally signed APK with the shared React Native debug key.
gradle.taskGraph.whenReady { graph ->
    if (System.getenv('EAS_BUILD') == 'true') return
    def packaging = graph.allTasks.any { t -> t.project == project && t.name.startsWith('package') }
    if (!packaging) return
    def storePath = findProperty('MONEYMATE_DEBUG_STORE_FILE')
    def missing = ['MONEYMATE_DEBUG_STORE_FILE', 'MONEYMATE_DEBUG_STORE_PASSWORD', 'MONEYMATE_DEBUG_KEY_ALIAS', 'MONEYMATE_DEBUG_KEY_PASSWORD'].findAll { !findProperty(it) }
    if (!missing.isEmpty() || !file(storePath).exists()) {
        throw new GradleException(
            "MoneyMate: the dedicated debug signing key is not configured (" + (missing ?: ['MONEYMATE_DEBUG_STORE_FILE (file not found)']).join(', ') + "). " +
            "Set the MONEYMATE_DEBUG_* properties in ~/.gradle/gradle.properties (see docs/AUTH_AND_ISOLATION.md). " +
            "Local builds are never signed with the shared React Native debug key.")
    }
}
`;

/** Pure transform of android/app/build.gradle (exported for tests). Idempotent. */
function applyDebugSigning(contents) {
  if (contents.includes(MARKER)) return contents;
  if (!STOCK_DEBUG_CONFIG.test(contents)) {
    throw new Error(
      'withMoneyMateDebugSigning: the debug signingConfig in android/app/build.gradle no longer matches the template; update the plugin.'
    );
  }
  return contents.replace(STOCK_DEBUG_CONFIG, DEBUG_CONFIG) + GUARD;
}

const withMoneyMateDebugSigning = (config) =>
  withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withMoneyMateDebugSigning: expected a Groovy app build.gradle');
    }
    cfg.modResults.contents = applyDebugSigning(cfg.modResults.contents);
    return cfg;
  });

module.exports = withMoneyMateDebugSigning;
module.exports.applyDebugSigning = applyDebugSigning;
module.exports.MARKER = MARKER;
