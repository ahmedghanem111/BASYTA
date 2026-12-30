import { createBaseConfig } from '@basyta/eslint-config';

export default createBaseConfig({ extraIgnores: ['e2e/**', 'playwright.config.ts'] });
