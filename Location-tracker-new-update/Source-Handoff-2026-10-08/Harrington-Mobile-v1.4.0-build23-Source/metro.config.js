const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Socket.IO publishes both ESM and CommonJS entry points. Metro's package-exports
// resolver can select the Node-flavoured ESM graph on React Native, where its
// explicit `.js` sibling imports are not resolved consistently on Windows.
// Falling back to the package's React-Native/browser-aware entry keeps the
// official client intact and avoids maintaining a custom realtime transport.
config.resolver.unstable_enablePackageExports = false;

module.exports = config;
