import React, { useState } from 'react';
import App from './App';
import { activateOfflineMode, deactivateOfflineMode } from './supabaseClient';
import { parseBackupArchive } from './BackupCenter';

const unpack = rows => (rows || []).map(row => ({ ...(row?.data || {}), id: row?.data?.id || row?.id }));
const setLocal = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* armazenamento local pode estar indisponível */ }
};

function prepareLocalSession(tables) {
  const users = unpack(tables.pp_users).map(user => ({ ...user, mustChangePassword: false }));
  const passages = unpack(tables.pp_passages);
  const messages = unpack(tables.pp_messages);
  const notices = unpack(tables.pp_notices);
  const sections = unpack(tables.pp_config_sections);
  const questions = unpack(tables.pp_config_questions);
  const appState = (tables.app_state || []).find(row => String(row.id) === '1');

  setLocal('pp_users_v2', users);
  setLocal('pp_records_v2', passages);
  setLocal('pp_messages_v1', messages);
  setLocal('pp_notices_v1', notices);
  setLocal('pp_sections_v2', sections);
  setLocal('pp_questions_v2', questions);
  setLocal('pp_loss_book_v1', appState?.payload || {});
  setLocal('pp_audit_v1', tables.pp_audit_events || []);
  const dismissals = Object.fromEntries((tables.pp_alert_dismissals || []).map(row => [row.user_id, row.dismissed_keys || []]));
  setLocal('pp_alert_dismissals_v1', dismissals);
  try {
    sessionStorage.setItem('pp_session_v2', JSON.stringify({
      userId: 'u-admin',
      at: new Date().toISOString(),
      unit: 'surgery'
    }));
  } catch { /* a sessão é temporária e pode não ser persistida em file:// */ }
}

export default function OfflineViewer() {
  const [archive, setArchive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [appKey, setAppKey] = useState(0);

  const openBackup = async file => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const parsed = await parseBackupArchive(file);
      prepareLocalSession(parsed.tables);
      activateOfflineMode(parsed.tables, parsed.storageFiles, parsed.manifest);
      setArchive(parsed);
      setAppKey(value => value + 1);
    } catch (err) {
      if (!archive) deactivateOfflineMode();
      setError(err?.message || 'Não foi possível abrir este backup.');
    } finally {
      setBusy(false);
    }
  };

  const closeBackup = () => {
    deactivateOfflineMode();
    try {
      ['pp_users_v2','pp_records_v2','pp_messages_v1','pp_notices_v1','pp_sections_v2','pp_questions_v2','pp_loss_book_v1','pp_audit_v1','pp_alert_dismissals_v1'].forEach(key => localStorage.removeItem(key));
      sessionStorage.removeItem('pp_session_v2');
    } catch { /* nada a persistir ao encerrar a consulta */ }
    setArchive(null);
    setError('');
  };

  if (!archive) {
    return <main className="offline-start">
      <span className="offline-integrity">WITAFARMA · VISUALIZADOR OFFLINE</span>
      <h1>Consultar um backup</h1>
      <p>Selecione um arquivo ZIP gerado pelo WITAFARMA de produção. O arquivo será validado e aberto nas telas normais do sistema, com navegação pelos módulos.</p>
      <p><b>Sem usuário, sem senha e sem conexão com o Supabase.</b> Os dados ficam somente nesta sessão do navegador. Nada será enviado ou restaurado na produção.</p>
      <label className="file-picker">
        <b>{busy ? 'Validando backup…' : 'Escolher arquivo de backup (.zip)'}</b>
        <input type="file" accept=".zip,application/zip" disabled={busy} onChange={event => openBackup(event.target.files?.[0])} style={{ display: 'block', marginTop: 12 }} />
      </label>
      {error && <div className="offline-error" role="alert">{error}</div>}
      <small>Para consultar outro mês, encerre a consulta atual e selecione outro ZIP.</small>
    </main>;
  }

  return <div className="offline-frame">
    <header className="offline-toolbar">
      <div>
        <strong>WITAFARMA OFFLINE · CONSULTA HISTÓRICA</strong>
        <small>{archive.fileName} · Backup de {new Date(archive.manifest.createdAt).toLocaleString('pt-BR')} · {archive.manifest.totalRows.toLocaleString('pt-BR')} registros</small>
      </div>
      <div className="offline-toolbar-actions">
        <button type="button" onClick={() => { closeBackup(); }}>Fechar consulta</button>
        <label><button type="button" onClick={() => document.getElementById('offline-replace-backup')?.click()}>Carregar outro backup</button></label>
        <input id="offline-replace-backup" type="file" accept=".zip,application/zip" style={{ display: 'none' }} onChange={event => openBackup(event.target.files?.[0])} />
      </div>
    </header>
    <div className="offline-readonly-banner">
      <b>Somente visualização:</b> os dados deste arquivo não são alterados e nenhuma operação é enviada ao WITAFARMA de produção. Alguns botões de gravação podem estar indisponíveis neste modo.
    </div>
    <App key={appKey} />
  </div>;
}
