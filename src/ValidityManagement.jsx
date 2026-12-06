import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Archive, Bell, CheckCircle2, ChevronRight, Clock3,
  History, Package, PackagePlus, Plus, RefreshCw, Search, Settings2,
  ShieldCheck, X, ArrowDownToLine
} from 'lucide-react';
import { supabase } from './supabaseClient';

const PHARMACIES = [
  { value: 'central', label: 'Farmácia Central' },
  { value: 'surgery', label: 'Farmácia Centro Cirúrgico' }
];
const UNITS = ['Ampolas', 'Comprimidos', 'Frascos', 'Caixas', 'Unidades', 'Bolsas', 'Tubos', 'Outros'];
const REASONS = ['Utilização', 'Perda/Descarte', 'Devolução', 'Ajuste de conferência', 'Outro'];

const localDate = value => {
  if (!value) return '';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('pt-BR');
};
const daysUntil = value => {
  if (!value) return null;
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  const expiry = new Date(year, month - 1, day);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
};
const roleValue = role => role === 'farmaceutico' ? 'pharmacist' : role || '';
const pharmacyName = value => PHARMACIES.find(item => item.value === value)?.label || value;
const numberValue = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const catalogProductType = category => {
  const value = String(category || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (value.includes('material') || value.includes('consumo')) return 'Material';
  if (value.includes('solu')) return 'Solução';
  if (value.includes('saude')) return 'Produto para saúde';
  return 'Medicamento';
};
const normalizeCatalogProduct = (item, index = 0) => ({
  id: String(item?.id ?? ('med-' + index)),
  codigo: String(item?.codigo || ('MED-' + index)),
  nome_comercial: String(item?.nome_comercial || 'Sem Nome'),
  principio_ativo: String(item?.principio_ativo || item?.nome_comercial || 'N/A'),
  apresentacao: String(item?.apresentacao || 'Unidade'),
  categoria: String(item?.categoria || 'Geral'),
  ativo: item?.ativo !== false
});

function classify(days, settings) {
  if (days <= 0) return 'orange';
  if (days > Number(settings.green_days)) return 'green';
  if (days > Number(settings.yellow_days)) return 'yellow';
  return 'orange';
}

export default function ValidityManagement({ currentUser, activeUnit = 'central', view = 'dashboard', onNavigate }) {
  const [lots, setLots] = useState([]);
  const [movements, setMovements] = useState([]);
  const [settings, setSettings] = useState({ green_days: 60, yellow_days: 30 });
  const [dismissals, setDismissals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [catalog, setCatalog] = useState([]);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedCatalogProduct, setSelectedCatalogProduct] = useState(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [pharmacyFilter, setPharmacyFilter] = useState(
    ['pharmacist', 'admin'].includes(roleValue(currentUser?.role)) ? 'all' : activeUnit
  );
  const [form, setForm] = useState({
    pharmacy: activeUnit || 'central',
    product_name: '',
    product_type: 'Medicamento',
    batch_number: '',
    expiry_date: '',
    quantity: '',
    unit_label: 'Ampolas',
    custom_unit: ''
  });
  const [withdrawal, setWithdrawal] = useState(null);
  const [withdrawForm, setWithdrawForm] = useState({ quantity: '', reason: 'Utilização', notes: '' });
  const [thresholds, setThresholds] = useState({ green_days: 60, yellow_days: 30 });

  const isAdmin = roleValue(currentUser?.role) === 'admin';
  const isPharmacist = ['pharmacist', 'admin'].includes(roleValue(currentUser?.role));
  const actor = {
    id: String(currentUser?.id || ''),
    name: String(currentUser?.name || currentUser?.username || 'Usuário'),
    role: roleValue(currentUser?.role)
  };

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      let allMedications = [];
      let page = 0;
      const pageSize = 1000;
      let fetchMore = true;
      let tableError = null;
      while (fetchMore) {
        const { data, error: queryError } = await supabase
          .from('medications')
          .select('*')
          .range(page * pageSize, (page + 1) * pageSize - 1);
        if (queryError) { tableError = queryError; break; }
        if (Array.isArray(data) && data.length) {
          allMedications = allMedications.concat(data);
          fetchMore = data.length === pageSize;
          page += 1;
        } else fetchMore = false;
      }
      // Mesmo catálogo usado pelo Caderno de Perdas; compatibilidade com o estado legado.
      if (!allMedications.length) {
        const { data, error: stateError } = await supabase
          .from('app_state').select('payload').eq('id', 1).maybeSingle();
        if (stateError) throw stateError;
        allMedications = Array.isArray(data?.payload?.medications) ? data.payload.medications : [];
      }
      setCatalog(allMedications.map(normalizeCatalogProduct));
      if (!allMedications.length && tableError) throw tableError;
    } catch (err) {
      setCatalogError(err?.message || 'Não foi possível carregar o catálogo padronizado do Caderno de Perdas.');
    } finally { setCatalogLoading(false); }
  }, []);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [lotResult, movementResult, settingResult, dismissalResult] = await Promise.all([
        supabase.from('validity_lots').select('*').order('expiry_date', { ascending: true }),
        supabase.from('validity_movements').select('*, validity_lots(product_name, batch_number, pharmacy, unit_label)').order('created_at', { ascending: false }).limit(500),
        supabase.from('validity_alert_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('validity_alert_dismissals').select('lot_id, dismissed_level').eq('user_id', actor.id)
      ]);
      for (const result of [lotResult, movementResult, settingResult, dismissalResult]) {
        if (result.error) throw result.error;
      }
      setLots(lotResult.data || []);
      setMovements(movementResult.data || []);
      const nextSettings = settingResult.data || { green_days: 60, yellow_days: 30 };
      setSettings(nextSettings);
      setThresholds({ green_days: nextSettings.green_days, yellow_days: nextSettings.yellow_days });
      setDismissals(dismissalResult.data || []);
    } catch (err) {
      setError(err?.message || 'Não foi possível carregar os dados de Gestão de Validades. Confira se a migração SQL foi executada.');
    } finally {
      setLoading(false);
    }
  }, [actor.id]);

  useEffect(() => {
    loadData();
    loadCatalog();
    const interval = setInterval(loadData, 30000);
    const onFocus = () => loadData();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadData, loadCatalog]);

  const activeLots = useMemo(() => lots.filter(lot => lot.status === 'active' && Number(lot.current_quantity) > 0), [lots]);
  const enrichedLots = useMemo(() => activeLots.map(lot => {
    const days = daysUntil(lot.expiry_date);
    return { ...lot, days, level: classify(days, settings) };
  }), [activeLots, settings]);

  const filteredLots = useMemo(() => {
    const term = search.trim().toLowerCase();
    return enrichedLots.filter(lot => {
      const matchesPharmacy = pharmacyFilter === 'all' || lot.pharmacy === pharmacyFilter;
      const matchesSearch = !term || [lot.product_name, lot.batch_number, lot.product_type].some(value => String(value || '').toLowerCase().includes(term));
      return matchesPharmacy && matchesSearch;
    });
  }, [enrichedLots, pharmacyFilter, search]);

  const visibleAlerts = filteredLots.filter(lot => {
    const dismissal = dismissals.find(item => item.lot_id === lot.id);
    return !dismissal || dismissal.dismissed_level !== lot.level;
  });

  const updateForm = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const filteredCatalog = useMemo(() => {
    const term = catalogSearch.trim().toLocaleLowerCase('pt-BR');
    if (!term) return catalog.slice(0, 30);
    return catalog.filter(item => [item.nome_comercial, item.principio_ativo, item.codigo]
      .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term))).slice(0, 30);
  }, [catalog, catalogSearch]);
  const chooseCatalogProduct = product => {
    setSelectedCatalogProduct(product);
    setForm(previous => ({ ...previous, product_name: product.nome_comercial, product_type: catalogProductType(product.categoria) }));
    setCatalogSearch('');
  };

  const submitLot = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      if (!selectedCatalogProduct?.id) throw new Error('Selecione um medicamento ou material do catálogo padronizado do Caderno de Perdas.');
      const unitLabel = form.unit_label === 'Outros' ? form.custom_unit.trim() : form.unit_label;
      if (!unitLabel) throw new Error('Informe a unidade de contagem.');
      const { data, error: rpcError } = await supabase.rpc('validity_create_lot', {
        p_pharmacy: form.pharmacy,
        p_product_name: form.product_name.trim(),
        p_product_type: form.product_type,
        p_batch_number: form.batch_number.trim(),
        p_expiry_date: form.expiry_date,
        p_quantity: Number(form.quantity),
        p_unit_label: unitLabel,
        p_actor_id: actor.id,
        p_actor_name: actor.name,
        p_actor_role: actor.role
      });
      if (rpcError) throw rpcError;

      if (data?.duplicate) {
        if (data.expiry_mismatch) {
          throw new Error(`Este medicamento e lote já estão cadastrados com validade ${localDate(data.existing_expiry_date)}. Confira a embalagem; não somamos quantidades com validade divergente.`);
        }
        if (String(data.unit_label || '').toLowerCase() !== String(unitLabel).toLowerCase()) {
          throw new Error(`Este lote já está cadastrado em ${data.unit_label}. Confira a unidade de contagem antes de somar quantidades.`);
        }
        const confirmAdd = window.confirm(
          `Este lote já está cadastrado com ${numberValue(data.current_quantity)} ${data.unit_label}. Deseja adicionar ${numberValue(form.quantity)} ${unitLabel} ao mesmo lote? A adição ficará identificada no seu nome.`
        );
        if (!confirmAdd) return;
        const { error: addError } = await supabase.rpc('validity_add_quantity', {
          p_lot_id: data.lot_id,
          p_quantity: Number(form.quantity),
          p_actor_id: actor.id,
          p_actor_name: actor.name,
          p_actor_role: actor.role,
          p_notes: 'Quantidade adicionada durante conferência'
        });
        if (addError) throw addError;
        setSuccess('Quantidade adicionada ao lote existente. O responsável e a movimentação foram registrados.');
      } else {
        setSuccess('Lote cadastrado e conferência inicial registrada.');
      }
      setForm(previous => ({ ...previous, product_name: '', product_type: 'Medicamento', batch_number: '', expiry_date: '', quantity: '', custom_unit: '' }));
      setSelectedCatalogProduct(null);
      setCatalogSearch('');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível salvar o lote.');
    } finally {
      setSaving(false);
    }
  };

  const submitWithdrawal = async event => {
    event.preventDefault();
    if (!withdrawal) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('validity_withdraw_quantity', {
        p_lot_id: withdrawal.id,
        p_quantity: Number(withdrawForm.quantity),
        p_reason: withdrawForm.reason,
        p_actor_id: actor.id,
        p_actor_name: actor.name,
        p_actor_role: actor.role,
        p_notes: withdrawForm.notes
      });
      if (rpcError) throw rpcError;
      setWithdrawal(null);
      setWithdrawForm({ quantity: '', reason: 'Utilização', notes: '' });
      setSuccess('Retirada registrada com identificação do responsável. O saldo e os alertas foram atualizados.');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível registrar a retirada.');
    } finally {
      setSaving(false);
    }
  };

  const minimizeAlert = async lot => {
    setError('');
    try {
      const { error: upsertError } = await supabase.from('validity_alert_dismissals').upsert({
        user_id: actor.id,
        lot_id: lot.id,
        dismissed_level: lot.level,
        dismissed_at: new Date().toISOString()
      }, { onConflict: 'user_id,lot_id' });
      if (upsertError) throw upsertError;
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível minimizar este aviso.');
    }
  };

  const restoreAlert = async lotId => {
    setError('');
    try {
      const { error: deleteError } = await supabase.from('validity_alert_dismissals').delete().eq('user_id', actor.id).eq('lot_id', lotId);
      if (deleteError) throw deleteError;
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível restaurar o aviso.');
    }
  };

  const deleteLot = async lot => {
    if (!isAdmin || !lot) return;
    if (!window.confirm(`Excluir o lote ${lot.batch_number} de ${lot.product_name}? As movimentações vinculadas e os avisos minimizados desse lote também serão removidos.`)) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('validity_admin_delete_lot', {
        p_lot_id: lot.id,
        p_actor_id: actor.id,
        p_actor_name: actor.name,
        p_actor_role: actor.role
      });
      if (rpcError) throw rpcError;
      setSuccess('Lote e registros vinculados excluídos.');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível excluir o lote.');
    } finally {
      setSaving(false);
    }
  };

  const runAdminCleanup = async (rpcName, confirmation, successMessage, requireTypedConfirmation = false) => {
    if (!isAdmin) return;
    if (requireTypedConfirmation) {
      const typed = window.prompt('Para confirmar esta operação, digite RESETAR:');
      if (typed !== 'RESETAR') return;
    }
    if (!window.confirm(confirmation)) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc(rpcName, {
        p_actor_id: actor.id,
        p_actor_name: actor.name,
        p_actor_role: actor.role
      });
      if (rpcError) throw rpcError;
      setSuccess(successMessage);
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível concluir a limpeza administrativa.');
    } finally {
      setSaving(false);
    }
  };

  const saveThresholds = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('validity_set_alert_thresholds', {
        p_green_days: Number(thresholds.green_days),
        p_yellow_days: Number(thresholds.yellow_days),
        p_actor_id: actor.id,
        p_actor_name: actor.name,
        p_actor_role: actor.role
      });
      if (rpcError) throw rpcError;
      setSuccess('Prazos de classificação atualizados.');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Não foi possível salvar os prazos.');
    } finally {
      setSaving(false);
    }
  };

  const header = {
    dashboard: ['Painel de validades', 'Acompanhe os lotes próximos do vencimento nas farmácias.'],
    register: ['Cadastrar lote', 'Registre medicamentos e materiais encontrados na conferência.'],
    history: ['Histórico de movimentações', 'Consulte quem cadastrou, adicionou ou retirou quantidades.'],
    settings: ['Configurações de alertas', 'Defina os limites de dias para as três classificações.']
  }[view] || ['Gestão de Validades', 'Monitoramento de lotes e prazos de validade.'];

  const colorLabel = level => ({ green: 'Monitoramento', yellow: 'Atenção', orange: 'Prioridade' }[level] || level);
  const renderLotCard = lot => (
    <article className={`validity-lot-card level-${lot.level}`} key={lot.id}>
      <div className="validity-lot-main">
        <div className="validity-lot-title">
          <div>
            <strong>{lot.product_name}</strong>
            <small>Lote {lot.batch_number} · {pharmacyName(lot.pharmacy)}</small>
          </div>
          <span className={`validity-level level-${lot.level}`}>{lot.days <= 0 ? 'Vencido' : colorLabel(lot.level)}</span>
        </div>
        <div className="validity-lot-meta">
          <span>Validade: <b>{localDate(lot.expiry_date)}</b></span>
          <span>Saldo: <b>{numberValue(lot.current_quantity)} {lot.unit_label}</b></span>
          <span>{lot.days < 0 ? `Vencido há ${Math.abs(lot.days)} dia(s)` : lot.days === 0 ? 'Vence hoje' : `Vence em ${lot.days} dia(s)`}</span>
        </div>
        <div className="validity-lot-meta">
          <span>Cadastrado por <b>{lot.created_by_name}</b></span>
          <span>Em {new Date(lot.created_at).toLocaleString('pt-BR')}</span>
        </div>
      </div>
      <div className="validity-lot-actions">
        <button className="btn primary" onClick={() => { setWithdrawal(lot); setWithdrawForm({ quantity: '', reason: 'Utilização', notes: '' }); }}>Registrar retirada</button>
        {view === 'dashboard' && <button className="btn secondary" onClick={() => minimizeAlert(lot)} title="Minimizar somente para seu usuário">Minimizar aviso</button>}
        {isAdmin && <button className="btn danger-outline" type="button" disabled={saving} onClick={() => deleteLot(lot)}>Excluir lote</button>}
      </div>
    </article>
  );

  return (
    <section className="validity-module">
      <div className="page-heading">
        <div>
          <div className="eyebrow">WITAFARMA · CONTROLE PREVENTIVO</div>
          <h1>{header[0]}</h1>
          <p>{header[1]}</p>
        </div>
        <button className="btn secondary" onClick={loadData}><RefreshCw size={15} /> Atualizar</button>
      </div>

      <div className="validity-subnav">
        <button className={view === 'dashboard' ? 'active' : ''} onClick={() => onNavigate('validity')}>Painel</button>
        <button className={view === 'register' ? 'active' : ''} onClick={() => onNavigate('validity-register')}>Cadastrar lote</button>
        <button className={view === 'history' ? 'active' : ''} onClick={() => onNavigate('validity-history')}>Histórico</button>
        {isPharmacist && <button className={view === 'settings' ? 'active' : ''} onClick={() => onNavigate('validity-settings')}>Configurações</button>}
      </div>

      {error && <div className="notice"><AlertTriangle size={16} /><span>{error}</span></div>}
      {success && <div className="notice info"><CheckCircle2 size={16} /><span>{success}</span><button className="icon-btn" onClick={() => setSuccess('')}><X size={14} /></button></div>}

      {view === 'dashboard' && (
        <>
          <div className="validity-stats">
            <div><span>Lotes monitorados</span><strong>{filteredLots.length}</strong></div>
            <div><span>Prioridade</span><strong>{filteredLots.filter(lot => lot.level === 'orange').length}</strong></div>
            <div><span>Atenção</span><strong>{filteredLots.filter(lot => lot.level === 'yellow').length}</strong></div>
            <div><span>Monitoramento</span><strong>{filteredLots.filter(lot => lot.level === 'green').length}</strong></div>
          </div>
          <div className="panel">
            <div className="panel-head">
              <div><h2><Bell size={17} /> Alertas de validade</h2><p>Minimizar oculta o aviso apenas para sua conta; não encerra a pendência.</p></div>
              <div className="validity-filters">
                {isPharmacist && <select value={pharmacyFilter} onChange={event => setPharmacyFilter(event.target.value)}><option value="all">As duas farmácias</option>{PHARMACIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>}
                <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar medicamento ou lote" />
              </div>
            </div>
            {loading ? <div className="empty">Carregando lotes...</div> : visibleAlerts.length ? <div className="validity-lot-list">{visibleAlerts.map(renderLotCard)}</div> : <div className="empty"><CheckCircle2 size={28} /><b>Nenhum alerta pendente</b><span>Não há lotes ativos nesta classificação e unidade.</span></div>}
          </div>
          <div className="panel">
            <div className="panel-head"><div><h2><Archive size={17} /> Avisos minimizados por você</h2><p>Os avisos continuam ativos e podem ser restaurados.</p></div></div>
            {dismissals.filter(item => filteredLots.some(lot => lot.id === item.lot_id)).length ? dismissals.filter(item => filteredLots.some(lot => lot.id === item.lot_id)).map(item => {
              const lot = enrichedLots.find(entry => entry.id === item.lot_id);
              return lot ? <div className="validity-dismissed-row" key={lot.id}><span><b>{lot.product_name}</b><small>Lote {lot.batch_number} · {pharmacyName(lot.pharmacy)}</small></span><button className="text-btn" onClick={() => restoreAlert(lot.id)}>Restaurar aviso</button></div> : null;
            }) : <div className="empty">Você não minimizou nenhum aviso.</div>}
          </div>
        </>
      )}

      {view === 'register' && (
        <div className="panel validity-form-panel">
          <div className="panel-head"><div><h2><PackagePlus size={18} /> Novo lote</h2><p>Se o mesmo produto e lote já existirem nesta farmácia, o sistema perguntará se deseja adicionar quantidade.</p></div></div>
          <form className="validity-form" onSubmit={submitLot}>
            <label>Farmácia<select value={form.pharmacy} disabled={!isPharmacist} onChange={event => updateForm('pharmacy', event.target.value)}>{PHARMACIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>Tipo<select value={form.product_type} onChange={event => updateForm('product_type', event.target.value)}><option>Medicamento</option><option>Material</option><option>Solução</option><option>Produto para saúde</option><option>Outro</option></select></label>
            <div className="wide validity-catalog-picker">
              <label htmlFor="validity-catalog-search">Medicamento ou material padronizado</label>
              {selectedCatalogProduct ? (
                <div className="validity-catalog-selected"><div><strong>[{selectedCatalogProduct.codigo}] {selectedCatalogProduct.nome_comercial}</strong><small>{selectedCatalogProduct.principio_ativo} · {selectedCatalogProduct.apresentacao} · {selectedCatalogProduct.categoria}</small></div><button type="button" className="text-btn" onClick={() => { setSelectedCatalogProduct(null); setForm(previous => ({ ...previous, product_name: '', product_type: 'Medicamento' })); }}>Trocar item</button></div>
              ) : (
                <>
                  <div className="validity-catalog-search"><Search size={16} /><input id="validity-catalog-search" type="search" value={catalogSearch} onChange={event => setCatalogSearch(event.target.value)} placeholder="Pesquisar por nome, princípio ativo ou código..." autoComplete="off" /></div>
                  <div className="validity-catalog-results">
                    {catalogLoading ? <div className="empty">Carregando catálogo padronizado...</div> : catalogError ? <div className="empty">{catalogError}</div> : filteredCatalog.length ? filteredCatalog.map(item => (
                      <button type="button" className="validity-catalog-option" key={item.id} onClick={() => chooseCatalogProduct(item)}><span><strong>[{item.codigo}] {item.nome_comercial}</strong><small>{item.principio_ativo}</small><small>{item.apresentacao} · {item.categoria}</small></span><span className="validity-catalog-add">Selecionar</span></button>
                    )) : <div className="empty">{catalog.length ? 'Nenhum item encontrado. Tente outro termo.' : 'O catálogo padronizado não possui itens disponíveis.'}</div>}
                  </div>
                  <small className="validity-catalog-hint">Selecione um item cadastrado no Caderno de Perdas. O nome não pode ser digitado manualmente.</small>
                </>
              )}
            </div>
            <label>Lote<input required value={form.batch_number} onChange={event => updateForm('batch_number', event.target.value)} placeholder="Número do lote" /></label>
            <label>Validade<input required type="date" value={form.expiry_date} onChange={event => updateForm('expiry_date', event.target.value)} /></label>
            <label>Quantidade<input required type="number" min="0.001" step="0.001" value={form.quantity} onChange={event => updateForm('quantity', event.target.value)} placeholder="Ex.: 25" /></label>
            <label>Unidade de contagem<select value={form.unit_label} onChange={event => updateForm('unit_label', event.target.value)}>{UNITS.map(unit => <option key={unit}>{unit}</option>)}</select></label>
            {form.unit_label === 'Outros' && <label>Informe a unidade<input required value={form.custom_unit} onChange={event => updateForm('custom_unit', event.target.value)} placeholder="Ex.: seringas" /></label>}
            <div className="wide validity-form-footer"><span>Responsável: <b>{actor.name}</b> · identificação e horário automáticos</span><button className="btn primary" disabled={saving}>{saving ? 'Salvando...' : 'Cadastrar lote'}</button></div>
          </form>
        </div>
      )}

      {view === 'history' && (
        <div className="panel">
          <div className="panel-head"><div><h2><History size={18} /> Movimentações registradas</h2><p>O histórico preserva cada cadastro, adição e retirada individualmente.</p></div><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar produto ou lote" /></div>
          {loading ? <div className="empty">Carregando histórico...</div> : (
            <div className="table-wrap"><table><thead><tr><th>Data/hora</th><th>Produto / lote</th><th>Farmácia</th><th>Movimento</th><th>Quantidade</th><th>Responsável</th><th>Motivo</th></tr></thead><tbody>
              {movements.filter(item => {
                const lot = item.validity_lots || {};
                const term = search.toLowerCase();
                return (isPharmacist || lot.pharmacy === activeUnit) && (!term || [lot.product_name, lot.batch_number, item.actor_name].some(value => String(value || '').toLowerCase().includes(term)));
              }).map(item => <tr key={item.id}><td>{new Date(item.created_at).toLocaleString('pt-BR')}</td><td><b>{item.validity_lots?.product_name || '—'}</b><small className="table-subline">{item.validity_lots?.batch_number || 'Lote indisponível'}</small></td><td>{pharmacyName(item.validity_lots?.pharmacy)}</td><td>{item.movement_type === 'initial' ? 'Cadastro inicial' : item.movement_type === 'addition' ? 'Adição' : 'Retirada'}</td><td>{item.movement_type === 'withdrawal' ? '−' : '+'}{numberValue(item.quantity)} {item.validity_lots?.unit_label || ''}</td><td>{item.actor_name}</td><td>{item.reason || item.notes || '—'}</td></tr>)}
            </tbody></table></div>
          )}
        </div>
      )}

      {view === 'settings' && isPharmacist && (
        <div className="panel validity-form-panel">
          <div className="panel-head"><div><h2><Settings2 size={18} /> Classificação por prazo</h2><p>Os limites são globais e valem para as duas farmácias.</p></div><ShieldCheck size={22} /></div>
          <form className="validity-form thresholds-form" onSubmit={saveThresholds}>
            <label>Verde — acima de (dias)<input type="number" min="2" value={thresholds.green_days} onChange={event => setThresholds(previous => ({ ...previous, green_days: event.target.value }))} required /></label>
            <label>Amarelo — atenção a partir de (dias)<input type="number" min="0" value={thresholds.yellow_days} onChange={event => setThresholds(previous => ({ ...previous, yellow_days: event.target.value }))} required /></label>
            <div className="wide validity-threshold-preview">
              <span className="validity-level level-green">Verde</span> acima de {thresholds.green_days} dias
              <span className="validity-level level-yellow">Amarelo</span> de {Number(thresholds.yellow_days) + 1} a {thresholds.green_days} dias
              <span className="validity-level level-orange">Laranja</span> até {thresholds.yellow_days} dias, incluindo vencidos
            </div>
            <div className="wide validity-form-footer"><span>Última alteração: {settings.updated_by_name || 'Padrão do sistema'}</span><button className="btn primary" disabled={saving}>{saving ? 'Salvando...' : 'Salvar classificação'}</button></div>
          </form>
        </div>
      )}
      {view === 'settings' && isAdmin && (
        <div className="panel validity-admin-tools">
          <div className="panel-head">
            <div><h2><ShieldCheck size={18} /> Administração dos dados</h2><p>Estas ações afetam somente os registros operacionais da Gestão de Validade.</p></div>
          </div>
          <div className="validity-admin-actions">
            <div><b>Limpar lotes cadastrados</b><p>Remove os lotes, as movimentações vinculadas e os avisos minimizados desses lotes.</p><button className="btn danger-outline" type="button" disabled={saving} onClick={() => runAdminCleanup('validity_admin_clear_lots', 'Confirma excluir todos os lotes e suas movimentações vinculadas?', 'Lotes e movimentações vinculadas foram removidos.')}>Limpar lotes</button></div>
            <div><b>Limpar histórico de movimentações</b><p>Apaga somente o histórico. Os lotes e seus saldos permanecem cadastrados.</p><button className="btn danger-outline" type="button" disabled={saving} onClick={() => runAdminCleanup('validity_admin_clear_history', 'Confirma apagar todo o histórico de movimentações? Os lotes e saldos serão preservados.', 'Histórico de movimentações limpo. Os lotes foram preservados.')}>Limpar histórico</button></div>
            <div><b>Limpar avisos minimizados</b><p>Restaura os avisos para todos os usuários, sem excluir lotes ou movimentações.</p><button className="btn danger-outline" type="button" disabled={saving} onClick={() => runAdminCleanup('validity_admin_clear_dismissals', 'Confirma limpar os avisos minimizados de todos os usuários?', 'Avisos minimizados removidos.')}>Limpar avisos</button></div>
            <div className="validity-admin-reset"><b>Resetar Gestão de Validade</b><p>Remove todos os lotes, movimentações e avisos minimizados. Preserva os prazos de alerta, medicamentos padronizados, perguntas, opções, usuários e os demais módulos do WITAFARMA.</p><button className="btn danger" type="button" disabled={saving} onClick={() => runAdminCleanup('validity_admin_reset', 'Esta ação apagará todos os dados operacionais da Gestão de Validade. Nenhum medicamento padronizado, pergunta, opção, usuário ou configuração será excluído. Deseja continuar?', 'Gestão de Validade resetada. Configurações e cadastros padronizados foram preservados.', true)}>Resetar Gestão de Validade</button></div>
          </div>
        </div>
      )}

      {withdrawal && (
        <div className="validity-modal-backdrop" role="presentation">
          <form className="validity-modal" onSubmit={submitWithdrawal}>
            <div className="panel-head"><div><h2><ArrowDownToLine size={18} /> Registrar retirada</h2><p>{withdrawal.product_name} · Lote {withdrawal.batch_number}</p></div><button type="button" className="icon-btn" onClick={() => setWithdrawal(null)}><X size={17} /></button></div>
            <div className="validity-balance">Saldo disponível: <b>{numberValue(withdrawal.current_quantity)} {withdrawal.unit_label}</b></div>
            <label>Quantidade retirada<input type="number" min="0.001" max={withdrawal.current_quantity} step="0.001" required value={withdrawForm.quantity} onChange={event => setWithdrawForm(previous => ({ ...previous, quantity: event.target.value }))} /></label>
            <label>Motivo<select value={withdrawForm.reason} onChange={event => setWithdrawForm(previous => ({ ...previous, reason: event.target.value }))}>{REASONS.map(reason => <option key={reason}>{reason}</option>)}</select></label>
            <label>Observação (opcional)<textarea rows="3" value={withdrawForm.notes} onChange={event => setWithdrawForm(previous => ({ ...previous, notes: event.target.value }))} placeholder="Detalhes da retirada" /></label>
            <div className="validity-form-footer"><span>Responsável: <b>{actor.name}</b></span><button className="btn primary" disabled={saving}>{saving ? 'Registrando...' : 'Confirmar retirada'}</button></div>
          </form>
        </div>
      )}
    </section>
  );
}


export function ValidityAlertsPanel({ currentUser, activeUnit = 'central', onOpenModule }) {
  const [lots, setLots] = useState([]);
  const [settings, setSettings] = useState({ green_days: 60, yellow_days: 30 });
  const [dismissals, setDismissals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const actorId = String(currentUser?.id || '');
  const isPharmacist = ['pharmacist', 'admin'].includes(roleValue(currentUser?.role));

  const refresh = useCallback(async () => {
    try {
      const [lotResult, settingResult, dismissalResult] = await Promise.all([
        supabase.from('validity_lots').select('id, pharmacy, product_name, batch_number, expiry_date, current_quantity, unit_label, created_by_name, status').eq('status', 'active').gt('current_quantity', 0).order('expiry_date'),
        supabase.from('validity_alert_settings').select('green_days, yellow_days').eq('id', 1).maybeSingle(),
        supabase.from('validity_alert_dismissals').select('lot_id, dismissed_level').eq('user_id', actorId)
      ]);
      for (const result of [lotResult, settingResult, dismissalResult]) if (result.error) throw result.error;
      setLots(lotResult.data || []);
      setSettings(settingResult.data || { green_days: 60, yellow_days: 30 });
      setDismissals(dismissalResult.data || []);
      setError('');
    } catch (err) {
      setError(err?.message || 'Não foi possível carregar os alertas de validade.');
    } finally {
      setLoading(false);
    }
  }, [actorId]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 30000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const scoped = lots.filter(lot => isPharmacist || lot.pharmacy === activeUnit).map(lot => {
    const days = daysUntil(lot.expiry_date);
    return { ...lot, days, level: classify(days, settings) };
  });
  const visible = scoped.filter(lot => {
    const dismissed = dismissals.find(item => item.lot_id === lot.id);
    return !dismissed || dismissed.dismissed_level !== lot.level;
  });

  const minimize = async lot => {
    try {
      const { error: upsertError } = await supabase.from('validity_alert_dismissals').upsert({
        user_id: actorId,
        lot_id: lot.id,
        dismissed_level: lot.level,
        dismissed_at: new Date().toISOString()
      }, { onConflict: 'user_id,lot_id' });
      if (upsertError) throw upsertError;
      await refresh();
    } catch (err) {
      setError(err?.message || 'Não foi possível minimizar o aviso.');
    }
  };

  if (loading || (!visible.length && !error)) return null;

  return (
    <section className="panel validity-home-alerts">
      <div className="panel-head">
        <div>
          <h2><Bell size={17} /> Alertas de validade</h2>
          <p>Os avisos aparecem conforme a farmácia e o perfil de acesso. Minimizar afeta somente sua conta.</p>
        </div>
        <button className="btn secondary" onClick={onOpenModule}>Abrir Gestão de Validade <ChevronRight size={14} /></button>
      </div>
      {error && <div className="notice"><AlertTriangle size={15} /><span>{error}</span></div>}
      {visible.map(lot => (
        <article className={`validity-home-alert level-${lot.level}`} key={lot.id}>
          <div className="validity-home-alert-info">
            <span className={`validity-level level-${lot.level}`}>{lot.days <= 0 ? 'Vencido' : ({ green: 'Monitoramento', yellow: 'Atenção', orange: 'Prioridade' }[lot.level])}</span>
            <b>{lot.product_name}</b>
            <small>Lote {lot.batch_number} · {pharmacyName(lot.pharmacy)} · {numberValue(lot.current_quantity)} {lot.unit_label}</small>
            <small>{lot.days < 0 ? `Vencido há ${Math.abs(lot.days)} dia(s)` : lot.days === 0 ? 'Vence hoje' : `Vence em ${lot.days} dia(s)`} · Cadastrado por {lot.created_by_name}</small>
          </div>
          <div className="validity-home-alert-actions">
            <button className="btn secondary" onClick={() => minimize(lot)}>Minimizar</button>
          </div>
        </article>
      ))}
      {!visible.length && error && <p>Não foi possível consultar os avisos.</p>}
    </section>
  );
}
