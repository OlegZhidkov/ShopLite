/**
 * Seed customer secrets for ShopLite.
 *
 * Generated once and never regenerated. Values must never be displayed in
 * chat, terminal output, test output or logs. Excluded from release builds.
 */

export const SEED_PASSWORD_PLACEHOLDER = '__SHOPLITE_SEED_PLACEHOLDER__';

export interface SeedCustomerSecret {
  readonly password: string;
  readonly saltBase64: string;
}

export const SEED_CUSTOMER_A_SECRET: SeedCustomerSecret = {
  password: 'Re4S-j75k-8TT6-kA8S',
  saltBase64: 'up+jAjYKCcjx11jx94YbQA==',
};

export const SEED_CUSTOMER_B_SECRET: SeedCustomerSecret = {
  password: '4oX2-7BxE-KwTc-a2zd',
  saltBase64: 'ChAcXKnvVFBqdb6WtbCH+A==',
};
