const fs = require('fs');
const path = require('path');

const VALID_MODES = new Set(['debug', 'release']);
const BUNDLE_RELATIVE_PATH = 'android/app/src/main/assets/index.android.bundle';

function parseBundleMode(argv = process.argv.slice(2)) {
  let mode = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--debug') {
      mode = 'debug';
    } else if (arg === '--release') {
      mode = 'release';
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length).trim().toLowerCase();
    } else if (arg === '--mode') {
      if (i + 1 >= argv.length) {
        throw new Error('INVALID_BUNDLE_MODE: Missing value for --mode. Expected "debug" or "release".');
      }
      mode = String(argv[i + 1]).trim().toLowerCase();
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`UNSUPPORTED_BUNDLE_FLAG: Unknown option "${arg}". Use --mode=debug or --mode=release.`);
    }
  }

  // Default to release (dev: false) when no explicit mode is supplied so bare
  // `bundle:android` preserves fail-closed release semantics.
  const resolvedMode = mode ?? 'release';
  if (!VALID_MODES.has(resolvedMode)) {
    throw new Error(
      `INVALID_BUNDLE_MODE: Unsupported mode "${resolvedMode}". Expected "debug" or "release".`,
    );
  }

  return resolvedMode;
}

function resolveAndroidBundleOptions(argv = process.argv.slice(2)) {
  const mode = parseBundleMode(argv);
  const isDebug = mode === 'debug';

  return {
    mode,
    expectedDevFlag: isDebug ? '__DEV__=true' : '__DEV__=false',
    bundleOptions: {
      entryFile: 'index.js',
      bundleOutput: BUNDLE_RELATIVE_PATH,
      assetsDest: 'android/app/src/main/res',
      dev: isDebug,
      platform: 'android',
      resetCache: true,
      sourcemapUseAbsolutePath: false,
      minify: false,
      resolverOption: [],
    },
  };
}

function readBundleHeader(bundleFilePath, maxBytes = 1024) {
  const fd = fs.openSync(bundleFilePath, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

async function runBundle(argv = process.argv.slice(2)) {
  const { mode, expectedDevFlag, bundleOptions } = resolveAndroidBundleOptions(argv);
  const projectRoot = path.resolve(__dirname, '..');
  const rnDir = path.dirname(require.resolve('react-native/package.json', { paths: [projectRoot] }));
  const cliPluginDir = path.dirname(
    require.resolve('@react-native/community-cli-plugin/package.json', { paths: [rnDir] }),
  );
  const { default: buildBundle } = require(path.join(cliPluginDir, 'dist/commands/bundle/buildBundle'));

  const assetsDir = path.join(projectRoot, 'android/app/src/main/assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  await buildBundle(
    [],
    {
      root: projectRoot,
      reactNativePath: rnDir,
      platforms: { android: {}, ios: {} },
    },
    bundleOptions,
  );

  const outputPath = path.join(projectRoot, BUNDLE_RELATIVE_PATH);
  const header = readBundleHeader(outputPath);
  if (!header.includes(expectedDevFlag)) {
    throw new Error(
      `BUNDLE_MODE_VERIFICATION_FAILED: Expected ${expectedDevFlag} in ${outputPath} for mode=${mode}.`,
    );
  }

  console.log(
    `Android JS bundle generated (mode=${mode}, dev=${bundleOptions.dev}, ${expectedDevFlag}):`,
    outputPath,
  );
}

module.exports = {
  parseBundleMode,
  resolveAndroidBundleOptions,
  readBundleHeader,
  runBundle,
};

if (require.main === module) {
  runBundle().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
