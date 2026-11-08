import type { Customer } from '../api/types.ts';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated' | 'unavailable';

export interface AuthState {
  readonly status: AuthStatus;
  readonly customer: Customer | null;
  /**
   * Increases on every authentication change. Async work records the epoch
   * when it starts and drops its result if the epoch has moved on, so a
   * stale response can never undo a later login or logout.
   */
  readonly epoch: number;
}

type Listener = () => void;

/**
 * Authentication state held outside React, so every check and transition is
 * synchronous: two 401s in the same tick see the first one's sign-out
 * immediately, without waiting for a render.
 */
export class AuthStore {
  #state: AuthState = { status: 'loading', customer: null, epoch: 0 };
  readonly #listeners = new Set<Listener>();

  readonly subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): AuthState => this.#state;

  get epoch(): number {
    return this.#state.epoch;
  }

  get status(): AuthStatus {
    return this.#state.status;
  }

  startCheck(): void {
    this.#set('loading', null);
  }

  signIn(customer: Customer): void {
    this.#set('authenticated', customer);
  }

  signOut(): void {
    this.#set('anonymous', null);
  }

  markUnavailable(): void {
    this.#set('unavailable', null);
  }

  #set(status: AuthStatus, customer: Customer | null): void {
    this.#state = { status, customer, epoch: this.#state.epoch + 1 };
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}
