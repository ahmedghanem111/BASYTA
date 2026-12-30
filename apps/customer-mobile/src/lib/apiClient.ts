import { customerEnv } from '../config/env';

export async function customerApiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${customerEnv.apiBaseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    throw new Error(`CUSTOMER_API_ERROR_${response.status}`);
  }

  return (await response.json()) as T;
}
