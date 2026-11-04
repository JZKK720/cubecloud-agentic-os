import type { ReactNode } from "react";

/**
 * Render the handful of inline tags our locale strings are allowed to contain.
 *
 * Several tool hints name a shell command and want it monospaced, so the
 * translation carries `<code>…</code>`. Those strings are plain `t()` values,
 * which React escapes — the tags showed up as literal text ("Install with:
 * <code>npm install -g @officecli/officecli</code>"). The alternative,
 * `dangerouslySetInnerHTML`, is what the four Foundry/GBrain/Browser-Harness
 * hints already do, and it means trusting every locale file in the tree.
 *
 * This parses only `code` and `strong` and drops anything else, so a malformed
 * or hostile translation degrades to plain text instead of becoming markup.
 * It is not a general-purpose sanitizer and should not grow into one; if a
 * string needs more than monospace or bold, it should be JSX, not a locale
 * value.
 */
const TAG = /<(code|strong)>([\s\S]*?)<\/\1>/g;

export function InlineMarkup({ text }: { text: string }): React.JSX.Element {
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;

  for (const match of text.matchAll(TAG)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push(text.slice(cursor, start));
    const inner = match[2];
    parts.push(
      match[1] === "code" ? (
        <code key={key++} className="inline-code">
          {inner}
        </code>
      ) : (
        <strong key={key++}>{inner}</strong>
      ),
    );
    cursor = start + match[0].length;
  }

  if (cursor < text.length) parts.push(text.slice(cursor));

  return <>{parts}</>;
}

export default InlineMarkup;
