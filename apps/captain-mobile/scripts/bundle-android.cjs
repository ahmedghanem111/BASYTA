const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const rnDir = path.dirname(require.resolve('react-native/package.json', { paths: [projectRoot] }));
const cliPluginDir = path.dirname(
  require.resolve('@react-native/community-cli-plugin/package.json', { paths: [rnDir] }),
);
const { default: buildBundle } = require(path.join(cliPluginDir, 'dist/commands/bundle/buildBundle'));

const assetsDir = path.join(projectRoot, 'android/app/src/main/assets');
fs.mkdirSync(assetsDir, { recursive: true });

buildBundle(
  [],
  {
    root: projectRoot,
    reactNativePath: rnDir,
    platforms: { android: {}, ios: {} },
  },
  {
    entryFile: 'index.js',
    bundleOutput: 'android/app/src/main/assets/index.android.bundle',
    assetsDest: 'android/app/src/main/res',
    dev: false,
    platform: 'android',
    resetCache: true,
    sourcemapUseAbsolutePath: false,
    minify: false,
    resolverOption: [],
  },
)
  .then(() => {
    console.log('Android JS bundle generated:', path.join(assetsDir, 'index.android.bundle'));
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
