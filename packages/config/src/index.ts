import { z } from 'zod';

export const nodeEnvSchema = z.enum(['development', 'test', 'staging', 'production']);

export const apiEnvSchema = z
  .object({
    NODE_ENV: nodeEnvSchema.default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    CORS_ORIGINS: z.string().min(1, 'CORS_ORIGINS is required'),

    // JWT Configuration
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
    JWT_ACCESS_TTL: z.string().default('15m'),
    JWT_REFRESH_TTL: z.string().default('30d'),

    // External-Secret HMAC for 4-digit OTP (ADR-013)
    OTP_HMAC_SECRET_CURRENT: z.string().min(32, 'OTP_HMAC_SECRET_CURRENT must be at least 32 chars'),
    OTP_HMAC_SECRET_PREVIOUS: z.string().optional().default(''),

    // Storage Provider (OD-025)
    STORAGE_PROVIDER: z.enum(['local-mock', 's3-compatible']).default('local-mock'),
    STORAGE_ENDPOINT: z.string().optional().default(''),
    STORAGE_BUCKET: z.string().optional().default(''),
    STORAGE_ACCESS_KEY: z.string().optional().default(''),
    STORAGE_SECRET_KEY: z.string().optional().default(''),

    // Google Maps (OD-009)
    GOOGLE_MAPS_SERVER_KEY: z.string().optional().default(''),

    // SMS / OTP Provider (OD-011)
    SMS_PROVIDER: z.enum(['mock', 'twilio', 'victorylink', 'infobip']).default('mock'),
    SMS_PROVIDER_API_KEY: z.string().optional().default(''),

    // Push Notifications
    PUSH_PROVIDER: z.enum(['mock', 'fcm']).default('mock'),
    FCM_PROJECT_ID: z.string().optional().default(''),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.STORAGE_PROVIDER === 'local-mock') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['STORAGE_PROVIDER'],
          message: 'Production must not use local-mock storage provider',
        });
      }
      if (env.SMS_PROVIDER === 'mock') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SMS_PROVIDER'],
          message: 'Production must not use mock SMS provider',
        });
      }
    }
    if (env.STORAGE_PROVIDER === 's3-compatible') {
      for (const key of ['STORAGE_ENDPOINT', 'STORAGE_BUCKET', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY'] as const) {
        if (!env[key].trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required when STORAGE_PROVIDER is s3-compatible`,
          });
        }
      }
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

/**
 * Validates environment variables and fails fast with readable errors.
 * Never logs secret values.
 */
export function validateApiEnv(rawEnv: Record<string, unknown>): ApiEnv {
  const result = apiEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${formatted}`);
  }
  return result.data;
}
