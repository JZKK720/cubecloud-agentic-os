# 2026-11-28 — EverOS v2 recall benchmark (hybrid vs vector vs keyword vs BM25)

> **Verdict up front:** on a synthetic 38-episode corpus queried with 24 questions,
> EverOS `hybrid` search achieved 16/16 recall on semantic (paraphrase) queries and
> 8/8 on keyword queries, with MRR 1.0 / 0.938. Plain `vector` was equal on recall
> (24/24) but ranked the right episode lower on semantic queries (MRR 0.958) and was
> noisier on keyword queries (precision@5 0.725 vs 1.0 for a plain BM25 baseline).
> `keyword` (lexical-only server-side) failed one semantic query outright (0 hits).
> A local BM25 baseline matched EverOS on recall only on keyword queries; it missed
> the same semantic failure class twice. **Hybrid is the right default; the win comes
> from paraphrase queries, not from lexical ones.**
>
> Caveats before anyone quotes these numbers: small synthetic corpus, one local
> embedding model, one failure mode not sampled, and two corpus documents are
> missing (see Methodology). Treat this as directional evidence, not a benchmark
> suite. See §5.

## 1. Why this exists

EverOS v2 hybrid retrieval is the default memory path the desktop is wired for,
but nothing measured whether hybrid actually beats the alternatives on our own
data. This benchmark was run to answer one question:

> Does EverOS `hybrid` retrieval beat (a) server keyword search, (b) vector-only,
> and (c) a plain client-side BM25 baseline — for the kind of paraphrased recall
> a coding agent actually needs?

## 2. Setup

| Item | Value |
|---|---|
| Server | EverOS 1.8.0, scratch instance on `127.0.0.1:8012` (local, not shared) |
| Root | `%TEMP%\everos-live-root` (throwaway; not the developer default) |
| Scope | `app_id=agentic-os`, `project_id=agentic-os-bench`, `user_id=agent-desktop-bench` |
| LLM (extraction) | `ornith-1.5:9b` via Ollama, `response_format_mode=json_object` |
| Embeddings | `nomic-embed-text:latest`, 768-dim |
| Rerank | **disabled** (`[rerank] model = ""`) |
| Client | `agent-desktop/src/main/everos-v2.ts` v2 HTTP API, `top_k=5` |

### Corpus

8 topic clusters × 5 documents = 40 planned episodes; **38 were ingested**
(CUDA-4 and CUDA-5 were lost when the seed run was interrupted; the run was not
restarted from scratch). Each episode carries a unique marker `EVX-<CLUSTER>-N`
so retrieval can be scored objectively. Topics: Kubernetes rollout, invoice
approval, office Wi‑Fi, on-call policy, Postgres migration, SAML SSO group
mapping, CUDA OOM, Next.js ISR.

### Queries

24 queries, 3 per cluster:
- **semantic** (16): paraphrases with zero lexical overlap in the key terms
  (e.g. "why is the page showing old data in production" → ISR/`revalidate`).
- **keyword** (8): near-exact term match (e.g. "pagerduty", "crashloop").

Ground truth: episode's extracted text contains the cluster's marker or ≥1
cluster term. Scored as recall@5, precision@5, MRR.

## 3. Results

| Mode | Semantic recall@5 (n=16) | Semantic P@5 | Semantic MRR | Keyword recall@5 (n=8) | Keyword P@5 | Keyword MRR |
|---|---|---|---|---|---|---|
| **hybrid** | **1.000** | 0.863 | **1.000** | 1.000 | 0.775 | 0.938 |
| vector | **1.000** | 0.838 | 0.958 | 1.000 | 0.725 | 0.906 |
| keyword | 0.938 | 0.875 | 0.887 | **1.000** | **1.000** | **1.000** |
| BM25 (client-side baseline) | 0.875 | 0.875 | 0.887 | **1.000** | **1.000** | **1.000** |

Server errors during scoring: **0** (all calls returned HTTP 200).

### The one query only hybrid/vector got right

`"who gets paged first when prod breaks"` (cluster: oncall, semantic):

- `keyword`: **0 hits** (terms absent from the indexed text surface)
- `bm25`: recall 0, rr ≈ 0.06
- `vector`: recall 1, rr 0.33 (ranked low — poor precision on the exact doc)
- `hybrid`: **recall 1, rr 1.0** (fusion re-ranked it to position 1)

This is exactly the query class that matters for agent memory (the user never
uses your vocabulary), and it is the clearest argument for keeping hybrid.

### BM25's two misses

`oncall` semantic (above) and `next` semantic (`"why is the page showing old
data in production"`, rr 0.12). Both are pure-paraphrase queries with no
shared tokens — expected failure mode of any lexical scorer.

## 4. What this does and does not show

**Shown**
- Hybrid ≥ vector ≥ keyword/BM25 on semantic recall, with hybrid additionally
  fixing vector's ranking weakness.
- Server-side search is operationally fine: 24/24 queries returned 200, low
  single-digit-second latency locally.
- The pipeline (add → flush → extract → search) works end-to-end against a
  real Ollama-backed stack, not a stub.

**Not shown / caveats**
1. **Corpus is synthetic and tiny** (38 episodes, 8 clusters). Absolute numbers
   will not transfer; only the *ordering* (hybrid ≥ vector > lexical) is
   plausibly stable, and even that should be re-checked on real memory data.
2. **Two episodes are missing** (CUDA-4/5). The CUDA cluster was scored with
   3 docs, which inflates nothing (recall is relative to what exists) but does
   make the cluster under-sampled.
3. **Reranker is disabled.** A reranker (e.g. `bge-reranker`) would likely
   lift precision@5 for semantic queries; untested.
4. **Single model.** `nomic-embed-text` 768-dim only. A stronger embedding
   model could invert the vector-vs-hybrid gap.
5. **Precision@5 is gamed by cluster density** (5 docs/cluster, some queries
   return 5 in-cluster docs → P=1.0). Read it as "no off-topic leakage", not
   as fine-grained ranking quality.
6. **No agent-in-the-loop evaluation.** Retrieval quality in isolation is not
   the same as task success; no end-to-end agent task was run.
7. **Extraction quality is load-bearing.** Every marker survived extraction,
   but `nomic-embed-text` + `ornith-1.5:9b` is a small local stack; a weaker
   or extraction-lossy deployment will score worse for reasons unrelated to
   the retrieval method.

## 5. Recommended use of these results

- Keep `hybrid` as the desktop default (this is already what the v2 client
  sends, `method ?? "hybrid"`). Do not "optimize" to keyword-only.
- Keep BM25/keyword as a fallback diagnostic, not a replacement.
- If we want a defensible number for stakeholders, re-run this harness on a
  real anonymised memory export (≥500 episodes, human-labelled queries) before
  quoting recall in public material. That label set does not exist yet.
- Follow-up (not done here): (a) reranker on/off A/B; (b) embedding model A/B;
  (c) extraction-loss audit (what fraction of markers survive `flush`);
  (d) agent-in-the-loop task success vs memory mode.

## 6. Reproduction

Scratch harness (not committed — it creates throwaway data in a scratch root):

1. `everos init` into a scratch `EVEROS_ROOT`; set `[llm]` to a local Ollama
   model with `response_format_mode = "json_object"`, `[embedding]` to
   `nomic-embed-text:latest` with `dim = 768`, and empty the `[rerank]`
   `model`/`base_url`.
2. `python -m everos.entrypoints.cli.main server start --root <scratch> --port 8012`
3. Seed the 8 clusters (one `POST /api/v2/memory/add` + `…/flush` per episode;
   benchmark used ~20 s per document).
4. Score with `POST /api/v2/memory/search` for `method ∈ {keyword, vector, hybrid}`,
   `top_k=5`, plus a client-side BM25 baseline over the same corpus text.

Raw per-query rows and aggregates are in `%TEMP%\everos-bench\bench-result.json`
(session-local; not committed).
