import { createBaseConfig } from '@basyta/eslint-config';

export default createBaseConfig({ extraIgnores: ['prisma/migrations/**'] });
