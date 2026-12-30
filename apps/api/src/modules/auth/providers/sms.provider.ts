export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SendOtpSmsInput {
  phone: string;
  otp: string;
  purpose: string;
}

export interface SmsProvider {
  sendOtp(input: SendOtpSmsInput): Promise<void>;
}

/**
 * Local/test SMS provider. Never logs OTPs to stdout in any environment (ADR-013).
 * Keeps last dispatched OTP in memory strictly for automated test verification.
 */
export class MockSmsProvider implements SmsProvider {
  private readonly lastOtpByPhone = new Map<string, string>();

  async sendOtp(input: SendOtpSmsInput): Promise<void> {
    this.lastOtpByPhone.set(input.phone, input.otp);
  }

  getLastOtpForTesting(phone: string): string | undefined {
    return this.lastOtpByPhone.get(phone);
  }
}
