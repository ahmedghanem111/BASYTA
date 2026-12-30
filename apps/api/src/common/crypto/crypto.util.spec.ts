import {
  computeOtpHmac,
  generateFourDigitOtp,
  hashPasswordScrypt,
  signJwtHs256,
  verifyJwtHs256,
  verifyOtpHmac,
  verifyPasswordScrypt,
} from './crypto.util';

describe('CryptoUtil (Phase 07 Security)', () => {
  it('hashes and verifies admin passwords with scrypt and random salt', async () => {
    const hash1 = await hashPasswordScrypt('StrongPass#2026');
    const hash2 = await hashPasswordScrypt('StrongPass#2026');
    expect(hash1).not.toBe(hash2);
    expect(await verifyPasswordScrypt('StrongPass#2026', hash1)).toBe(true);
    expect(await verifyPasswordScrypt('WrongPass#2026', hash1)).toBe(false);
  });

  it('generates 4-digit OTP and verifies external-secret HMAC with dual-key rotation', () => {
    const otp = generateFourDigitOtp();
    expect(otp).toMatch(/^\d{4}$/);

    const oldSecret = 'old-hmac-secret-minimum-32-characters-long';
    const newSecret = 'new-hmac-secret-minimum-32-characters-long';
    const salt = 'random-salt-hex';
    const hmac = computeOtpHmac(oldSecret, 'AUTH_LOGIN', '+201000000001', salt, otp);

    // Valid with previous secret during rotation window
    expect(
      verifyOtpHmac({
        currentSecret: newSecret,
        previousSecret: oldSecret,
        purpose: 'AUTH_LOGIN',
        targetId: '+201000000001',
        salt,
        otp,
        expectedHmac: hmac,
      }),
    ).toBe(true);

    // Fails if targetId is tampered (context binding)
    expect(
      verifyOtpHmac({
        currentSecret: newSecret,
        previousSecret: oldSecret,
        purpose: 'AUTH_LOGIN',
        targetId: '+201000000002',
        salt,
        otp,
        expectedHmac: hmac,
      }),
    ).toBe(false);
  });

  it('signs and verifies HS256 JWT and rejects expired or tampered tokens', () => {
    const secret = 'jwt-test-secret-minimum-16-chars';
    const token = signJwtHs256({ sub: 'user-1', role: 'CUSTOMER' }, secret, 60);
    const decoded = verifyJwtHs256(token, secret);
    expect(decoded?.sub).toBe('user-1');
    expect(decoded?.role).toBe('CUSTOMER');

    expect(verifyJwtHs256(`${token}tampered`, secret)).toBeNull();
    const expired = signJwtHs256({ sub: 'user-1', role: 'CUSTOMER' }, secret, -10);
    expect(verifyJwtHs256(expired, secret)).toBeNull();
  });
});
