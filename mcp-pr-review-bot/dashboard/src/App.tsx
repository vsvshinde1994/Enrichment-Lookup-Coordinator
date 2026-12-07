import { useEffect, useState } from "react";

interface IndexEntry {
  prNumber: number;
  title: string;
  author: string;
  verdict: string;
  generatedAt: string;
  findingsCount: number;
  reportFile: string;
}

interface ReviewReport {
  generatedAt: string;
  repo: string;
  pr: { number: number; title: string; author: string; url: string };
  providerUsed: string;
  modelUsed: string;
  driveDocsUsed: Array<{ id: string; name: string }>;
  review: {
    verdict: string;
    summary: string;
    citedDocs: string[];
    inlineComments: Array<{
      path: string;
      line: number;
      severity: string;
      ruleRef?: string;
      comment: string;
    }>;
  };
}

interface LivePrStatus {
  pullNumber: number;
  state: string;
  hasComments: boolean;
  issueComments: number;
  inlineComments: number;
  reviewsCount: number;
  latestReviewState: string | null;
}

type Tab = "explorer" | "studio" | "setup";

export default function App() {
  const [tab, setTab] = useState<Tab>("explorer");
  const [index, setIndex] = useState<IndexEntry[]>([]);
  const [selected, setSelected] = useState<ReviewReport | null>(null);
  const [liveStatus, setLiveStatus] = useState<LivePrStatus | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  // Local Studio state
  const [prNumberInput, setPrNumberInput] = useState("1");
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<ReviewReport | null>(null);

  useEffect(() => {
    fetch("./reports/reviews-index.json")
      .then((r) => r.json())
      .then((data: IndexEntry[]) => {
        setIndex(data);
        if (data[0]) {
          return fetch(`./reports/${data[0].reportFile}`)
            .then((res) => res.json())
            .then(setSelected);
        }
      })
      .catch(() => undefined);
  }, []);

  async function fetchLiveStatus(prNumber: number) {
    setLiveLoading(true);
    try {
      const res = await fetch(`http://localhost:4310/api/pr-status?pullNumber=${prNumber}`);
      if (res.ok) {
        setLiveStatus(await res.json());
      } else {
        setLiveStatus(null);
      }
    } catch {
      setLiveStatus(null);
    } finally {
      setLiveLoading(false);
    }
  }

  useEffect(() => {
    if (selected?.pr.number) {
      fetchLiveStatus(selected.pr.number);
    }
  }, [selected?.pr.number]);

  async function loadReport(file: string) {
    const res = await fetch(`./reports/${file}`);
    setSelected(await res.json());
  }

  async function runDryRun(publish: boolean) {
    setDryRunLoading(true);
    setDryRunError(null);
    try {
      const res = await fetch("http://localhost:4310/api/dry-run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pullNumber: Number(prNumberInput), publish }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Dry-run failed");
      setDryRunResult(data);
    } catch (err) {
      setDryRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setDryRunLoading(false);
    }
  }

  return (
    <div className="container">
      <h1>MCP PR Code Review Dashboard</h1>
      <p style={{ color: "#94a3b8", marginBottom: 20 }}>
        GitHub + Google Drive MCP • Free-Tier LLM • GitHub Actions CI
      </p>

      <div className="tabs">
        <button className={`tab ${tab === "explorer" ? "active" : ""}`} onClick={() => setTab("explorer")}>
          PR Review Explorer
        </button>
        <button className={`tab ${tab === "studio" ? "active" : ""}`} onClick={() => setTab("studio")}>
          Drive Studio & Dry-Run
        </button>
        <button className={`tab ${tab === "setup" ? "active" : ""}`} onClick={() => setTab("setup")}>
          Setup Wizard
        </button>
      </div>

      {tab === "explorer" && (
        <div>
          <div className="card">
            <h3>Recent PR Reviews ({index.length})</h3>
            {index.map((item) => (
              <div
                key={item.prNumber}
                onClick={() => loadReport(item.reportFile)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "10px 0",
                  borderBottom: "1px solid #334155",
                  cursor: "pointer",
                }}
              >
                <span>
                  <strong>#{item.prNumber}</strong> {item.title}
                </span>
                <span>
                  <span className={`badge ${item.verdict}`}>{item.verdict}</span>{" "}
                  <small style={{ color: "#94a3b8" }}>({item.findingsCount} findings)</small>
                </span>
              </div>
            ))}
          </div>

          {selected && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3>
                  PR #{selected.pr.number}: {selected.pr.title}
                </h3>
                <span className={`badge ${selected.review.verdict}`}>{selected.review.verdict}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  alignItems: "center",
                  padding: "8px 12px",
                  background: "#0f172a",
                  borderRadius: 8,
                  marginBottom: 10,
                  fontSize: 13,
                }}
              >
                <strong>Live GitHub Status:</strong>
                {liveLoading ? (
                  <span style={{ color: "#94a3b8" }}>Checking...</span>
                ) : liveStatus ? (
                  <>
                    <span className="badge COMMENT">{liveStatus.state.toUpperCase()}</span>
                    <span className={`badge ${liveStatus.hasComments ? "APPROVE" : "warning"}`}>
                      {liveStatus.hasComments ? "Has Comments" : "No Comments Yet"}
                    </span>
                    <span style={{ color: "#cbd5e1" }}>
                      {liveStatus.reviewsCount} reviews • {liveStatus.issueComments} issue comments •{" "}
                      {liveStatus.inlineComments} inline comments
                    </span>
                  </>
                ) : (
                  <span style={{ color: "#94a3b8" }}>Unavailable (start local bridge)</span>
                )}
                <button
                  className="tab"
                  style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 12 }}
                  onClick={() => fetchLiveStatus(selected.pr.number)}
                >
                  Refresh
                </button>
              </div>
              <p style={{ color: "#94a3b8", fontSize: 13 }}>
                Model: {selected.providerUsed}/{selected.modelUsed} • Drive Docs:{" "}
                {selected.driveDocsUsed.map((d) => d.name).join(", ") || "None"}
              </p>
              <p>{selected.review.summary}</p>
              <h4>Inline Findings ({selected.review.inlineComments.length})</h4>
              {selected.review.inlineComments.map((c, i) => (
                <div key={i} style={{ padding: 10, background: "#0f172a", borderRadius: 8, marginBottom: 8 }}>
                  <span className={`badge ${c.severity}`}>{c.severity}</span>{" "}
                  <code>
                    {c.path}:{c.line}
                  </code>
                  <p style={{ margin: "6px 0 0" }}>{c.comment}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "studio" && (
        <div className="card">
          <h3>Local Dry-Run Studio</h3>
          <p style={{ color: "#94a3b8", fontSize: 13 }}>
            Requires <code>npm run dev:bridge</code> running locally on port 4310 with your <code>.env</code>.
          </p>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12 }}>
            <input
              type="number"
              value={prNumberInput}
              onChange={(e) => setPrNumberInput(e.target.value)}
              placeholder="PR #"
            />
            <button className="btn" disabled={dryRunLoading} onClick={() => runDryRun(false)}>
              {dryRunLoading ? "Running..." : "Run Dry-Run"}
            </button>
            <button className="btn" disabled={dryRunLoading} onClick={() => runDryRun(true)}>
              Run & Post to GitHub
            </button>
          </div>
          {dryRunError && <p style={{ color: "#f87171" }}>{dryRunError}</p>}
          {dryRunResult && (
            <pre style={{ background: "#0f172a", padding: 12, borderRadius: 8, overflowX: "auto" }}>
              {JSON.stringify(dryRunResult, null, 2)}
            </pre>
          )}
        </div>
      )}

      {tab === "setup" && (
        <div className="card">
          <h3>GitHub Actions Secrets Checklist</h3>
          <p style={{ color: "#94a3b8" }}>
            Add these secrets under <strong>Settings → Secrets and variables → Actions</strong>:
          </p>
          <pre style={{ background: "#0f172a", padding: 12, borderRadius: 8, overflowX: "auto" }}>
{`gh secret set GEMINI_API_KEY
gh secret set DRIVE_STANDARDS_FOLDER_ID -b "1T0b4-Vyi9GD41Aemisq6MY3Xk3rQ911P"
gh secret set GDRIVE_OAUTH_KEYS < /path/to/gcp-oauth.keys.json
gh secret set GDRIVE_CREDENTIALS < /path/to/credentials.json`}
          </pre>
        </div>
      )}
    </div>
  );
}
