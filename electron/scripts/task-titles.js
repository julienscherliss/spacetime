const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

// Build inside the app bundle before electron-builder signs the nested code.
// Only Apple Silicon uses the helper. Older SDKs compile the no-model branch.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const app = packager.appInfo.productFilename + '.app';
  const output = join(appOutDir, app, 'Contents', 'MacOS', 'TaskTitles');
  const source = join(__dirname, '../../ios/App/App/TaskTitles.swift');
  execFileSync('xcrun', ['swiftc', '-O', '-parse-as-library', '-target', 'arm64-apple-macos13.0', source, '-o', output]);
};
