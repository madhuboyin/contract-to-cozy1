const { withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const MARKER = '# [withWorkletsStableApiTarget]';
const SNIPPET = [
  `    ${MARKER}`,
  `    installer.pods_project.targets.each do |target|`,
  `      next unless target.name == 'ExpoModulesWorkletsAdapter'`,
  `      target.build_configurations.each do |build_config|`,
  `        flags = build_config.build_settings['OTHER_CPLUSPLUSFLAGS']`,
  `        flags = flags.is_a?(Array) ? flags.dup : [flags || '$(inherited)']`,
  `        unless flags.any? { |f| f.to_s.include?('WORKLETS_STABLE_API_TARGET') }`,
  `          flags << '-DWORKLETS_STABLE_API_TARGET=\\"0.14.0\\"'`,
  `          build_config.build_settings['OTHER_CPLUSPLUSFLAGS'] = flags`,
  `        end`,
  `      end`,
  `    end`,
].join('\n');

/**
 * Workaround for expo-modules-core@58.2.4 + react-native-worklets@0.15.0:
 * ExpoModulesWorkletsAdapter includes worklets/Compat/StableApi.h without defining
 * WORKLETS_STABLE_API_TARGET, whereas RNWorklets/RNReanimated/RNGestureHandler all define "0.14.0".
 */
module.exports = function withWorkletsStableApiTarget(config) {
  return withDangerousMod(config, [
    'ios',
    async modConfig => {
      const podfilePath = path.join(modConfig.modRequest.platformProjectRoot, 'Podfile');
      let contents = fs.readFileSync(podfilePath, 'utf8');
      if (!contents.includes(MARKER)) {
        const postInstallPattern = /post_install\s+do\s+\|installer\|/;
        if (postInstallPattern.test(contents)) {
          contents = contents.replace(postInstallPattern, match => `${match}\n${SNIPPET}`);
        } else {
          contents += `\npost_install do |installer|\n${SNIPPET}\nend\n`;
        }
        fs.writeFileSync(podfilePath, contents, 'utf8');
      }
      return modConfig;
    },
  ]);
};
