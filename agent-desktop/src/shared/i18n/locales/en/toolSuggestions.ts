// Source-of-truth sidebar tool-promo strings.
// The component ships English `defaultValue` fallbacks, which is why the promo
// renders correctly without this file — but the fallback is also why the copy
// was never translatable. Defining the keys makes it translatable; the
// fallbacks stay as a safety net.

export default {
  title: "Enhance your agent",
  dismiss: "Dismiss",
  expand: "CodeGraph · EverOS · Headroom · Agent-Reach →",
  needsKey: "Needs API key",
  copy: "Copy",
  hint: "Paste the command in a terminal on the gateway machine. Tools are optional and can be installed anytime.",
};
