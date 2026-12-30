const path = require('path');

const rnDir = path.dirname(require.resolve('react-native/package.json'));
const presetPath = require.resolve('@react-native/babel-preset', { paths: [rnDir] });

const ALLOWED_INLINE_ENV_KEYS = new Set(['BASYTA_API_URL', 'EXPO_PUBLIC_API_URL']);

function inlineCaptainApiEnvPlugin({ types: t }) {
  return {
    name: 'basyta-inline-captain-api-env',
    visitor: {
      MemberExpression(memberPath) {
        const obj = memberPath.get('object');
        if (!obj.isMemberExpression()) return;

        const rootObj = obj.get('object');
        const envProp = obj.get('property');
        if (!rootObj.isIdentifier({ name: 'process' })) return;
        if (obj.node.computed) {
          if (!envProp.isStringLiteral({ value: 'env' })) return;
        } else if (!envProp.isIdentifier({ name: 'env' })) {
          return;
        }

        const keyProp = memberPath.get('property');
        let envKey = null;
        if (memberPath.node.computed) {
          if (keyProp.isStringLiteral()) envKey = keyProp.node.value;
        } else if (keyProp.isIdentifier()) {
          envKey = keyProp.node.name;
        }

        if (!envKey || !ALLOWED_INLINE_ENV_KEYS.has(envKey)) return;

        const rawValue = process.env[envKey];
        if (typeof rawValue === 'string' && rawValue.length > 0) {
          memberPath.replaceWith(t.stringLiteral(rawValue));
        }
      },
    },
  };
}

module.exports = {
  presets: [presetPath],
  plugins: [inlineCaptainApiEnvPlugin],
};
