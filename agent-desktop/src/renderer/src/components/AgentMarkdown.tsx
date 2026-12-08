import { useState, useEffect, memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Copy } from "lucide-react";
import { useI18n } from "./useI18n";
import { MediaImage, DownloadChip } from "./MediaImage";
import { describeImageSrc } from "../screens/Chat/mediaUtils";
import { A2uiBlock } from "./A2uiBlock";
import { parseA2uiBlock } from "../../../shared/a2ui";

// Syntax highlighting is loaded on demand. `PrismAsync` registers each
// refractor grammar as a separate chunk, so no grammar ships in the
// highlighter chunk at all; only languages actually shown are fetched.
// Import the subpath directly — the package root re-exports the full
// `Prism` build (~290 grammars, ~2.3 MB) which the bundler will happily
// include even if unused.
type PrismAsyncModule = typeof import("react-syntax-highlighter/dist/esm/prism-async");
let _highlighterMod: PrismAsyncModule | null = null;
let _oneDark: Record<string, React.CSSProperties> | null = null;
let _loadingPromise: Promise<void> | null = null;

function loadHighlighter(): Promise<void> {
  if (_highlighterMod && _oneDark) return Promise.resolve();
  if (_loadingPromise) return _loadingPromise;
  _loadingPromise = Promise.all([
    import("react-syntax-highlighter/dist/esm/prism-async"),
    import("react-syntax-highlighter/dist/esm/styles/prism/one-dark"),
  ]).then(([mod, style]) => {
    _highlighterMod = mod;
    _oneDark = style.default;
  });
  return _loadingPromise;
}

// Renders an ```a2ui fence: parse, then either the validated table or the
// rejection reason. Model output never becomes markup.
function A2uiFence({ raw }: { raw: string }): React.JSX.Element {
  const { t } = useI18n();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return (
      <figure className="a2ui-block a2ui-block--rejected" role="status">
        <figcaption>{t("chat.tableBlockInvalid")}</figcaption>
      </figure>
    );
  }
  const result = parseA2uiBlock(parsed);
  if (!result.ok) {
    return (
      <figure className="a2ui-block a2ui-block--rejected" role="status">
        <figcaption>Table block rejected: {result.error}</figcaption>
      </figure>
    );
  }
  return <A2uiBlock block={result.block} />;
}

// Diff viewer with colored +/- lines
function DiffView({ code }: { code: string }): React.JSX.Element {
  const lines = code.split("\n");
  return (
    <div className="chat-diff-content">
      {lines.map((line, i) => {
        let cls = "chat-diff-line";
        if (line.startsWith("+")) cls += " chat-diff-add";
        else if (line.startsWith("-")) cls += " chat-diff-remove";
        else if (line.startsWith("@@")) cls += " chat-diff-hunk";
        return (
          <div key={i} className={cls}>
            {line || "\u00A0"}
          </div>
        );
      })}
    </div>
  );
}

// Code block with syntax highlighting and copy button (lazy-loaded highlighter)
function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [highlighterReady, setHighlighterReady] = useState(
    () => _highlighterMod !== null && _oneDark !== null,
  );
  const code = String(children).replace(/\n$/, "");
  const match = /language-(\w+)/.exec(className || "");
  const language = match ? match[1] : "";

  const isDiff = language === "diff";
  const isA2ui = language === "a2ui";

  // Hooks must run unconditionally, so the lazy-load effect lives above the
  // a2ui early return below. The a2ui path passes `skip` so it never pulls
  // in the highlighter it does not need.
  useEffect(() => {
    if (isA2ui) return;
    if (!highlighterReady) {
      loadHighlighter().then(() => setHighlighterReady(true));
    }
  }, [isA2ui, highlighterReady]);

  // A fenced ```a2ui block is the *producer* for the validated table block.
  //
  // The component and the validator shipped with no producer, so no agent
  // output could reach them — the capability existed and was unreachable.
  // Model output is untrusted, so the fence is parsed rather than rendered:
  // a malformed block shows the rejection reason instead of falling through
  // to a raw <pre>, which would look like a legitimate answer and hide the
  // parse failure. The highlighter is not needed for this path, so the
  // lazy load above skips it.
  if (isA2ui) {
    return <A2uiFence raw={code} />;
  }

  function handleCopy(): void {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const fallbackPre = (
    <pre
      style={{
        margin: 0,
        borderRadius: 0,
        fontSize: "13px",
        padding: "12px",
        background: "transparent",
        color: "var(--code-fg)",
        overflow: "auto",
      }}
    >
      {code}
    </pre>
  );

  return (
    <div className="chat-code-block">
      <div className="chat-code-header">
        <span className="chat-code-lang">
          {isDiff ? "diff" : language || "code"}
        </span>
        <button className="chat-code-copy" onClick={handleCopy}>
          {copied ? t("common.copied") : <Copy size={13} />}
        </button>
      </div>
      {isDiff ? (
        <DiffView code={code} />
      ) : highlighterReady && _highlighterMod && _oneDark ? (
        <_highlighterMod.default
          style={_oneDark}
          language={language || "text"}
          PreTag="div"
          customStyle={{
            margin: 0,
            borderRadius: 0,
            fontSize: "13px",
            padding: "12px",
            background: "transparent",
          }}
        >
          {code}
        </_highlighterMod.default>
      ) : (
        fallbackPre
      )}
    </div>
  );
}

// Shared Markdown renderer that opens links externally
const AgentMarkdown = memo(function AgentMarkdown({
  children,
}: {
  children: string;
}): React.JSX.Element {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <a
            href={href}
            onClick={(e) => {
              e.preventDefault();
              if (!href) return;
              try {
                const url = new URL(href, "https://placeholder.invalid");
                if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
                  return;
                }
              } catch {
                return;
              }
              window.hermesAPI.openExternal(href);
            }}
          >
            {children}
          </a>
        ),
        img: ({ src }) => {
          if (typeof src !== "string" || src.length === 0) return null;
          // ![alt](file.pdf) parses as a markdown image but isn't an image —
          // route those to the download chip instead of letting MediaImage
          // try to load a non-image MIME and fail. (Follow-up from #303.)
          const token = describeImageSrc(src);
          return token.isImage ? (
            <MediaImage token={token} />
          ) : (
            <DownloadChip token={token} />
          );
        },
        code: ({ className, children, ...props }) => {
          const isInline =
            !className &&
            typeof children === "string" &&
            !children.includes("\n");
          if (isInline) {
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          }
          return <CodeBlock className={className}>{children}</CodeBlock>;
        },
      }}
    >
      {children}
    </Markdown>
  );
});

export { AgentMarkdown };
export default AgentMarkdown;
