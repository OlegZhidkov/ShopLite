import { setTimeout as delay } from 'node:timers/promises';

/** Predefined test cards (Build Specification §3.4). Any other number is rejected before payment. */
export const TEST_CARDS = {
  success: '4111111111111111',
  declined: '4000000000000002',
} as const;

export const SUPPORTED_CARD_NUMBERS = [TEST_CARDS.success, TEST_CARDS.declined] as const;

export type PaymentResult = 'APPROVED' | 'DECLINED';

export interface PaymentRequest {
  readonly cardNumber: string;
  readonly amountCents: number;
}

/** Injectable payment provider (§3.4.2). Never called inside a transaction. */
export interface PaymentProvider {
  charge(request: PaymentRequest): Promise<PaymentResult>;
}

/** Simulated provider used by the server. The delay is set by the evaluator at startup. */
export class SimulatedPaymentProvider implements PaymentProvider {
  readonly #delayMs: number;

  constructor(delayMs: number) {
    this.#delayMs = delayMs;
  }

  async charge(request: PaymentRequest): Promise<PaymentResult> {
    if (this.#delayMs > 0) {
      await delay(this.#delayMs);
    }
    switch (request.cardNumber) {
      case TEST_CARDS.success:
        return 'APPROVED';
      case TEST_CARDS.declined:
        return 'DECLINED';
      default:
        // Unreachable: unsupported cards are rejected by validation.
        throw new Error('Unsupported card reached the payment provider.');
    }
  }
}
