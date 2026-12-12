import { createClient } from '@supabase/supabase-js';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

const offlineBuild = import.meta.env.MODE === 'offline';
const supabaseUrl = offlineBuild ? 'http://127.0.0.1:9999' : (
  env.VITE_SUPABASE_URL ||
  env.NEXT_PUBLIC_SUPABASE_URL ||
  'https://rljupoyigwqdwtjbqusu.supabase.co'
);

const supabaseKey = offlineBuild ? 'offline-local-only' : (
  env.VITE_SUPABASE_ANON_KEY ||
  env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_83-jFhV4ILNGXGp0sH_q8Q_P7sadK_L'
);

const onlineSupabase = offlineBuild ? {} : createClient(supabaseUrl, supabaseKey, {
  global: {
    fetch: (input, init = {}) =>
      fetch(input, { ...init, cache: 'no-store' })
  }
});

let offlineSnapshot = null;

const valueAt = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);
const matchesFilter = (row, filter) => {
  const value = valueAt(row, filter.column);
  switch (filter.operator) {
    case 'eq': return String(value ?? '') === String(filter.value ?? '');
    case 'neq': return String(value ?? '') !== String(filter.value ?? '');
    case 'gt': return value > filter.value;
    case 'gte': return value >= filter.value;
    case 'lt': return value < filter.value;
    case 'lte': return value <= filter.value;
    case 'is': return filter.value === null ? value == null : value === filter.value;
    case 'in': return filter.value.some(item => String(item) === String(value));
    case 'not-is-null': return value != null;
    default: return true;
  }
};

class OfflineQuery {
  constructor(table) {
    this.table = table;
    this.operation = 'select';
    this.columns = '*';
    this.filters = [];
    this.orders = [];
    this.maxRows = null;
    this.singleMode = '';
    this.head = false;
    this.exactCount = false;
  }
  select(columns = '*', options = {}) {
    this.columns = columns || '*';
    this.head = !!options.head;
    this.exactCount = options.count === 'exact';
    return this;
  }
  eq(column, value) { this.filters.push({ operator: 'eq', column, value }); return this; }
  neq(column, value) { this.filters.push({ operator: 'neq', column, value }); return this; }
  gt(column, value) { this.filters.push({ operator: 'gt', column, value }); return this; }
  gte(column, value) { this.filters.push({ operator: 'gte', column, value }); return this; }
  lt(column, value) { this.filters.push({ operator: 'lt', column, value }); return this; }
  lte(column, value) { this.filters.push({ operator: 'lte', column, value }); return this; }
  is(column, value) { this.filters.push({ operator: 'is', column, value }); return this; }
  in(column, value) { this.filters.push({ operator: 'in', column, value: Array.isArray(value) ? value : [] }); return this; }
  not(column, operator, value) {
    if (operator === 'is' && value === null) this.filters.push({ operator: 'not-is-null', column });
    return this;
  }
  order(column, options = {}) { this.orders.push({ column, ascending: options.ascending !== false }); return this; }
  limit(value) { this.maxRows = Math.max(0, Number(value) || 0); return this; }
  maybeSingle() { this.singleMode = 'maybe'; return this; }
  single() { this.singleMode = 'single'; return this; }
  insert() { this.operation = 'write'; return this; }
  upsert() { this.operation = 'write'; return this; }
  update() { this.operation = 'write'; return this; }
  delete() { this.operation = 'write'; return this; }
  async execute() {
    if (!offlineSnapshot) return { data: null, error: { message: 'Modo offline não inicializado.' } };
    if (this.operation !== 'select') return { data: null, error: null, count: null };
    let rows = (offlineSnapshot.tables[this.table] || []).map(row => ({ ...row }));
    rows = rows.filter(row => this.filters.every(filter => matchesFilter(row, filter)));
    for (const order of this.orders.slice().reverse()) {
      rows.sort((a, b) => {
        const av = valueAt(a, order.column), bv = valueAt(b, order.column);
        const result = av == null && bv == null ? 0 : av == null ? -1 : bv == null ? 1 : av > bv ? 1 : av < bv ? -1 : 0;
        return order.ascending ? result : -result;
      });
    }
    const count = rows.length;
    if (this.maxRows !== null) rows = rows.slice(0, this.maxRows);
    rows = rows.map(row => {
      if (this.table === 'validity_movements' && String(this.columns).includes('validity_lots(')) {
        const lot = (offlineSnapshot.tables.validity_lots || []).find(item => String(item.id) === String(row.lot_id));
        return { ...row, validity_lots: lot ? {
          product_name: lot.product_name, batch_number: lot.batch_number,
          pharmacy: lot.pharmacy, unit_label: lot.unit_label
        } : null };
      }
      if (this.columns === '*' || String(this.columns).includes('*')) return row;
      const selected = {};
      String(this.columns).split(',').map(part => part.trim()).filter(part => part && !part.includes('(')).forEach(key => {
        if (Object.prototype.hasOwnProperty.call(row, key)) selected[key] = row[key];
      });
      if (row.validity_lots) selected.validity_lots = row.validity_lots;
      return selected;
    });
    if (this.singleMode === 'maybe') return { data: rows[0] || null, error: null, count: this.exactCount ? count : null };
    if (this.singleMode === 'single') return rows.length === 1
      ? { data: rows[0], error: null, count: this.exactCount ? count : null }
      : { data: null, error: { message: 'O registro solicitado não existe no backup.' }, count: this.exactCount ? count : null };
    return { data: this.head ? null : rows, error: null, count: this.exactCount ? count : null };
  }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
}

function offlineRpc(name, args = {}) {
  if (name === 'pp_monthly_stock_plan_period') {
    const row = (offlineSnapshot?.tables.pp_monthly_stock_periods || []).find(item => String(item.id) === String(args.p_period_start));
    return Promise.resolve({ data: row?.data || null, error: null });
  }
  return Promise.resolve({ data: null, error: { message: 'Consulta histórica em modo somente leitura. Esta operação não altera o backup.' } });
}

function offlineStorage() {
  return {
    listBuckets: async () => ({ data: offlineSnapshot?.manifest?.storageBuckets || [], error: null }),
    from: bucket => ({
      download: async path => {
        const key = 'storage/' + bucket + '/' + path;
        const bytes = offlineSnapshot?.storageFiles?.[key];
        return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: { message: 'Arquivo não existe neste backup.' } };
      },
      list: async prefix => {
        const files = offlineSnapshot?.manifest?.storage || [];
        return { data: files.filter(item => item.bucket === bucket && item.path.startsWith(prefix || '')).map(item => ({ name: item.path.split('/').pop(), id: item.path })), error: null };
      }
    })
  };
}

export function activateOfflineMode(tables, storageFiles = {}, manifest = null) {
  offlineSnapshot = { tables: tables || {}, storageFiles: storageFiles || {}, manifest };
}
export function deactivateOfflineMode() { offlineSnapshot = { tables: {}, storageFiles: {}, manifest: null }; }
export function isOfflineMode() { return !!offlineSnapshot; }

export const supabase = new Proxy({}, {
  get(_target, property) {
    if (!offlineSnapshot) {
      const value = onlineSupabase[property];
      return typeof value === 'function' ? value.bind(onlineSupabase) : value;
    }
    if (property === 'from') return table => new OfflineQuery(table);
    if (property === 'rpc') return offlineRpc;
    if (property === 'storage') return offlineStorage();
    const value = onlineSupabase[property];
    return typeof value === 'function' ? value.bind(onlineSupabase) : value;
  }
});

export async function fetchCollection(table) {
  const { data, error } = await supabase.from(table).select('id, data, updated_at');
  if (error) throw error;
  return (data || []).map(row => ({ ...row.data, id: row.data?.id || row.id }));
}

export async function upsertItem(table, item, idField = 'id') {
  const id = item[idField];
  if (!id) return;
  const { error } = await supabase
    .from(table)
    .upsert({ id, data: item, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throw error;
}

export async function replaceCollection(table, items, idField = 'id') {
  const { data: existing, error: readErr } = await supabase.from(table).select('id');
  if (readErr) throw readErr;

  const nextIds = new Set((items || []).map(x => x[idField]).filter(Boolean));
  const toDelete = (existing || []).map(r => r.id).filter(id => !nextIds.has(id));

  if (toDelete.length > 0) {
    const { error: delErr } = await supabase.from(table).delete().in('id', toDelete);
    if (delErr) throw delErr;
  }

  if ((items || []).length > 0) {
    const rows = items.map(item => ({
      id: item[idField],
      data: item,
      updated_at: new Date().toISOString()
    }));
    const { error: upErr } = await supabase.from(table).upsert(rows, { onConflict: 'id' });
    if (upErr) throw upErr;
  }
}

export async function deleteItem(table, id) {
  if (!id) return;
  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) throw error;
}

export async function fetchDismissals() {
  const { data, error } = await supabase
    .from('pp_alert_dismissals')
    .select('user_id, dismissed_keys');
  if (error) throw error;
  const map = {};
  (data || []).forEach(row => {
    map[row.user_id] = Array.isArray(row.dismissed_keys) ? row.dismissed_keys : [];
  });
  return map;
}

export async function upsertUserDismissals(userId, keys) {
  if (!userId) return;
  const { error } = await supabase
    .from('pp_alert_dismissals')
    .upsert(
      { user_id: userId, dismissed_keys: keys || [], updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    );
  if (error) throw error;
}