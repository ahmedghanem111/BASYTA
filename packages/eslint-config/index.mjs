import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Shared ESLint flat config for BASYTA TypeScript packages and apps.
 * Enforces strict typing and prevents cross-app imports.
 */
export function createBaseConfig(options = {}) {
  const { extraIgnores = [] } = options;

  return tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      ignores: ['dist/**', 'build/**', 'node_modules/**', '.turbo/**', ...extraIgnores],
    },
    {
      rules: {
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/no-explicit-any': 'warn',
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/apps/*', '../apps/*', '../../apps/*'],
                message:
                  'Apps must not import code directly from other apps. Use @basyta/* shared packages.',
              },
            ],
          },
        ],
      },
    },
  );
}

export default createBaseConfig;
