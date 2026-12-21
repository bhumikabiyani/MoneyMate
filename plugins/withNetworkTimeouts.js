/**
 * Gives React Native's HTTP client (OkHttp) time limits. By default it has none,
 * so a request on a mobile-data connection that died silently waits forever.
 *
 * - connect: 15 s to open a connection.
 * - read/write: a request that sends or receives nothing for 20 s fails. On
 *   HTTP/2 OkHttp then pings the connection and stops reusing it if there is no
 *   answer, so the retry opens a fresh connection.
 *
 * These are idle limits, not a cap on long downloads. WebSockets keep no read
 * timeout (React Native sets it back to 0 for them). JavaScript adds a 30 s
 * limit on the whole request: src/services/requestTimeout.ts.
 */
const { withMainApplication } = require('expo/config-plugins');

const MARKER = '// MoneyMate: network timeouts (plugins/withNetworkTimeouts.js)';

const SNIPPET = `
    ${MARKER}
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this)
        .connectTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
        .readTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
        .writeTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
        .build()
    }`;

function addNetworkTimeouts(contents) {
  if (contents.includes(MARKER)) return contents;
  const anchor = /override fun onCreate\(\) \{\n(\s*)super\.onCreate\(\)\n/;
  if (!anchor.test(contents)) {
    throw new Error('withNetworkTimeouts: MainApplication.onCreate() not found; update the plugin for this Expo template.');
  }
  return contents.replace(anchor, (match) => `${match}${SNIPPET.slice(1)}\n`);
}

function withNetworkTimeouts(config) {
  return withMainApplication(config, (cfg) => {
    if (cfg.modResults.language !== 'kt') {
      throw new Error('withNetworkTimeouts: expected a Kotlin MainApplication.');
    }
    cfg.modResults.contents = addNetworkTimeouts(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withNetworkTimeouts;
module.exports.addNetworkTimeouts = addNetworkTimeouts;
