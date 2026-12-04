import { createClient } from '@supabase/supabase-js';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

const supabaseUrl =
  env.VITE_SUPABASE_URL ||
  env.NEXT_PUBLIC_SUPABASE_URL ||
  'https://rljupoyigwqdwtjbqusu.supabase.co';

const supabaseKey =
  env.VITE_SUPABASE_ANON_KEY ||
  env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_83-jFhV4ILNGXGp0sH_q8Q_P7sadK_L';

export const supabase = createClient(supabaseUrl, supabaseKey, {
  global: {
    fetch: (input, init = {}) =>
      fetch(input, { ...init, cache: 'no-store' })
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