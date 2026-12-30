const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const rnDir = path.dirname(require.resolve('react-native/package.json', { paths: [projectRoot] }));
const babelPresetDir = path.dirname(require.resolve('@react-native/babel-preset/package.json', { paths: [rnDir] }));
const babelTransformerPath = require.resolve('@react-native/metro-babel-transformer', {
  paths: [rnDir, workspaceRoot],
});
const assetRegistryPath = require.resolve('@react-native/assets-registry/registry', {
  paths: [rnDir, workspaceRoot],
});
const getPolyfills = require(require.resolve('@react-native/js-polyfills', { paths: [rnDir, workspaceRoot] }));
const babelRuntimeDir = path.dirname(
  require.resolve('@babel/runtime/package.json', { paths: [rnDir, babelPresetDir, workspaceRoot] }),
);

module.exports = {
  watchFolders: [
    projectRoot,
    path.join(workspaceRoot, 'packages'),
    path.join(workspaceRoot, 'node_modules'),
  ],
  transformer: {
    assetRegistryPath,
    babelTransformerPath,
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }),
  },
  serializer: {
    getPolyfills,
  },
  resolver: {
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(workspaceRoot, 'node_modules'),
      path.resolve(rnDir, '..'),
      path.resolve(babelPresetDir, '..'),
    ],
    extraNodeModules: {
      '@babel/runtime': babelRuntimeDir,
    },
    unstable_enableSymlinks: true,
    blockList: [/android\/build\/.*/, /\.turbo\/.*/],
    resolveRequest: (context, moduleName, platform) => {
      if (moduleName === '@react-native-masked-view/masked-view') {
        return { type: 'empty' };
      }
      try {
        return context.resolveRequest(context, moduleName, platform);
      } catch (err) {
        if (!moduleName.startsWith('.') && !path.isAbsolute(moduleName)) {
          try {
            const resolved = require.resolve(moduleName, {
              paths: [path.dirname(context.originModulePath), projectRoot, rnDir, babelPresetDir, workspaceRoot],
            });
            if (fs.existsSync(resolved)) {
              return { filePath: resolved, type: 'sourceFile' };
            }
          } catch {
            // fall through to original error
          }
        }
        throw err;
      }
    },
  },
};
