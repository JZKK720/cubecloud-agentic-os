import { useState, useEffect, useRef, useCallback } from "react";
import { Search, X, Download, Trash, Refresh } from "../../assets/icons";
import { AgentMarkdown } from "../../components/AgentMarkdown";
import { useI18n } from "../../components/useI18n";

interface InstalledSkill {
  name: string;
  category: string;
  description: string;
  path: string;
}

interface BundledSkill {
  name: string;
  description: string;
  category: string;
  source: string;
  installed: boolean;
}

interface SkillsProps {
  profile?: string;
}

type Tab = "installed" | "browse";

function Skills({ profile }: SkillsProps): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("installed");
  const [installedSkills, setInstalledSkills] = useState<InstalledSkill[]>([]);
  const [bundledSkills, setBundledSkills] = useState<BundledSkill[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailSkill, setDetailSkill] = useState<InstalledSkill | null>(null);
  const [detailContent, setDetailContent] = useState("");
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [error, setError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const loadInstalled = useCallback(async (): Promise<void> => {
    const list = await window.hermesAPI.listInstalledSkills(profile);
    setInstalledSkills(list);
  }, [profile]);

  const loadBundled = useCallback(async (): Promise<void> => {
    const list = await window.hermesAPI.listBundledSkills();
    setBundledSkills(list);
  }, []);

  const loadAll = useCallback(async (): Promise<void> => {
    setLoading(true);
    await Promise.all([loadInstalled(), loadBundled()]);
    setLoading(false);
  }, [loadInstalled, loadBundled]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleViewDetail(skill: InstalledSkill): Promise<void> {
    setDetailSkill(skill);
    const content = await window.hermesAPI.getSkillContent(skill.path);
    setDetailContent(content);
  }

  async function handleInstall(name: string): Promise<void> {
    setActionInProgress(name);
    setError("");
    const result = await window.hermesAPI.installSkill(name, profile);
    setActionInProgress(null);
    if (result.success) {
      await loadInstalled();
    } else {
      setError(result.error || t("skills.installFailed"));
    }
  }

  async function handleUninstall(name: string): Promise<void> {
    setActionInProgress(name);
    setError("");
    const result = await window.hermesAPI.uninstallSkill(name, profile);
    setActionInProgress(null);
    if (result.success) {
      setDetailSkill(null);
      await loadInstalled();
    } else {
      setError(result.error || t("skills.uninstallFailed"));
    }
  }

  // ── Git URL skill install ────────────────────────────
  // Users can paste a git URL (e.g. https://github.com/obra/superpowers)
  // or owner/repo shorthand. The main process clones, scans with
  // SkillSpector, and copies to the profile skills directory.
  const [gitUrl, setGitUrl] = useState("");
  const [gitInstalling, setGitInstalling] = useState(false);

  async function handleInstallFromGit(): Promise<void> {
    const url = gitUrl.trim();
    if (!url) return;
    setGitInstalling(true);
    setError("");
    try {
      const result = await window.hermesAPI.skillInstallGit(url);
      if (result.success) {
        setGitUrl("");
        await loadInstalled();
      } else {
        setError(result.error || t("skills.installFailed"));
      }
    } catch (err) {
      setError((err as Error).message?.slice(0, 200) || "Git install failed.");
    } finally {
      setGitInstalling(false);
    }
  }

  const installedNames = new Set(
    installedSkills.map((s) => s.name.toLowerCase()),
  );

  // Open the raw SKILL.md for desktop-bundled skills. We resolve the path
  // via listInstalledSkills()'s shape: a flat `<root>/<skill>/SKILL.md`.
  // The desktop bundled source ships under .agents/skills/, so we ask the
  // main process for the absolute path of a desktop-bundled skill and
  // then read its content.
  async function handleViewBundled(skill: BundledSkill): Promise<void> {
    const path = await window.hermesAPI.getDesktopBundledSkillPath(skill.name);
    if (!path) return;
    const content = await window.hermesAPI.getSkillContent(path);
    setDetailSkill({
      name: skill.name,
      category: skill.category,
      description: skill.description,
      path,
    });
    setDetailContent(content);
  }

  function sourceLabel(source: string): string {
    if (source === "bundled-desktop") return t("skills.sourceDesktop");
    if (source === "user-global") return t("skills.sourceUserGlobal");
    if (source === "bundled") return t("skills.sourceHermes");
    return t("skills.sourceRegistry");
  }

  // Filter logic
  const filteredInstalled = installedSkills.filter((s) => {
    if (search) {
      const q = search.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredBundled = bundledSkills.filter((s) => {
    let matches = true;
    if (search) {
      const q = search.toLowerCase();
      matches =
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q);
    }
    if (categoryFilter) {
      matches = matches && s.category === categoryFilter;
    }
    return matches;
  });

  // Get unique categories for filter pills
  const categories = Array.from(
    new Set(bundledSkills.map((s) => s.category)),
  ).sort();

  if (loading) {
    // The header renders during the load, not after it. Previously this branch
    // was a bare centred spinner, so for the ~2s the catalog fetch takes the
    // screen had no <h1> at all and a screen-reader user landed on an
    // unidentified page. The skeleton keeps the layout stable on arrival.
    return (
      <div className="skills-container">
        <div className="skills-header">
          <div>
            <h1 className="skills-title">{t("skills.title")}</h1>
            <p className="skills-subtitle">{t("skills.subtitle")}</p>
          </div>
        </div>
        <div className="skills-loading">
          <div className="loading-spinner" />
        </div>
      </div>
    );
  }

  return (
    <div className="skills-container">
      {/* Detail Panel */}
      {detailSkill && (
        <div
          className="skills-detail-overlay"
          onClick={() => setDetailSkill(null)}
        >
          <div className="skills-detail" onClick={(e) => e.stopPropagation()}>
            <div className="skills-detail-header">
              <div>
                <div className="skills-detail-name">{detailSkill.name}</div>
                <div className="skills-detail-category">
                  {detailSkill.category}
                </div>
              </div>
              <div className="skills-detail-actions">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleUninstall(detailSkill.name)}
                  disabled={actionInProgress === detailSkill.name}
                >
                  {actionInProgress === detailSkill.name ? (
                    t("skills.removing")
                  ) : (
                    <>
                      <Trash size={13} />
                      {t("skills.uninstall")}
                    </>
                  )}
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => setDetailSkill(null)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="skills-detail-content">
              <AgentMarkdown>{detailContent}</AgentMarkdown>
            </div>
          </div>
        </div>
      )}

      <div className="skills-header">
        <div>
          <h1 className="skills-title">{t("skills.title")}</h1>
          <p className="skills-subtitle">{t("skills.subtitle")}</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={loadAll}>
          <Refresh size={14} />
          {t("skills.refresh")}
        </button>
      </div>

      {error && (
        <div className="skills-error">
          {error}
          <button className="btn-ghost" onClick={() => setError("")}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Progressive-disclosure catalog status (P6) */}
      {installedSkills.length > 0 && (
        <div className="skills-catalog-status">
          <span className="skills-catalog-status-dot" />
          <span className="skills-catalog-status-text">
            {installedSkills.length} skills in catalog · full bodies load on
            demand
          </span>
        </div>
      )}

      {/* Tabs */}
      <div className="skills-tabs">
        <button
          className={`skills-tab ${tab === "installed" ? "active" : ""}`}
          onClick={() => setTab("installed")}
        >
          {t("skills.installedTab")} ({installedSkills.length})
        </button>
        <button
          className={`skills-tab ${tab === "browse" ? "active" : ""}`}
          onClick={() => setTab("browse")}
        >
          {t("skills.browseTab")} ({bundledSkills.length})
        </button>
      </div>

      {/* Search */}
      <div className="skills-search">
        <Search size={15} />
        <input
          ref={searchRef}
          className="skills-search-input"
          type="text"
          placeholder={
            tab === "installed"
              ? t("skills.filterInstalled")
              : t("skills.search")
          }
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            className="btn-ghost skills-search-clear"
            onClick={() => {
              setSearch("");
              searchRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Git URL install */}
      <div className="skills-search">
        <input
          className="skills-search-input"
          type="text"
          placeholder="Install from git URL (e.g. owner/repo or https://github.com/...)"
          value={gitUrl}
          onChange={(e) => setGitUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !gitInstalling) handleInstallFromGit();
          }}
          disabled={gitInstalling}
        />
        <button
          className="btn btn-secondary"
          onClick={handleInstallFromGit}
          disabled={gitInstalling || !gitUrl.trim()}
          type="button"
        >
          {gitInstalling ? "Installing…" : "Install from Git"}
        </button>
      </div>

      {/* Category filter pills (browse tab only) */}
      {tab === "browse" && categories.length > 0 && (
        <div className="skills-category-pills">
          <button
            className={`skills-pill ${categoryFilter === null ? "active" : ""}`}
            onClick={() => setCategoryFilter(null)}
          >
            {t("skills.all")}
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              className={`skills-pill ${categoryFilter === cat ? "active" : ""}`}
              onClick={() =>
                setCategoryFilter(categoryFilter === cat ? null : cat)
              }
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {/* Grid */}
      {tab === "installed" ? (
        filteredInstalled.length === 0 ? (
          <div className="skills-empty">
            <p className="skills-empty-text">
              {search
                ? t("skills.noMatchingInstalled")
                : t("skills.noInstalled")}
            </p>
            <p className="skills-empty-hint">
              {search
                ? t("skills.noMatchingHint")
                : t("skills.noInstalledHint")}
            </p>
          </div>
        ) : (
          <div className="skills-grid">
            {filteredInstalled.map((skill) => (
              <button
                key={`${skill.category}/${skill.name}`}
                className="skills-card"
                onClick={() => handleViewDetail(skill)}
              >
                <div className="skills-card-category">{skill.category}</div>
                <div className="skills-card-name">{skill.name}</div>
                {skill.description && (
                  <div className="skills-card-description">
                    {skill.description}
                  </div>
                )}
              </button>
            ))}
          </div>
        )
      ) : filteredBundled.length === 0 ? (
        <div className="skills-empty">
          <p className="skills-empty-text">{t("skills.noBrowseResults")}</p>
          <p className="skills-empty-hint">{t("skills.noBrowseResultsHint")}</p>
        </div>
      ) : (
        <div className="skills-grid">
          {filteredBundled.map((skill) => {
            const isInstalled = installedNames.has(skill.name.toLowerCase());
            const isActioning = actionInProgress === skill.name;
            const isDesktop =
              skill.source === "bundled-desktop" ||
              skill.source === "user-global";
            return (
              <div
                key={`${skill.category}/${skill.name}`}
                className="skills-card"
              >
                <div className="skills-card-category-row">
                  <span className="skills-card-category">{skill.category}</span>
                  <span
                    className={`skills-card-source skills-card-source--${
                      isDesktop ? "desktop" : "hermes"
                    }`}
                    title={sourceLabel(skill.source)}
                  >
                    {sourceLabel(skill.source)}
                  </span>
                </div>
                <div className="skills-card-name">{skill.name}</div>
                {skill.description && (
                  <div className="skills-card-description">
                    {skill.description}
                  </div>
                )}
                <div className="skills-card-footer">
                  {isDesktop ? (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleViewBundled(skill)}
                    >
                      {t("skills.view")}
                    </button>
                  ) : isInstalled ? (
                    <span className="skills-card-installed-badge">
                      {t("skills.installedBadge")}
                    </span>
                  ) : (
                    <button
                      className="btn btn-primary btn-sm skills-card-install-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleInstall(skill.name);
                      }}
                      disabled={isActioning}
                    >
                      {isActioning ? (
                        t("skills.installing")
                      ) : (
                        <>
                          <Download size={13} />
                          {t("skills.install")}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default Skills;
