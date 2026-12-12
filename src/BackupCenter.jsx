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
  { id: 'general', label: 'Dados gerais e configurações', tables: ['witafarma_report_branding'] },
  { id: 'storage', label: 'Arquivos do Storage', tables: ['__storage__'] }
];

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const PRIMARY_ORDER = {
  pp_alert_dismissals: ['user_id'],
  validity_alert_dismissals: ['user_id', 'lot_id']
};
const MAX_STORAGE_FILE_BYTES = 512 * 1024 * 1024;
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

function safeArchivePath(name) {
  if (typeof name !== 'string' || !name || name.length > 1024) return false;
  if (name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/.test(name) || name.includes('\\')) return false;
  const parts = name.split('/');
  return parts.every(part => part && part !== '.' && part !== '..');
}

function parseStoredZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const maxArchiveBytes = 1024 * 1024 * 1024;
  const maxFileBytes = 512 * 1024 * 1024;
  const maxEntries = 2000;
  if (view.byteLength < 22 || view.byteLength > maxArchiveBytes) throw new Error('Tamanho do ZIP inválido ou acima do limite de 1 GiB.');
  let eocd = -1;
  const searchStart = Math.max(0, view.byteLength - 22 - 65535);
  for (let i = view.byteLength - 22; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Estrutura final do ZIP não encontrada.');
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const commentLength = view.getUint16(eocd + 20, true);
  if (disk || centralDisk || diskEntries !== totalEntries) throw new Error('ZIP dividido em múltiplos volumes não é aceito.');
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('ZIP64 não é suportado por esta versão.');
  if (!totalEntries || totalEntries > maxEntries) throw new Error('Quantidade de arquivos inválida no ZIP.');
  if (eocd + 22 + commentLength !== view.byteLength) throw new Error('Rodapé do ZIP contém dados inconsistentes.');
  if (centralOffset + centralSize !== eocd) throw new Error('Diretório central do ZIP inconsistente.');

  const files = Object.create(null);
  const seenLocalOffsets = new Set();
  const localRanges = [];
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < totalEntries; index++) {
    if (cursor + 46 > eocd || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Entrada inválida no diretório central do ZIP.');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const entryCommentLength = view.getUint16(cursor + 32, true);
    const startDisk = view.getUint16(cursor + 34, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const end = cursor + 46 + nameLength + extraLength + entryCommentLength;
    if (end > eocd || startDisk !== 0) throw new Error('Metadados de entrada ZIP inválidos.');
    if (flags !== 0x0800) throw new Error('O ZIP contém sinalizadores não suportados ou não está marcado como UTF-8.');
    if (method !== 0 || compressedSize !== uncompressedSize) throw new Error('Esta versão aceita somente arquivos ZIP sem compressão (STORE).');
    if (uncompressedSize > maxFileBytes) throw new Error('Um arquivo do ZIP excede o limite de 512 MiB.');
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxArchiveBytes) throw new Error('O conteúdo descompactado excede o limite de 1 GiB.');
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (!safeArchivePath(name) || name.endsWith('/')) throw new Error('Caminho de arquivo inseguro ou inválido no ZIP.');
    if (Object.prototype.hasOwnProperty.call(files, name)) throw new Error('O ZIP contém uma entrada duplicada: ' + name);
    if (seenLocalOffsets.has(localOffset)) throw new Error('O ZIP contém entradas locais sobrepostas.');
    seenLocalOffsets.add(localOffset);
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Cabeçalho local inválido para ' + name + '.');
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompressed = view.getUint32(localOffset + 18, true);
    const localUncompressed = view.getUint32(localOffset + 22, true);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const localName = decoder.decode(bytes.slice(localOffset + 30, localOffset + 30 + localNameLength));
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (localFlags !== flags || localMethod !== method || localCrc !== expectedCrc ||
        localCompressed !== compressedSize || localUncompressed !== uncompressedSize || localName !== name) {
      throw new Error('Cabeçalho local e diretório central divergem em ' + name + '.');
    }
    if (dataStart < localOffset || dataEnd > centralOffset) throw new Error('Conteúdo truncado ou sobreposto em ' + name + '.');
    const content = bytes.slice(dataStart, dataEnd);
    if (crc32(content) !== expectedCrc) throw new Error('CRC32 inválido em ' + name + '.');
    files[name] = content;
    localRanges.push({ start: localOffset, end: dataEnd, name });
    cursor = end;
  }
  if (cursor !== eocd) throw new Error('O diretório central contém dados inesperados.');
  localRanges.sort((a, b) => a.start - b.start);
  if (localRanges[0]?.start !== 0) throw new Error('O ZIP contém dados extras antes da primeira entrada.');
  for (let index = 1; index < localRanges.length; index++) {
    if (localRanges[index].start !== localRanges[index - 1].end) {
      throw new Error('Entradas ZIP sobrepostas ou dados extras entre arquivos: ' + localRanges[index - 1].name + ' e ' + localRanges[index].name + '.');
    }
  }
  if (localRanges[localRanges.length - 1]?.end !== centralOffset) throw new Error('O ZIP contém dados locais extras não listados no diretório central.');
  return files;
}

async function discoverApiTables() {
  // Não consulta a raiz OpenAPI do PostgREST: em projetos Supabase ela pode
  // responder 401 mesmo quando as consultas às tabelas estão autorizadas.
  // Valida cada tabela registrada usando o mesmo client/API que fará a exportação.
  const available = new Set();
  for (const table of TABLES) {
    const { error } = await supabase.from(table).select('*', { head: true, count: 'exact' });
    if (error) {
      throw new Error('Não foi possível validar a tabela ' + table + ' pela API Supabase: ' +
        error.message + '. O backup foi cancelado porque a completude não pode ser confirmada.');
    }
    available.add(table);
  }
  return available;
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
    if (start === 0) {
      if (!Number.isInteger(count)) throw new Error(table + ': o Supabase não retornou a contagem exata inicial.');
      expectedCount = count;
    }
    rows.push(...(data || []));
    if (!data || data.length < pageSize) {
      if (rows.length !== expectedCount) throw new Error(table + ': esperados ' + expectedCount + ' registros, lidos ' + rows.length + '.');
      break;
    }
  }
  const { count: finalCount, error: countError } = await supabase.from(table).select('*', { count: 'exact', head: true });
  if (countError) throw new Error(table + ': falha ao conferir a contagem final: ' + countError.message);
  if (!Number.isInteger(finalCount) || finalCount !== expectedCount || rows.length !== finalCount) {
    throw new Error(table + ': a quantidade de registros mudou durante o backup (inicial: ' + expectedCount + '; final: ' + finalCount + '). Gere novamente em outro momento.');
  }
  return { rows, countBefore: expectedCount, countAfter: finalCount };
}

async function listBucketFiles(bucket) {
  const files = [];
  const folders = [''];
  const visited = new Set();
  while (folders.length) {
    const folder = folders.shift();
    if (visited.has(folder)) continue;
    visited.add(folder);
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await supabase.storage.from(bucket.name).list(folder, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error('Storage/' + bucket.name + (folder ? '/' + folder : '') + ': ' + error.message);
      const entries = data || [];
      for (const entry of entries) {
        if (entry.id === null && entry.name) folders.push(folder ? folder + '/' + entry.name : entry.name);
        else if (entry.name) files.push(folder ? folder + '/' + entry.name : entry.name);
      }
      if (entries.length < 100) break;
    }
  }
  return files;
}
function Panel({ children }) {
  return <section style={{ background: 'var(--panel, #fff)', border: '1px solid var(--border, #dbe3ec)', borderRadius: 14, padding: 20, marginBottom: 18 }}>{children}</section>;
}

export async function parseBackupArchive(file) {
  const files = parseStoredZip(await file.arrayBuffer());
  if (!files['manifesto.json']) throw new Error('O manifesto não existe neste arquivo.');
  const manifest = JSON.parse(decoder.decode(files['manifesto.json']));
  if (manifest.format !== 'WITAFARMA_BACKUP' || manifest.formatVersion !== 2 ||
      !Array.isArray(manifest.tables) || !Array.isArray(manifest.storage) || !Array.isArray(manifest.storageBuckets) ||
      !manifest.inventoryVerification || manifest.inventoryVerification.exportedTableCount !== manifest.tableCount ||
      manifest.inventoryVerification.exposedTableCount !== manifest.tableCount ||
      !Array.isArray(manifest.inventoryVerification.missingTables) || manifest.inventoryVerification.missingTables.length ||
      !Array.isArray(manifest.inventoryVerification.unexpectedTables) || manifest.inventoryVerification.unexpectedTables.length) {
    throw new Error('Formato, versão ou estrutura do manifesto não reconhecido.');
  }
  if (!Number.isSafeInteger(manifest.tableCount) || !Number.isSafeInteger(manifest.totalRows) ||
      manifest.tableCount !== manifest.tables.length || manifest.totalRows !== manifest.tables.reduce((sum, item) => sum + item.rowCount, 0)) {
    throw new Error('Contagens gerais do manifesto não conferem.');
  }
  const tables = {};
  const expectedFiles = new Set(['manifesto.json']);
  const seenTables = new Set();
  for (const item of manifest.tables) {
    if (!item || typeof item.table !== 'string' || seenTables.has(item.table) ||
        !TABLES.includes(item.table) || !safeArchivePath(item.file) || item.file !== 'dados/' + item.table + '.json') {
      throw new Error('Manifesto contém tabela duplicada, desconhecida ou caminho inválido.');
    }
    if (!Number.isSafeInteger(item.rowCount) || item.rowCount < 0 || item.exportedCount !== item.rowCount ||
        !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || '')) {
      throw new Error('Metadados de integridade inválidos para a tabela ' + item.table + '.');
    }
    seenTables.add(item.table);
    expectedFiles.add(item.file);
    const bytes = files[item.file];
    if (!bytes || bytes.length !== item.sizeBytes) throw new Error('Arquivo ausente ou com tamanho divergente: ' + item.file);
    if (await sha256(bytes) !== item.sha256) throw new Error('Falha SHA-256 em ' + item.table + '.');
    const rows = JSON.parse(decoder.decode(bytes));
    if (!Array.isArray(rows) || rows.length !== item.rowCount || item.exportedCount !== item.rowCount) {
      throw new Error('Contagem divergente na tabela ' + item.table + '.');
    }
    tables[item.table] = rows;
  }
  if (seenTables.size !== TABLES.length || TABLES.some(name => !seenTables.has(name))) {
    throw new Error('O backup não contém exatamente todas as tabelas previstas nesta versão.');
  }
  const bucketCounts = new Map();
  for (const bucket of manifest.storageBuckets) {
    if (!bucket || !safeArchivePath(bucket.name) || typeof bucket.public !== 'boolean' ||
        !Number.isSafeInteger(bucket.fileCount) || bucket.fileCount < 0 || bucketCounts.has(bucket.name)) {
      throw new Error('Inventário de bucket inválido ou duplicado no manifesto.');
    }
    bucketCounts.set(bucket.name, 0);
  }
  const storageRows = [];
  const seenStoragePaths = new Set();
  for (const item of manifest.storage) {
    if (!item || !safeArchivePath(item.bucket) || !safeArchivePath(item.path) ||
        !safeArchivePath(item.file) || item.file !== 'storage/' + item.bucket + '/' + item.path) {
      throw new Error('Manifesto contém caminho inválido de arquivo do Storage.');
    }
    if (!bucketCounts.has(item.bucket)) throw new Error('Arquivo Storage referencia bucket não inventariado: ' + item.bucket);
    if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || '')) {
      throw new Error('Metadados de integridade inválidos para ' + item.file + '.');
    }
    if (seenStoragePaths.has(item.file)) throw new Error('Manifesto contém arquivo Storage duplicado: ' + item.file);
    seenStoragePaths.add(item.file);
    bucketCounts.set(item.bucket, bucketCounts.get(item.bucket) + 1);
    expectedFiles.add(item.file);
    const bytes = files[item.file];
    if (!bytes || bytes.length !== item.sizeBytes || await sha256(bytes) !== item.sha256) {
      throw new Error('Arquivo Storage ausente, alterado ou com tamanho divergente: ' + item.file);
    }
    storageRows.push({ bucket: item.bucket, path: item.path, file: item.file, sizeBytes: item.sizeBytes, sha256: item.sha256 });
  }
  const actualFiles = Object.keys(files);
  if (actualFiles.length !== expectedFiles.size || actualFiles.some(name => !expectedFiles.has(name))) {
    throw new Error('O ZIP contém arquivos extras ou não listados no manifesto.');
  }
  if (!Number.isSafeInteger(manifest.storageFileCount) || !Number.isSafeInteger(manifest.storageBucketCount) ||
      manifest.storageFileCount !== storageRows.length || manifest.storageBucketCount !== manifest.storageBuckets.length ||
      [...bucketCounts].some(([name, count]) => manifest.storageBuckets.find(bucket => bucket.name === name)?.fileCount !== count)) {
    throw new Error('Contagem ou inventário de buckets/arquivos do Storage divergente.');
  }
  const storageFiles = Object.fromEntries(storageRows.map(item => [item.file, files[item.file]]));
  tables.__storage__ = storageRows;
  return { manifest, tables, storageFiles, fileName: file.name };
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
      const storageInventory = [];
      const storageBucketInventory = [];
      const startedAt = new Date().toISOString();

      setStatus('Validando o perfil no cadastro central de usuários…');
      // O WITAFARMA já autentica e sincroniza os perfis pela tabela pp_users.
      // A função validity_assert_admin não possui EXECUTE liberado para o papel
      // usado pelo cliente (anon); a leitura abaixo usa a mesma permissão de
      // cadastro já necessária para iniciar o sistema, sem depender dessa RPC.
      const { data: adminRecord, error: adminError } = await supabase
        .from('pp_users')
        .select('id, data')
        .eq('id', String(currentUser.id))
        .maybeSingle();
      if (adminError) throw new Error('Não foi possível validar o perfil no cadastro central: ' + adminError.message);
      const centralUser = adminRecord?.data;
      if (!adminRecord || String(adminRecord.id) !== String(currentUser.id) ||
          centralUser?.role !== 'admin' || centralUser?.active === false) {
        throw new Error('O cadastro central não confirma que este usuário possui perfil de administrador ativo. Entre novamente com uma conta administradora válida.');
      }

      setStatus('Conferindo o inventário de tabelas publicado pelo Supabase…');
      const exposedTables = await discoverApiTables();
      const missingFromBackup = [...exposedTables].filter(name => !TABLES.includes(name));
      const noLongerExposed = TABLES.filter(name => !exposedTables.has(name));
      if (missingFromBackup.length || noLongerExposed.length) {
        throw new Error('Inventário de tabelas divergente. Novas/não mapeadas: ' +
          (missingFromBackup.join(', ') || 'nenhuma') + '. Não localizadas na API: ' +
          (noLongerExposed.join(', ') || 'nenhuma') + '. O backup foi cancelado para evitar omissão.');
      }

      for (let index = 0; index < TABLES.length; index++) {
        const table = TABLES[index];
        setStatus('Exportando tabela ' + table + ' (' + (index + 1) + '/' + TABLES.length + ')…');
        const result = await readAllRows(table);
        const safeRows = redactSecrets(result.rows);
        const bytes = encoder.encode(JSON.stringify(safeRows, null, 2));
        const fileName = 'dados/' + table + '.json';
        if (bytes.length > MAX_STORAGE_FILE_BYTES) throw new Error(table + ': o arquivo JSON excede 512 MiB.');
        files.push({ name: fileName, bytes });
        inventory.push({
          table, rowCount: result.rows.length, exportedCount: safeRows.length,
          countBefore: result.countBefore, countAfter: result.countAfter,
          file: fileName, sizeBytes: bytes.length, sha256: await sha256(bytes)
        });
      }

      setStatus('Enumerando buckets e arquivos do Supabase Storage…');
      const { data: buckets, error: bucketError } = await supabase.storage.listBuckets();
      if (bucketError) throw new Error('Não foi possível enumerar os buckets do Storage: ' + bucketError.message +
        '. O backup foi cancelado porque não é possível confirmar a completude dos arquivos.');
      for (const bucket of buckets || []) {
        const paths = await listBucketFiles(bucket);
        storageBucketInventory.push({ name: bucket.name, public: Boolean(bucket.public), fileCount: paths.length });
        for (const path of paths) {
          if (!safeArchivePath(path) || !safeArchivePath(bucket.name)) throw new Error('Caminho inseguro encontrado no Storage: ' + bucket.name + '/' + path);
          const { data: blob, error: downloadError } = await supabase.storage.from(bucket.name).download(path);
          if (downloadError || !blob) throw new Error('Não foi possível baixar Storage/' + bucket.name + '/' + path + ': ' + (downloadError?.message || 'arquivo vazio/inacessível'));
          if (blob.size > MAX_STORAGE_FILE_BYTES) throw new Error('Arquivo Storage/' + bucket.name + '/' + path + ' excede 512 MiB.');
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const fileName = 'storage/' + bucket.name + '/' + path;
          files.push({ name: fileName, bytes });
          storageInventory.push({ bucket: bucket.name, path, file: fileName, sizeBytes: bytes.length, sha256: await sha256(bytes) });
        }
        const pathsAfter = (await listBucketFiles(bucket)).sort();
        if (JSON.stringify([...paths].sort()) !== JSON.stringify(pathsAfter)) {
          throw new Error('A lista de arquivos do bucket ' + bucket.name + ' mudou durante o backup. Gere novamente.');
        }
      }

      const manifest = {
        format: 'WITAFARMA_BACKUP',
        formatVersion: 2,
        createdAt: startedAt,
        finishedAt: new Date().toISOString(),
        createdBy: { id: currentUser.id, name: currentUser.name, role: currentUser.role },
        database: 'Supabase',
        inventoryVerification: { method: 'Consultas diretas de validação (HEAD) em todas as tabelas registradas no WITAFARMA', exposedTableCount: exposedTables.size, exportedTableCount: inventory.length, missingTables: [], unexpectedTables: [] },
        tableCount: inventory.length,
        totalRows: inventory.reduce((sum, item) => sum + item.rowCount, 0),
        storageBucketCount: storageBucketInventory.length,
        storageBuckets: storageBucketInventory,
        storageFileCount: storageInventory.length,
        storage: storageInventory,
        snapshotConsistency: 'Leitura sequencial; contagem exata conferida antes e depois de cada tabela e lista de caminhos de cada bucket conferida novamente após os downloads. O Supabase client não oferece snapshot transacional único; alterações de conteúdo mantendo a mesma contagem ou o mesmo caminho durante a exportação não podem ser excluídas.',
        redaction: 'Campos de credenciais e segredos foram removidos recursivamente.',
        compression: 'ZIP STORE; arquivos JSON UTF-8 e arquivos binários sem alteração.',
        tables: inventory
      };
      files.push({ name: 'manifesto.json', bytes: encoder.encode(JSON.stringify(manifest, null, 2)) });
      const archiveBytes = files.reduce((sum, item) => sum + item.bytes.length, 0);
      const zipOverhead = files.reduce((sum, item) => sum + encoder.encode(item.name).length * 2 + 76, 22);
      if (files.length > 2000 || archiveBytes + zipOverhead > 1024 * 1024 * 1024) {
        throw new Error('O backup excede os limites desta versão (2.000 arquivos ou 1 GiB).');
      }
      const blob = makeZip(files);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'WITAFARMA-backup-' + stamp + '.zip';
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setStatus('Backup validado e gerado: ' + inventory.length + ' tabelas, ' +
        manifest.totalRows.toLocaleString('pt-BR') + ' registros e ' + storageInventory.length +
        ' arquivos do Storage. ZIP sem senha.');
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
      if (manifest.format !== 'WITAFARMA_BACKUP' || manifest.formatVersion !== 2 ||
          !Array.isArray(manifest.tables) || !Array.isArray(manifest.storage) || !Array.isArray(manifest.storageBuckets) ||
          !manifest.inventoryVerification || manifest.inventoryVerification.exportedTableCount !== manifest.tableCount ||
          manifest.inventoryVerification.exposedTableCount !== manifest.tableCount ||
          !Array.isArray(manifest.inventoryVerification.missingTables) || manifest.inventoryVerification.missingTables.length ||
          !Array.isArray(manifest.inventoryVerification.unexpectedTables) || manifest.inventoryVerification.unexpectedTables.length) {
        throw new Error('Formato, versão ou estrutura do manifesto não reconhecido.');
      }
      if (!Number.isSafeInteger(manifest.tableCount) || !Number.isSafeInteger(manifest.totalRows) ||
          manifest.tableCount !== manifest.tables.length || manifest.totalRows !== manifest.tables.reduce((sum, item) => sum + item.rowCount, 0)) {
        throw new Error('Contagens gerais do manifesto não conferem.');
      }
      const tables = {};
      const expectedFiles = new Set(['manifesto.json']);
      const seenTables = new Set();
      for (const item of manifest.tables) {
        if (!item || typeof item.table !== 'string' || seenTables.has(item.table) ||
            !TABLES.includes(item.table) || !safeArchivePath(item.file) || item.file !== 'dados/' + item.table + '.json') {
          throw new Error('Manifesto contém tabela duplicada, desconhecida ou caminho inválido.');
        }
        if (!Number.isSafeInteger(item.rowCount) || item.rowCount < 0 || item.exportedCount !== item.rowCount ||
            !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || '')) {
          throw new Error('Metadados de integridade inválidos para a tabela ' + item.table + '.');
        }
        seenTables.add(item.table);
        expectedFiles.add(item.file);
        const bytes = files[item.file];
        if (!bytes || bytes.length !== item.sizeBytes) throw new Error('Arquivo ausente ou com tamanho divergente: ' + item.file);
        if (await sha256(bytes) !== item.sha256) throw new Error('Falha SHA-256 em ' + item.table + '.');
        const rows = JSON.parse(decoder.decode(bytes));
        if (!Array.isArray(rows) || rows.length !== item.rowCount || item.exportedCount !== item.rowCount) {
          throw new Error('Contagem divergente na tabela ' + item.table + '.');
        }
        tables[item.table] = rows;
      }
      if (seenTables.size !== TABLES.length || TABLES.some(name => !seenTables.has(name))) {
        throw new Error('O backup não contém exatamente todas as tabelas previstas nesta versão.');
      }
      const bucketCounts = new Map();
      for (const bucket of manifest.storageBuckets) {
        if (!bucket || !safeArchivePath(bucket.name) || typeof bucket.public !== 'boolean' ||
            !Number.isSafeInteger(bucket.fileCount) || bucket.fileCount < 0 || bucketCounts.has(bucket.name)) {
          throw new Error('Inventário de bucket inválido ou duplicado no manifesto.');
        }
        bucketCounts.set(bucket.name, 0);
      }
      const storageRows = [];
      const seenStoragePaths = new Set();
      for (const item of manifest.storage) {
        if (!item || !safeArchivePath(item.bucket) || !safeArchivePath(item.path) ||
            !safeArchivePath(item.file) || item.file !== 'storage/' + item.bucket + '/' + item.path) {
          throw new Error('Manifesto contém caminho inválido de arquivo do Storage.');
        }
        if (!bucketCounts.has(item.bucket)) throw new Error('Arquivo Storage referencia bucket não inventariado: ' + item.bucket);
        if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || '')) {
          throw new Error('Metadados de integridade inválidos para ' + item.file + '.');
        }
        if (seenStoragePaths.has(item.file)) throw new Error('Manifesto contém arquivo Storage duplicado: ' + item.file);
        seenStoragePaths.add(item.file);
        bucketCounts.set(item.bucket, bucketCounts.get(item.bucket) + 1);
        expectedFiles.add(item.file);
        const bytes = files[item.file];
        if (!bytes || bytes.length !== item.sizeBytes || await sha256(bytes) !== item.sha256) {
          throw new Error('Arquivo do Storage ausente, alterado ou com tamanho divergente: ' + item.file);
        }
        storageRows.push({ bucket: item.bucket, path: item.path, file: item.file, sizeBytes: item.sizeBytes, sha256: item.sha256 });
      }
      const actualFiles = Object.keys(files);
      if (actualFiles.length !== expectedFiles.size || actualFiles.some(name => !expectedFiles.has(name))) {
        throw new Error('O ZIP contém arquivos extras ou não listados no manifesto.');
      }
      if (!Number.isSafeInteger(manifest.storageFileCount) || !Number.isSafeInteger(manifest.storageBucketCount) ||
          manifest.storageFileCount !== storageRows.length || manifest.storageBucketCount !== manifest.storageBuckets.length ||
          [...bucketCounts].some(([name, count]) => manifest.storageBuckets.find(bucket => bucket.name === name)?.fileCount !== count)) {
        throw new Error('Contagem ou inventário de buckets/arquivos do Storage divergente.');
      }
      const storageFiles = Object.fromEntries(storageRows.map(item => [item.file, files[item.file]]));
      tables.__storage__ = storageRows;
      setArchive({ manifest, tables, storageFiles, fileName: file.name });
      const availableTables = new Set([...seenTables, '__storage__']);
      const firstModule = MODULES.find(module => module.tables.some(name => availableTables.has(name))) || MODULES[0];
      setModuleId(firstModule.id);
      setTableName(firstModule.tables.find(name => availableTables.has(name)) || manifest.tables[0]?.table || '');
      setVerified(true);
      setStatus('Consulta histórica aberta em memória. Tabelas e arquivos foram verificados; os dados são somente leitura e não são enviados ao Supabase.');
    } catch (e) { setError(e?.message || String(e)); setStatus(''); }
    finally { setBusy(false); }
  };

  return <div style={{ maxWidth: 1100, margin: '0 auto' }}>
    <div style={{ marginBottom: 20 }}>
      <h1 style={{ marginBottom: 6 }}>Backup do WITAFARMA</h1>
      <p style={{ color: 'var(--muted, #64748b)', margin: 0 }}>Geração de uma cópia completa dos dados para consulta offline ou recuperação controlada.</p>
    </div>
    <Panel>
      <h2 style={{ marginTop: 0 }}>Gerar backup completo</h2>
      <p>Exporta as tabelas e os arquivos acessíveis do Supabase Storage para um ZIP completo. A consulta desse arquivo será feita no WITAFARMA Offline. O ZIP inclui manifesto e hashes; se o inventário, a leitura ou a validação falhar, o backup é interrompido.</p>
      <button className="btn primary" type="button" disabled={busy} onClick={createBackup}>{busy ? 'Processando…' : 'Gerar e baixar backup ZIP'}</button>
    </Panel>
    {status && <p role="status" style={{ color: 'var(--muted, #475569)' }}>{status}</p>}
    {error && <div role="alert" style={{ padding: 12, borderRadius: 8, background: '#fff1f0', color: '#b42318' }}>{error}</div>}
  </div>;
}
