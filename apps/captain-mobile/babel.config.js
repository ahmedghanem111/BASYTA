const path = require('path');

const rnDir = path.dirname(require.resolve('react-native/package.json'));
const presetPath = require.resolve('@react-native/babel-preset', { paths: [rnDir] });

module.exports = {
  presets: [presetPath],
};
