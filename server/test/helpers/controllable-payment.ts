import type { PaymentProvider, PaymentRequest, PaymentResult } from '../../src/services/payment-provider.ts';

interface Pending {
  readonly request: PaymentRequest;
  readonly resolve: (result: PaymentResult) => void;
  readonly reject: (err: Error) => void;
}

/**
 * Test payment provider (Build Specification §3.4.2): every charge waits until
 * the test approves, declines or fails it, so checkout timing is deterministic.
 */
export class ControllablePaymentProvider implements PaymentProvider {
  readonly requests: PaymentRequest[] = [];
  #pending: Pending[] = [];

  charge(request: PaymentRequest): Promise<PaymentResult> {
    this.requests.push(request);
    return new Promise((resolve, reject) => {
      this.#pending.push({ request, resolve, reject });
    });
  }

  get pendingCount(): number {
    return this.#pending.length;
  }

  /** Waits (by yielding to the event loop) until `count` charges are pending. */
  async waitForPending(count: number): Promise<void> {
    for (let i = 0; i < 10_000; i++) {
      if (this.#pending.length >= count) {
        return;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error(`Timed out waiting for ${String(count)} pending payment(s); have ${String(this.#pending.length)}.`);
  }

  approveAll(): void {
    this.#settle((p) => {
      p.resolve('APPROVED');
    });
  }

  declineAll(): void {
    this.#settle((p) => {
      p.resolve('DECLINED');
    });
  }

  failAll(message = 'Payment provider unavailable'): void {
    this.#settle((p) => {
      p.reject(new Error(message));
    });
  }

  #settle(fn: (pending: Pending) => void): void {
    const pending = this.#pending;
    this.#pending = [];
    pending.forEach(fn);
  }
}
