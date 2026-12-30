const { withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const TIMEOUT_MS = 30000;

/**
 * Workaround for expo-modules-autolinking hardcoding a 5000 ms timeout on
 * `ExpoModulesMacros scan-modules` during Xcode's "[Expo] Configure project" phase.
 * Under heavy parallel Xcode compilation (especially on local EAS builds where the
 * binary is freshly unpacked in /var/folders), 5 s can be exceeded and abort the archive.
 */
module.exports = function withScannerTimeout(config) {
  return withDangerousMod(config, [
    'ios',
    async modConfig => {
      let scannerPath;
      try {
        scannerPath = require.resolve(
          'expo-modules-autolinking/build/platforms/apple/moduleScanner.js',
          { paths: [modConfig.modRequest.projectRoot] }
        );
      } catch {
        scannerPath = path.join(
          modConfig.modRequest.projectRoot,
          'node_modules',
          'expo-modules-autolinking',
          'build',
          'platforms',
          'apple',
          'moduleScanner.js'
        );
      }

      if (fs.existsSync(scannerPath)) {
        const contents = fs.readFileSync(scannerPath, 'utf8');
        const updated = contents.replace(
          /scanModules\(roots,\s*\{\s*timeout:\s*5000\s*\}\)/,
          `scanModules(roots, {\n            timeout: ${TIMEOUT_MS}\n        })`
        );
        if (updated !== contents) {
          fs.writeFileSync(scannerPath, updated, 'utf8');
        }
      }
      return modConfig;
    },
  ]);
};
