import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Users,
  Plus,
  Check,
  LogIn,
  LogOut,
  Trash2,
  RefreshCw,
  ArrowRightLeft,
  ShieldAlert,
  Copy,
} from 'lucide-react';
import type { ClaudeAccountInfo } from '../types';

interface Props {
  activeSessionId: string | null;
  activeProjectDirName?: string;
  onAccountsChanged: () => void;
  onClose: () => void;
}

export const AccountsModal: React.FC<Props> = ({
  activeSessionId,
  activeProjectDirName,
  onAccountsChanged,
  onClose,
}) => {
  const [accounts, setAccounts] = useState<ClaudeAccountInfo[]>([]);
  const [activeAccountId, setActiveAccountId] = useState('default');
  const [autoFailover, setAutoFailover] = useState(true);
  const [loading, setLoading] = useState(true);

  const [newName, setNewName] = useState('');
  const [copySettings, setCopySettings] = useState(true);
  const [creating, setCreating] = useState(false);

  const [loginHintCmd, setLoginHintCmd] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const [syncFrom, setSyncFrom] = useState('default');
  const [syncTo, setSyncTo] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/accounts');
      if (res.ok) {
        const data = (await res.json()) as {
          activeAccountId: string;
          autoFailover: boolean;
          accounts: ClaudeAccountInfo[];
        };
        setAccounts(data.accounts);
        setActiveAccountId(data.activeAccountId);
        setAutoFailover(data.autoFailover);
        if (data.accounts.length >= 2) {
          setSyncFrom((prev) =>
            data.accounts.some((a) => a.id === prev) ? prev : data.accounts[0].id
          );
          setSyncTo((prev) =>
            prev && data.accounts.some((a) => a.id === prev)
              ? prev
              : data.accounts[1].id
          );
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const handleActivate = async (id: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await fetch(`/api/accounts/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
    });
    if (res.ok) {
      if (activeSessionId) {
        await fetch('/api/accounts/sync-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: activeSessionId,
            projectDirName: activeProjectDirName,
            targetAccountId: id,
          }),
        }).catch(() => {});
        setStatusMsg('Aktif hesap değiştirildi ve açık oturumun geçmişi yeni hesaba aktarıldı.');
      } else {
        setStatusMsg('Aktif hesap değiştirildi.');
      }
      await loadAccounts();
      onAccountsChanged();
    }
  };

  const handleToggleFailover = async () => {
    const next = !autoFailover;
    setAutoFailover(next);
    await fetch('/api/accounts/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoFailover: next }),
    });
    onAccountsChanged();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.trim(), copySettings }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Hesap oluşturulamadı.');
        return;
      }
      setNewName('');
      setStatusMsg('Yeni hesap profili oluşturuldu. Şimdi "Giriş Yap" ile ikinci Claude hesabınızı bağlayın.');
      await loadAccounts();
      onAccountsChanged();
    } finally {
      setCreating(false);
    }
  };

  const handleLogin = async (id: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await fetch(`/api/accounts/${encodeURIComponent(id)}/login`, {
      method: 'POST',
    });
    const data = (await res.json()) as { command?: string; error?: string };
    if (!res.ok) {
      setErrorMsg(data.error || 'Giriş başlatılamadı.');
      return;
    }
    if (data.command) setLoginHintCmd(data.command);
    setStatusMsg(
      'Tarayıcıda Claude giriş sayfası açıldı. Girişi tamamladıktan sonra "Yenile" butonuna tıklayın.'
    );
  };

  const handleLogout = async (id: string) => {
    await fetch(`/api/accounts/${encodeURIComponent(id)}/logout`, { method: 'POST' });
    await loadAccounts();
    onAccountsChanged();
  };

  const handleDelete = async (acc: ClaudeAccountInfo) => {
    if (!window.confirm(`"${acc.name}" hesabını silmek istiyor musunuz?`)) return;
    await fetch(`/api/accounts/${encodeURIComponent(acc.id)}`, { method: 'DELETE' });
    await loadAccounts();
    onAccountsChanged();
  };

  const handleSyncAll = async () => {
    if (!syncFrom || !syncTo || syncFrom === syncTo || syncing) return;
    setSyncing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/accounts/sync-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceAccountId: syncFrom, targetAccountId: syncTo }),
      });
      const data = (await res.json()) as { copiedCount?: number; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Geçmiş aktarılamadı.');
        return;
      }
      setStatusMsg(`${data.copiedCount ?? 0} oturum geçmişi hedef hesaba aktarıldı.`);
      onAccountsChanged();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="git-modal-title">
            <Users size={16} />
            <h3>Claude Hesapları & Limit Geçişi</h3>
          </div>
          <div className="git-modal-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={loadAccounts}
              disabled={loading}
            >
              <RefreshCw size={12} className={loading ? 'spin' : ''} />
              <span>Yenile</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          <div className="failover-banner">
            <label className="failover-toggle-row">
              <input
                type="checkbox"
                checked={autoFailover}
                onChange={handleToggleFailover}
              />
              <div>
                <strong>Otomatik Limit Geçişi (Auto-Failover)</strong>
                <div className="drawer-item-sub">
                  Aktif hesabın limiti dolduğunda oturum geçmişini sıradaki bağlı hesaba aktarır ve sohbeti kesintisiz sürdürür.
                </div>
              </div>
            </label>
          </div>

          {statusMsg && <div className="account-notice ok">{statusMsg}</div>}
          {errorMsg && <div className="account-notice err">{errorMsg}</div>}

          {loginHintCmd && (
            <div className="account-cmd-hint">
              <span>Tarayıcı açılmazsa terminalde çalıştırın:</span>
              <code>{loginHintCmd}</code>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(loginHintCmd);
                  setCopiedCmd(true);
                  setTimeout(() => setCopiedCmd(false), 1600);
                }}
              >
                {copiedCmd ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedCmd ? 'Kopyalandı' : 'Kopyala'}</span>
              </button>
            </div>
          )}

          <div className="drawer-section">
            <div className="drawer-section-head">
              <span>Kayıtlı Hesaplar ({accounts.length})</span>
            </div>

            {loading ? (
              <div className="dir-empty">Hesap durumları kontrol ediliyor...</div>
            ) : (
              <div className="drawer-list">
                {accounts.map((acc) => {
                  const isActive = acc.id === activeAccountId;
                  return (
                    <div
                      key={acc.id}
                      className={`drawer-item-card account-card ${isActive ? 'active-account' : ''}`}
                    >
                      <div className="drawer-item-top">
                        <div>
                          <strong>{acc.name}</strong>
                          {isActive && <span className="status-pill ok">Aktif</span>}
                          {acc.auth.subscriptionType && (
                            <span className="drawer-badge">{acc.auth.subscriptionType}</span>
                          )}
                          <span className={`status-pill ${acc.auth.loggedIn ? 'ok' : 'warn'}`}>
                            {acc.auth.loggedIn ? 'Bağlı' : 'Giriş Yapılmamış'}
                          </span>
                        </div>
                        <div className="account-actions">
                          {!isActive && (
                            <button
                              type="button"
                              className="btn-primary btn-sm"
                              onClick={() => handleActivate(acc.id)}
                            >
                              <Check size={12} />
                              <span>Aktif Yap</span>
                            </button>
                          )}
                          {acc.auth.loggedIn ? (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() => handleLogout(acc.id)}
                              title="Bu hesaptan çıkış yap"
                            >
                              <LogOut size={12} />
                              <span>Çıkış</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-primary btn-sm"
                              onClick={() => handleLogin(acc.id)}
                            >
                              <LogIn size={12} />
                              <span>Giriş Yap</span>
                            </button>
                          )}
                          {!acc.isDefault && (
                            <button
                              type="button"
                              className="icon-btn-xs danger"
                              onClick={() => handleDelete(acc)}
                              title="Hesabı sil"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="drawer-item-sub">
                        {acc.auth.email ? `${acc.auth.email} • ` : ''}
                        {acc.configDir}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form className="account-create-box" onSubmit={handleCreate}>
            <div className="drawer-section-head">
              <span>İkinci / Yeni Hesap Ekle</span>
            </div>
            <div className="account-create-row">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Örn: Hesap 2 (Yedek) veya İş Hesabı..."
              />
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={!newName.trim() || creating}
              >
                <Plus size={13} />
                <span>{creating ? 'Ekleniyor...' : 'Hesap Ekle'}</span>
              </button>
            </div>
            <label className="adv-checkbox" style={{ border: 'none', padding: '2px 0', background: 'transparent' }}>
              <input
                type="checkbox"
                checked={copySettings}
                onChange={(e) => setCopySettings(e.target.checked)}
              />
              <span>Ayarları, MCP'leri, Skills ve CLAUDE.md'yi ana hesaptan kopyala</span>
            </label>
          </form>

          {accounts.length >= 2 && (
            <div className="account-sync-box">
              <div className="drawer-section-head">
                <span>Tüm Sohbet Geçmişini Hesaplar Arasında Aktar</span>
              </div>
              <div className="account-sync-row">
                <select value={syncFrom} onChange={(e) => setSyncFrom(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      Kaynak: {a.name}
                    </option>
                  ))}
                </select>
                <ArrowRightLeft size={14} className="text-muted" />
                <select value={syncTo} onChange={(e) => setSyncTo(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      Hedef: {a.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={handleSyncAll}
                  disabled={syncing || !syncFrom || !syncTo || syncFrom === syncTo}
                >
                  <RefreshCw size={12} className={syncing ? 'spin' : ''} />
                  <span>{syncing ? 'Aktarılıyor...' : 'Geçmişi Aktar'}</span>
                </button>
              </div>
              <div className="drawer-item-sub">
                <ShieldAlert size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Not: Açık bir sohbete devam ederken hesap değiştirdiğinizde veya limit dolduğunda ilgili oturumun geçmişi otomatik olarak hedef hesaba kopyalanır.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
