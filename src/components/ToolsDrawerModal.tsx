import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Plug,
  Puzzle,
  FileText,
  Sparkles,
  Stethoscope,
  RefreshCw,
  Save,
  Check,
  Power,
  AlertCircle,
} from 'lucide-react';
import type { McpServerItem, PluginItem, SlashDiscoveryItem } from '../types';

export type ToolsTab = 'mcp' | 'plugins' | 'memory' | 'skills' | 'doctor';

interface Props {
  initialTab?: ToolsTab;
  cwd: string;
  onInsertSlash: (slashText: string) => void;
  onClose: () => void;
}

export const ToolsDrawerModal: React.FC<Props> = ({
  initialTab = 'mcp',
  cwd,
  onInsertSlash,
  onClose,
}) => {
  const [tab, setTab] = useState<ToolsTab>(initialTab);

  // MCP
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpRaw, setMcpRaw] = useState('');
  const [mcpLoading, setMcpLoading] = useState(false);

  // Plugins
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [togglingPlugin, setTogglingPlugin] = useState<string | null>(null);

  // Memory (CLAUDE.md)
  const [memScope, setMemScope] = useState<'project' | 'global'>(cwd ? 'project' : 'global');
  const [globalPath, setGlobalPath] = useState('');
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [globalContent, setGlobalContent] = useState('');
  const [projectContent, setProjectContent] = useState('');
  const [memLoading, setMemLoading] = useState(false);
  const [memSaving, setMemSaving] = useState(false);
  const [memSaved, setMemSaved] = useState(false);
  const [memError, setMemError] = useState<string | null>(null);

  // Skills & Commands
  const [slashItems, setSlashItems] = useState<SlashDiscoveryItem[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);

  // Doctor
  const [doctorOut, setDoctorOut] = useState('');
  const [doctorLoading, setDoctorLoading] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadMcp = useCallback(async () => {
    setMcpLoading(true);
    try {
      const res = await fetch('/api/claude/mcp');
      if (res.ok) {
        const data = (await res.json()) as { servers: McpServerItem[]; raw: string };
        setMcpServers(data.servers);
        setMcpRaw(data.raw);
      }
    } finally {
      setMcpLoading(false);
    }
  }, []);

  const loadPlugins = useCallback(async () => {
    setPluginsLoading(true);
    try {
      const res = await fetch('/api/claude/plugins');
      if (res.ok) {
        const data = (await res.json()) as { plugins: PluginItem[] };
        setPlugins(data.plugins);
      }
    } finally {
      setPluginsLoading(false);
    }
  }, []);

  const loadMemory = useCallback(async () => {
    setMemLoading(true);
    setMemError(null);
    try {
      const q = cwd ? `?cwd=${encodeURIComponent(cwd)}` : '';
      const res = await fetch(`/api/workspace/claude-md${q}`);
      if (res.ok) {
        const data = (await res.json()) as {
          globalPath: string;
          globalContent: string;
          projectPath: string | null;
          projectContent: string;
        };
        setGlobalPath(data.globalPath);
        setGlobalContent(data.globalContent);
        setProjectPath(data.projectPath);
        setProjectContent(data.projectContent);
      }
    } finally {
      setMemLoading(false);
    }
  }, [cwd]);

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const q = cwd ? `?cwd=${encodeURIComponent(cwd)}` : '';
      const res = await fetch(`/api/workspace/slash-items${q}`);
      if (res.ok) {
        const data = (await res.json()) as { items: SlashDiscoveryItem[] };
        setSlashItems(data.items);
      }
    } finally {
      setSkillsLoading(false);
    }
  }, [cwd]);

  const loadDoctor = useCallback(async () => {
    setDoctorLoading(true);
    try {
      const q = cwd ? `?cwd=${encodeURIComponent(cwd)}` : '';
      const res = await fetch(`/api/claude/doctor${q}`);
      if (res.ok) {
        const data = (await res.json()) as { output: string };
        setDoctorOut(data.output);
      }
    } finally {
      setDoctorLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    if (tab === 'mcp') loadMcp();
    else if (tab === 'plugins') loadPlugins();
    else if (tab === 'memory') loadMemory();
    else if (tab === 'skills') loadSkills();
    else if (tab === 'doctor') loadDoctor();
  }, [tab, loadMcp, loadPlugins, loadMemory, loadSkills, loadDoctor]);

  const handleTogglePlugin = async (plugin: PluginItem) => {
    setTogglingPlugin(plugin.id);
    try {
      const res = await fetch('/api/claude/plugins/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: plugin.id,
          enable: !plugin.enabled,
          cwd: cwd || undefined,
        }),
      });
      if (res.ok) {
        await loadPlugins();
      }
    } finally {
      setTogglingPlugin(null);
    }
  };

  const handleSaveMemory = async () => {
    setMemSaving(true);
    setMemError(null);
    setMemSaved(false);
    try {
      const content = memScope === 'global' ? globalContent : projectContent;
      const res = await fetch('/api/workspace/claude-md', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: memScope,
          cwd: cwd || undefined,
          content,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        setMemError(err.error || 'Kaydedilemedi');
        return;
      }
      setMemSaved(true);
      setTimeout(() => setMemSaved(false), 1800);
    } finally {
      setMemSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Claude Code Araçları & Ayarlar</h3>
          <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="drawer-tabs">
          <button
            type="button"
            className={`drawer-tab ${tab === 'mcp' ? 'active' : ''}`}
            onClick={() => setTab('mcp')}
          >
            <Plug size={14} />
            <span>MCP</span>
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'plugins' ? 'active' : ''}`}
            onClick={() => setTab('plugins')}
          >
            <Puzzle size={14} />
            <span>Eklentiler</span>
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'memory' ? 'active' : ''}`}
            onClick={() => setTab('memory')}
          >
            <FileText size={14} />
            <span>CLAUDE.md</span>
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'skills' ? 'active' : ''}`}
            onClick={() => setTab('skills')}
          >
            <Sparkles size={14} />
            <span>Skills & Agents</span>
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'doctor' ? 'active' : ''}`}
            onClick={() => setTab('doctor')}
          >
            <Stethoscope size={14} />
            <span>Doctor</span>
          </button>
        </div>

        <div className="drawer-body">
          {tab === 'mcp' && (
            <div className="drawer-section">
              <div className="drawer-section-head">
                <span>Bağlı MCP Sunucuları</span>
                <button type="button" className="btn-secondary btn-sm" onClick={loadMcp} disabled={mcpLoading}>
                  <RefreshCw size={12} className={mcpLoading ? 'spin' : ''} />
                  <span>Yenile</span>
                </button>
              </div>
              {mcpLoading ? (
                <div className="dir-empty">MCP sunucuları kontrol ediliyor...</div>
              ) : mcpServers.length > 0 ? (
                <div className="drawer-list">
                  {mcpServers.map((s) => (
                    <div key={s.name} className="drawer-item-card">
                      <div className="drawer-item-top">
                        <strong>{s.name}</strong>
                        <span className={`status-pill ${s.connected ? 'ok' : 'warn'}`}>
                          {s.status}
                        </span>
                      </div>
                      <div className="drawer-item-sub">{s.target}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="tool-pre">{mcpRaw || 'Kayıtlı MCP sunucusu bulunamadı.'}</pre>
              )}
            </div>
          )}

          {tab === 'plugins' && (
            <div className="drawer-section">
              <div className="drawer-section-head">
                <span>Yüklü Eklentiler</span>
                <button type="button" className="btn-secondary btn-sm" onClick={loadPlugins} disabled={pluginsLoading}>
                  <RefreshCw size={12} className={pluginsLoading ? 'spin' : ''} />
                  <span>Yenile</span>
                </button>
              </div>
              {pluginsLoading ? (
                <div className="dir-empty">Eklentiler yükleniyor...</div>
              ) : plugins.length === 0 ? (
                <div className="dir-empty">Yüklü eklenti bulunamadı.</div>
              ) : (
                <div className="drawer-list">
                  {plugins.map((p) => (
                    <div key={p.id} className="drawer-item-card">
                      <div className="drawer-item-top">
                        <div>
                          <strong>{p.id}</strong>
                          <span className="drawer-badge">v{p.version || '?'}</span>
                          <span className="drawer-badge">{p.scope}</span>
                        </div>
                        <button
                          type="button"
                          className={`btn-sm ${p.enabled ? 'btn-secondary' : 'btn-primary'}`}
                          onClick={() => handleTogglePlugin(p)}
                          disabled={togglingPlugin === p.id}
                        >
                          <Power size={12} />
                          <span>
                            {togglingPlugin === p.id
                              ? 'İşleniyor...'
                              : p.enabled
                                ? 'Devre Dışı Bırak'
                                : 'Etkinleştir'}
                          </span>
                        </button>
                      </div>
                      {p.note && <div className="drawer-item-sub">{p.note}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'memory' && (
            <div className="drawer-section">
              <div className="drawer-section-head">
                <div className="group-toggle" style={{ maxWidth: 260 }}>
                  <button
                    type="button"
                    className={`group-toggle-btn ${memScope === 'project' ? 'active' : ''}`}
                    onClick={() => setMemScope('project')}
                    disabled={!projectPath}
                  >
                    Proje CLAUDE.md
                  </button>
                  <button
                    type="button"
                    className={`group-toggle-btn ${memScope === 'global' ? 'active' : ''}`}
                    onClick={() => setMemScope('global')}
                  >
                    Genel ~/.claude
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={handleSaveMemory}
                  disabled={memSaving || memLoading || (memScope === 'project' && !projectPath)}
                >
                  {memSaved ? <Check size={13} /> : <Save size={13} />}
                  <span>{memSaved ? 'Kaydedildi' : memSaving ? 'Kaydediliyor...' : 'Kaydet'}</span>
                </button>
              </div>
              <div className="drawer-item-sub">
                Dosya: {memScope === 'global' ? globalPath : projectPath || 'Proje seçilmedi'}
              </div>
              {memError && (
                <div className="dir-empty dir-error">
                  <AlertCircle size={14} />
                  <span>{memError}</span>
                </div>
              )}
              {memLoading ? (
                <div className="dir-empty">Yükleniyor...</div>
              ) : (
                <textarea
                  className="memory-editor"
                  value={memScope === 'global' ? globalContent : projectContent}
                  onChange={(e) =>
                    memScope === 'global'
                      ? setGlobalContent(e.target.value)
                      : setProjectContent(e.target.value)
                  }
                  placeholder="# Claude Code Talimatları (CLAUDE.md)..."
                />
              )}
            </div>
          )}

          {tab === 'skills' && (
            <div className="drawer-section">
              <div className="drawer-section-head">
                <span>Keşfedilen Skills, Komutlar ve Subagentler ({slashItems.length})</span>
                <button type="button" className="btn-secondary btn-sm" onClick={loadSkills} disabled={skillsLoading}>
                  <RefreshCw size={12} className={skillsLoading ? 'spin' : ''} />
                  <span>Yenile</span>
                </button>
              </div>
              {skillsLoading ? (
                <div className="dir-empty">Taranıyor...</div>
              ) : slashItems.length === 0 ? (
                <div className="dir-empty">Özel skill, komut veya agent bulunamadı.</div>
              ) : (
                <div className="drawer-list">
                  {slashItems.map((item) => (
                    <div key={`${item.kind}-${item.source}-${item.name}`} className="drawer-item-card">
                      <div className="drawer-item-top">
                        <div>
                          <code>/{item.name}</code>
                          <span className="drawer-badge">{item.kind}</span>
                          <span className="drawer-badge">{item.source === 'project' ? 'proje' : 'genel'}</span>
                        </div>
                        {item.kind !== 'agent' && (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              onInsertSlash(`/${item.name} `);
                              onClose();
                            }}
                          >
                            Prompta Ekle
                          </button>
                        )}
                      </div>
                      <div className="drawer-item-sub">{item.description}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'doctor' && (
            <div className="drawer-section">
              <div className="drawer-section-head">
                <span>Claude Code Kurulum Tanılama (`claude doctor`)</span>
                <button type="button" className="btn-secondary btn-sm" onClick={loadDoctor} disabled={doctorLoading}>
                  <RefreshCw size={12} className={doctorLoading ? 'spin' : ''} />
                  <span>Tekrar Çalıştır</span>
                </button>
              </div>
              {doctorLoading ? (
                <div className="dir-empty">Tanılama çalışıyor...</div>
              ) : (
                <pre className="tool-pre" style={{ maxHeight: 360 }}>{doctorOut}</pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
