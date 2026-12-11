import React, { useMemo, useState } from 'react';
import { supabase } from './supabaseClient';

const TABLES = [
  'app_state',
  'medications',
  'pp_alert_dismissals',
  'pp_audit_events',
  'pp_config_questions',
  'pp_config_sections',
  'pp_messages',
  'pp_monthly_stock_audit',
  'pp_monthly_stock_employees',
  'pp_monthly_stock_items',
  'pp_monthly_stock_periods',
  'pp_monthly_stock_rotation',
  'pp_notices',
  'pp_passages',
  'pp_pharmacy_audit_state',
  'pp_users',
  'validity_alert_dismissals',
  'validity_alert_settings',
  'validity_lots',
  'validity_movements',
  'witafarma_report_branding'
];

const MODULES = [
  { id: 'handover', label: 'Passagem de Plantão', tables: ['pp_passages', 'pp_messages', 'pp_notices', 'pp_users', 'pp_config_sections', 'pp_config_questions', 'pp_audit_events', 'pp_alert_dismissals'] },
  { id: 'losses', label: 'Caderno de Perdas', tables: ['app_state', 'medications'] },
  { id: 'audit', label: 'Auditoria Farmacêutica', tables: ['pp_pharmacy_audit_state'] },
  { id: 'validity', label: 'Gestão de Validade', tables: ['validity_lots', 'validity_movements', 'validity_alert_settings', 'validity_alert_dismissals'] },
  { id: 'stock', label: 'Conferência de Estoque', tables: ['pp_monthly_stock_audit', 'pp_monthly_stock_employees', 'pp_monthly_stock_items', 'pp_monthly_stock_periods', 'pp_monthly_stock_rotation'] },
  { id: 'general', label: 'Dados gerais e configurações', tables: ['witafarma_report_branding'] }
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PRIMARY_ORDER = {
  pp_alert_dismissals: ['user_id'],
  validity_alert_dismissals: ['user_id', 'lot_id']
};
const SENSITIVE_KEY = /^(password|passwd|senha|password_hash|passwordhash|access_token|refresh_token|token|secret|service_role_key|api_secret)$/i;

function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !SENSITIVE_KEY.test(key))
    .map(([key, child]) => [key, redactSecrets(child)]));
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (-(crc & 1) & 0xedb88320);
  }
  return (crc ^ -1) >>> 0;
}

function dosDateTime(date = new Date()) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}

function makeZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const stamp = dosDateTime();
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.bytes;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, stamp.time, true);
    lv.setUint16(12, stamp.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, stamp.time, true);
    cv.setUint16(14, stamp.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('');
}

async function readAllRows(table) {
  const pageSize = 1000;
  const rows = [];
  const orderFields = PRIMARY_ORDER[table] || ['id'];
  let expectedCount = null;
  for (let start = 0; ; start += pageSize) {
    let query = supabase.from(table).select('*', { count: start === 0 ? 'exact' : undefined });
    for (const field of orderFields) query = query.order(field, { ascending: true });
    const { data, error, count } = await query.range(start, start + pageSize - 1);
    if (error) throw new Error(table + ': ' + error.message);
    if (start === 0 && Number.isInteger(count)) expectedCount = count;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) {
      if (expectedCount !== null && rows.length !== expectedCount) {
        throw new Error(table + ': esperados ' + expectedCount + ' registros, lidos ' + rows.length + '.');
      }
      break;
    }
  }
  return rows;
}

function parseStoredZip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const files = {};
  let offset = 0;
  while (offset + 4 <= view.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    if (method !== 0) throw new Error('O ZIP usa um método de compressão não suportado por esta versão.');
    const nameStart = offset + 30;
    const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;
    files[name] = bytes.slice(dataStart, dataStart + compressedSize);
    offset = dataStart + compressedSize;
  }
  if (!Object.keys(files).length) throw new Error('Não foi encontrado conteúdo ZIP compatível.');
  return files;
}

function Panel({ children }) {
  return <section style={{ background: 'var(--panel, #fff)', border: '1px solid var(--border, #dbe3ec)', borderRadius: 14, padding: 20, marginBottom: 18 }}>{children}</section>;
}

export default function BackupCenter({ currentUser }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [archive, setArchive] = useState(null);
  const [tableName, setTableName] = useState('');
  const [moduleId, setModuleId] = useState('handover');
  const [filter, setFilter] = useState('');
  const [verified, setVerified] = useState(false);

  const isAdmin = currentUser?.role === 'admin';
  const selectedModule = MODULES.find(item => item.id === moduleId) || MODULES[0];
  const moduleTables = selectedModule.tables.filter(name => archive?.tables?.[name]);
  const selectedRows = archive?.tables?.[tableName] || [];
  const filteredRows = useMemo(() => {
    if (!filter.trim()) return selectedRows;
    const term = filter.toLocaleLowerCase('pt-BR');
    return selectedRows.filter(row => JSON.stringify(row).toLocaleLowerCase('pt-BR').includes(term));
  }, [selectedRows, filter]);

  if (!isAdmin) return <Panel><h2>Acesso restrito</h2><p>Este recurso está disponível somente para o administrador do WITAFARMA.</p></Panel>;

  const createBackup = async () => {
    setBusy(true); setError(''); setStatus('Lendo tabelas do WITAFARMA…');
    try {
      const files = [];
      const inventory = [];
      const startedAt = new Date().toISOString();
      for (let index = 0; index < TABLES.length; index++) {
        const table = TABLES[index];
        setStatus('Exportando ' + table + ' (' + (index + 1) + '/' + TABLES.length + ')…');
        const rows = await readAllRows(table);
        const safeRows = redactSecrets(rows);
        const bytes = encoder.encode(JSON.stringify(safeRows, null, 2));
        const fileName = 'dados/' + table + '.json';
        files.push({ name: fileName, bytes });
        inventory.push({ table, rowCount: rows.length, exportedCount: safeRows.length, file: fileName, sha256: await sha256(bytes) });
      }
      const manifest = {
        format: 'WITAFARMA_BACKUP',
        formatVersion: 1,
        createdAt: startedAt,
        finishedAt: new Date().toISOString(),
        createdBy: { id: currentUser.id, name: currentUser.name, role: currentUser.role },
        database: 'Supabase',
        tableCount: inventory.length,
        totalRows: inventory.reduce((sum, item) => sum + item.rowCount, 0),
        redaction: 'Campos de credenciais e segredos foram removidos recursivamente.',
        compression: 'ZIP STORE; arquivos JSON UTF-8.',
        tables: inventory
      };
      files.push({ name: 'manifesto.json', bytes: encoder.encode(JSON.stringify(manifest, null, 2)) });
      const blob = makeZip(files);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'WITAFARMA-backup-' + stamp + '.zip';
      document.body.appendChild(link); link.click(); link.remove();
      URL.revokeObjectURL(url);
      setStatus('Backup gerado: ' + inventory.length + ' tabelas e ' + manifest.totalRows.toLocaleString('pt-BR') + ' registros exportados. Confira o ZIP salvo no computador.');
    } catch (e) {
      setError('Backup interrompido. Nenhum arquivo foi declarado como completo. ' + (e?.message || String(e)));
      setStatus('');
    } finally { setBusy(false); }
  };

  const openHistorical = async file => {
    setBusy(true); setError(''); setStatus('Validando arquivo histórico…'); setArchive(null); setVerified(false);
    try {
      const files = parseStoredZip(await file.arrayBuffer());
      if (!files['manifesto.json']) throw new Error('O manifesto não existe neste arquivo.');
      const manifest = JSON.parse(decoder.decode(files['manifesto.json']));
      if (manifest.format !== 'WITAFARMA_BACKUP' || manifest.formatVersion !== 1) throw new Error('Formato ou versão de backup não reconhecido.');
      const tables = {};
      for (const item of manifest.tables || []) {
        const bytes = files[item.file];
        if (!bytes) throw new Error('Arquivo ausente: ' + item.file);
        if (await sha256(bytes) !== item.sha256) throw new Error('Falha de integridade em ' + item.table + '. O conteúdo foi alterado ou está corrompido.');
        const rows = JSON.parse(decoder.decode(bytes));
        if (!Array.isArray(rows) || rows.length !== item.rowCount) throw new Error('Contagem divergente na tabela ' + item.table + '.');
        tables[item.table] = rows;
      }
      if (Object.keys(tables).length !== manifest.tableCount) throw new Error('A quantidade de tabelas não corresponde ao manifesto.');
      setArchive({ manifest, tables, fileName: file.name });
      const availableTables = new Set((manifest.tables || []).map(item => item.table));
      const firstModule = MODULES.find(module => module.tables.some(name => availableTables.has(name))) || MODULES[0];
      setModuleId(firstModule.id);
      setTableName(firstModule.tables.find(name => availableTables.has(name)) || manifest.tables?.[0]?.table || '');
      setVerified(true);
      setStatus('Consulta histórica aberta em memória. Os dados são somente leitura e não são enviados ao Supabase.');
    } catch (e) { setError(e?.message || String(e)); setStatus(''); }
    finally { setBusy(false); }
  };

  return <div style={{ maxWidth: 1100, margin: '0 auto' }}>
    <div style={{ marginBottom: 20 }}>
      <h1 style={{ marginBottom: 6 }}>Backup e consulta histórica</h1>
      <p style={{ color: 'var(--muted, #64748b)', margin: 0 }}>Proteção dos dados e consulta de cópias anteriores do WITAFARMA.</p>
    </div>
    <Panel>
      <h2 style={{ marginTop: 0 }}>Gerar backup completo</h2>
      <p>Exporta as 21 tabelas identificadas no inventário do banco, preservando os registros e estruturas JSON. Campos de credenciais e segredos são removidos. Se alguma tabela falhar na leitura, o backup é interrompido.</p>
      <button className="btn primary" type="button" disabled={busy} onClick={createBackup}>{busy ? 'Processando…' : 'Gerar e baixar backup ZIP'}</button>
    </Panel>
    <Panel>
      <h2 style={{ marginTop: 0 }}>Abrir consulta histórica</h2>
      <p>Selecione um ZIP gerado pelo WITAFARMA. O arquivo é validado e aberto apenas nesta sessão do navegador, sem restaurar ou modificar dados atuais.</p>
      <input type="file" accept=".zip,application/zip" disabled={busy} onChange={event => event.target.files?.[0] && openHistorical(event.target.files[0])} />
      {archive && <div style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <strong style={{ color: '#087f5b' }}>✓ INTEGRIDADE VERIFICADA — CONSULTA HISTÓRICA</strong>
          <button className="btn secondary" type="button" onClick={() => { setArchive(null); setVerified(false); setTableName(''); setModuleId('handover'); setFilter(''); setStatus('Consulta histórica encerrada.'); }}>Fechar consulta histórica</button>
        </div>
        <p><b>Arquivo:</b> {archive.fileName}<br/><b>Data:</b> {new Date(archive.manifest.createdAt).toLocaleString('pt-BR')}<br/><b>Tabelas:</b> {archive.manifest.tableCount} · <b>Registros:</b> {archive.manifest.totalRows.toLocaleString('pt-BR')}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, margin: '14px 0' }}>
          <label style={{ display: 'grid', gap: 6, fontWeight: 600 }}>Área do WITAFARMA
            <select value={moduleId} onChange={e => {
              const next = MODULES.find(item => item.id === e.target.value) || MODULES[0];
              setModuleId(next.id);
              const nextTable = next.tables.find(name => archive.tables[name]);
              setTableName(nextTable || '');
              setFilter('');
            }}>
              {MODULES.filter(module => module.tables.some(name => archive.tables[name])).map(module => <option key={module.id} value={module.id}>{module.label}</option>)}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 6, fontWeight: 600 }}>Conjunto de dados
            <select value={tableName} onChange={e => { setTableName(e.target.value); setFilter(''); }} aria-label="Conjunto de dados histórico">
              {moduleTables.map(name => {
                const item = archive.manifest.tables.find(entry => entry.table === name);
                return <option key={name} value={name}>{name} ({item?.rowCount ?? 0})</option>;
              })}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 6, fontWeight: 600 }}>Pesquisar nesta área
            <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Digite para filtrar registros…" />
          </label>
        </div>
        <p><b>{selectedModule.label}</b> · Exibindo {filteredRows.length} de {selectedRows.length} registros. Consulta somente leitura.</p>
        <div style={{ display: 'grid', gap: 10, maxHeight: 560, overflow: 'auto' }}>
          {filteredRows.map((row, index) => <article key={row?.id || row?.user_id || row?.lot_id || index} style={{ border: '1px solid var(--border, #dbe3ec)', borderRadius: 10, padding: 14, background: 'var(--panel, #fff)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px 16px' }}>
              {Object.entries(row || {}).map(([key, value]) => <div key={key} style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--muted, #64748b)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', overflowWrap: 'anywhere' }}>{key.replace(/_/g, ' ')}</div>
                <div style={{ fontSize: 13, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)}</div>
              </div>)}
            </div>
          </article>)}
          {!filteredRows.length && <p style={{ padding: 14 }}>Nenhum registro encontrado nesta área.</p>}
        </div>
      </div>}
    </Panel>
    {status && <p role="status" style={{ color: 'var(--muted, #475569)' }}>{status}</p>}
    {error && <div role="alert" style={{ padding: 12, borderRadius: 8, background: '#fff1f0', color: '#b42318' }}>{error}</div>}
  </div>;
}
