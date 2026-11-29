/**
 * Type augmentation for vitest-axe.
 *
 * `vitest-axe` ships `extend-expect.d.ts`, but it augments a `Vi` namespace
 * (the jest-style convention) rather than Vitest's own `Assertion` interface,
 * so `expect(results).toHaveNoViolations()` type-checks in the runtime and
 * fails `tsc --noEmit`. Declare it against Vitest directly here.
 */

import type { AxeMatchers } from "vitest-axe/matchers";

declare module "vitest" {
  interface Assertion<T = unknown> extends AxeMatchers {}
  interface AsymmetricMatchersContaining extends AxeMatchers {}
}
