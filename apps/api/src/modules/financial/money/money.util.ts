import { Prisma } from '@prisma/client';

export const CURRENCY_EGP = 'EGP';

/**
 * Exact monetary arithmetic in integer piastres (1 EGP = 100 piastres) using BigInt.
 * Eliminates IEEE-754 floating-point drift for all BASYTA financial calculations.
 * Rounding policy: HALF_UP to 2 decimal places (piastres).
 */
export class Money {
  private constructor(private readonly piastres: bigint) {}

  static zero(): Money {
    return new Money(0n);
  }

  static fromPiastres(piastres: bigint): Money {
    return new Money(piastres);
  }

  static fromDecimal(value: Prisma.Decimal | string | number): Money {
    const raw = typeof value === 'number' ? value.toFixed(2) : value.toString().trim();
    if (!/^-?\d+(\.\d+)?$/.test(raw)) {
      throw new Error(`Invalid monetary value: "${raw}"`);
    }
    const negative = raw.startsWith('-');
    const unsigned = negative ? raw.slice(1) : raw;
    const [wholePart, fracPart = ''] = unsigned.split('.');
    const paddedFrac = (fracPart + '000').slice(0, 3);
    const twoDigits = BigInt(paddedFrac.slice(0, 2));
    const thirdDigit = Number(paddedFrac[2]);

    let piastres = BigInt(wholePart) * 100n + twoDigits;
    if (thirdDigit >= 5) {
      piastres += 1n;
    }
    return new Money(negative ? -piastres : piastres);
  }

  toPiastres(): bigint {
    return this.piastres;
  }

  isZero(): boolean {
    return this.piastres === 0n;
  }

  isPositive(): boolean {
    return this.piastres > 0n;
  }

  isNegative(): boolean {
    return this.piastres < 0n;
  }

  add(other: Money): Money {
    return new Money(this.piastres + other.piastres);
  }

  sub(other: Money): Money {
    return new Money(this.piastres - other.piastres);
  }

  negate(): Money {
    return new Money(-this.piastres);
  }

  min(other: Money): Money {
    return this.piastres <= other.piastres ? this : other;
  }

  max(other: Money): Money {
    return this.piastres >= other.piastres ? this : other;
  }

  gt(other: Money): boolean {
    return this.piastres > other.piastres;
  }

  gte(other: Money): boolean {
    return this.piastres >= other.piastres;
  }

  lt(other: Money): boolean {
    return this.piastres < other.piastres;
  }

  lte(other: Money): boolean {
    return this.piastres <= other.piastres;
  }

  equals(other: Money): boolean {
    return this.piastres === other.piastres;
  }

  /**
   * Computes percentage with HALF_UP rounding.
   * Example: Money.fromDecimal('100.00').percent(10) -> Money('10.00')
   */
  percent(ratePercent: Prisma.Decimal | string | number): Money {
    const rateRaw = typeof ratePercent === 'number' ? ratePercent.toFixed(2) : ratePercent.toString().trim();
    if (!/^\d+(\.\d{1,2})?$/.test(rateRaw)) {
      throw new Error(`Invalid percentage rate: "${rateRaw}"`);
    }
    const [whole, frac = ''] = rateRaw.split('.');
    const bps = BigInt(whole) * 100n + BigInt((frac + '00').slice(0, 2)); // 100% = 10000 bps
    const sign = this.piastres < 0n ? -1n : 1n;
    const absPiastres = this.piastres < 0n ? -this.piastres : this.piastres;
    const rounded = (absPiastres * bps + 5000n) / 10000n;
    return new Money(sign * rounded);
  }

  toFixed2(): string {
    const negative = this.piastres < 0n;
    const abs = negative ? -this.piastres : this.piastres;
    const whole = abs / 100n;
    const frac = (abs % 100n).toString().padStart(2, '0');
    return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
  }

  toPrismaDecimal(): Prisma.Decimal {
    return new Prisma.Decimal(this.toFixed2());
  }

  static sum(items: readonly Money[]): Money {
    return items.reduce((acc, item) => acc.add(item), Money.zero());
  }
}
