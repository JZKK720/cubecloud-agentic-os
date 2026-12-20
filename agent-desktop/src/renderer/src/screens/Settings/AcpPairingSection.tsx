import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";

interface AcpAgent {
  name: string;
  command: string;
}

interface AcpPairingSectionProps {
  profile?: string;
}

/**
 * ACP pairing editor.
 *
 * Two lists feed the `acp` runtime lane:
 *   - desktop-owned `<HERMES_HOME>/config.yaml` `acp.agents` — editable here;
 *   - cubecloud-agent `~/.cubecloud/config.yaml` `acp.agents` — shown read-only,
 *     because the coordination matrix §3.1 single-writer rule says the console
 *     never modifies the workspace's config.yaml (a CI guard enforces it).
 */
export default function AcpPairingSection({
  profile,
}: AcpPairingSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [desktop, setDesktop] = useState<AcpAgent[]>([]);
  const [cubecloud, setCubecloud] = useState<AcpAgent[]>([]);
  const [newName, setNewName] = useState("");
  const [newCommand, setNewCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const api = window.hermesAPI as unknown as {
        listAcpAgents?: (profile?: string) => Promise<{
          desktop: AcpAgent[];
          cubecloud: AcpAgent[];
        }>;
      };
      const res = await api.listAcpAgents?.(profile);
      setDesktop(res?.desktop ?? []);
      setCubecloud(res?.cubecloud ?? []);
    } catch (err) {
      setError((err as Error).message ?? "load failed");
    }
  }, [profile]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (agents: AcpAgent[]): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        const api = window.hermesAPI as unknown as {
          saveAcpAgents?: (
            agents: AcpAgent[],
            profile?: string,
          ) => Promise<{ ok: boolean; error?: string }>;
        };
        const res = await api.saveAcpAgents?.(agents, profile);
        if (res && !res.ok) {
          setError(res.error ?? "save failed");
        } else {
          await load();
        }
      } catch (err) {
        setError((err as Error).message ?? "save failed");
      } finally {
        setBusy(false);
      }
    },
    [load, profile],
  );

  async function handleAdd(): Promise<void> {
    const name = newName.trim();
    const command = newCommand.trim();
    if (!name || !command) return;
    await save([...desktop, { name, command }]);
    setNewName("");
    setNewCommand("");
  }

  async function handleRemove(name: string): Promise<void> {
    await save(desktop.filter((a) => a.name !== name));
  }

  return (
    <div className="settings-section" data-testid="acp-pairing-section">
      <div className="settings-section-title">
        {t("settings.acpPairing.title")}
      </div>
      <div className="settings-field-hint settings-field-hint--spaced-md">
        {t("settings.acpPairing.hint")}
      </div>

      <ul className="settings-acp-list">
        {desktop.map((a) => (
          <li key={a.name} className="settings-acp-row">
            <span className="settings-acp-name">{a.name}</span>
            <code className="settings-acp-command">{a.command}</code>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void handleRemove(a.name)}
            >
              {t("settings.acpPairing.remove")}
            </button>
          </li>
        ))}
      </ul>

      <div className="settings-acp-add">
        <input
          className="input"
          placeholder={t("settings.acpPairing.namePlaceholder")}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <input
          className="input"
          placeholder={t("settings.acpPairing.commandPlaceholder")}
          value={newCommand}
          onChange={(e) => setNewCommand(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || !newName.trim() || !newCommand.trim()}
          onClick={() => void handleAdd()}
        >
          {t("settings.acpPairing.add")}
        </button>
      </div>

      {cubecloud.length > 0 && (
        <div className="settings-acp-readonly">
          <div className="settings-field-hint">
            {t("settings.acpPairing.cubecloudReadOnly")}
          </div>
          <ul className="settings-acp-list">
            {cubecloud.map((a) => (
              <li key={`cc:${a.name}`} className="settings-acp-row">
                <span className="settings-acp-name">{a.name}</span>
                <code className="settings-acp-command">{a.command}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <div className="settings-field-hint settings-field-hint--warning">
          {error}
        </div>
      )}
    </div>
  );
}
