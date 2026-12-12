import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabaseClient';

const unitName = value => {
  const unit = String(value || '').toLowerCase();
  if (unit === 'u2' || unit.includes('cco') || unit.includes('cirurg') || unit.includes('surgery')) return 'Farmácia CCO';
  if (unit === 'u1' || unit.includes('central')) return 'Farmácia Central';
  return value || 'Não informada';
};
const dateValue = record => record?.data_perda || record?.data || record?.created_at || record?.createdAt || record?.data_registro || '';
const dateLabel = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('pt-BR');
};
const statusLabel = value => {
  const status = String(value || '').toUpperCase();
  if (status.includes('PENDENTE')) return 'Pendente de baixa';
  if (status.includes('BAIXAD')) return 'Baixado';
  if (status.includes('CANCEL')) return 'Cancelado';
  return value || 'Não informado';
};

export default function OfflineLossBook() {
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('records');
  const [search, setSearch] = useState('');
  const [unit, setUnit] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error: queryError } = await supabase.from('app_state')
          .select('payload, updated_at').eq('id', 1).maybeSingle();
        if (queryError) throw queryError;
        if (!data?.payload || !Array.isArray(data.payload.records)) {
          throw new Error('Este backup não contém a lista de perdas esperada.');
        }
        if (active) setPayload(data.payload);
      } catch (err) {
        if (active) setError(err?.message || 'Não foi possível ler os dados de perdas deste backup.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const records = payload?.records || [];
  const medications = payload?.medications || [];
  const auditLogs = payload?.auditLogs || [];
  const medicationFor = record => medications.find(item => String(item.id) === String(record.medicamento_id || record.medication_id));
  const filtered = useMemo(() => records.filter(record => {
    const med = medications.find(item => String(item.id) === String(record.medicamento_id || record.medication_id));
    const haystack = [med?.nome_comercial, med?.principio_ativo, med?.codigo, record.motivo,
      record.lote, record.status, record.nome_usuario, record.usuario, record.responsavel]
      .filter(Boolean).join(' ').toLocaleLowerCase('pt-BR');
    const matchesSearch = !search.trim() || haystack.includes(search.trim().toLocaleLowerCase('pt-BR'));
    const matchesUnit = unit === 'ALL' || String(record.unidade_id) === unit;
    const matchesStatus = status === 'ALL' || String(record.status || '').toUpperCase().includes(status);
    return matchesSearch && matchesUnit && matchesStatus;
  }), [records, medications, search, unit, status]);

  const pending = records.filter(record => String(record.status || '').toUpperCase().includes('PENDENTE')).length;
  const completed = records.filter(record => String(record.status || '').toUpperCase().includes('BAIXAD')).length;
  const totalQuantity = records.reduce((sum, record) => sum + (Number(record.quantidade) || 0), 0);

  if (loading) return <div className="panel"><h2>Caderno de Perdas</h2><p>Carregando os registros arquivados…</p></div>;
  if (error) return <div className="panel"><h2>Caderno de Perdas</h2><div className="critical-notice-banner">{error}</div></div>;

  return <div className="panel" style={{ padding: 20 }}>
    <div className="page-heading">
      <div><div className="eyebrow">WITAFARMA · CONSULTA OFFLINE</div><h1>Caderno de Perdas</h1><p>Consulta dos registros existentes no backup. Nenhum dado pode ser gravado neste modo.</p></div>
    </div>
    <div className="grid-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12, marginBottom: 18 }}>
      {[['Registros', records.length], ['Pendentes de baixa', pending], ['Baixados', completed], ['Quantidade total', totalQuantity.toLocaleString('pt-BR')]].map(([label,value]) =>
        <div key={label} className="table-wrap" style={{ padding: 14 }}><small className="muted">{label}</small><div style={{ fontSize: 24, fontWeight: 800 }}>{value}</div></div>
      )}
    </div>
    <div className="action-group" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
      {[['records','Registros'],['audit','Auditoria'],['medications','Medicamentos']].map(([key,label]) =>
        <button key={key} className={'btn '+(tab===key?'primary':'secondary')} onClick={() => {setTab(key);setSelected(null);}}>{label}</button>
      )}
    </div>
    {tab === 'records' && <>
      <div className="form-grid" style={{ marginBottom: 14 }}>
        <input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Pesquisar medicamento, código, motivo ou usuário…" />
        <select value={unit} onChange={event=>setUnit(event.target.value)}><option value="ALL">Todas as farmácias</option><option value="u1">Farmácia Central</option><option value="u2">Farmácia CCO</option></select>
        <select value={status} onChange={event=>setStatus(event.target.value)}><option value="ALL">Todos os status</option><option value="PENDENTE">Pendente de baixa</option><option value="BAIXAD">Baixado</option><option value="CANCEL">Cancelado</option></select>
      </div>
      <p className="muted">Exibindo {filtered.length} de {records.length} registros.</p>
      <div className="table-wrap"><table><thead><tr><th>Data</th><th>Medicamento</th><th>Quantidade</th><th>Farmácia</th><th>Motivo</th><th>Status</th><th>Detalhes</th></tr></thead>
        <tbody>{filtered.map((record,index)=>{const med=medicationFor(record);return <React.Fragment key={record.id||index}>
          <tr><td>{dateLabel(dateValue(record))}</td><td><b>{med?.nome_comercial||record.nome_medicamento||record.medicamento_nome||'Medicamento não identificado'}</b><small style={{display:'block'}}>{med?.codigo||record.codigo||''}</small></td><td>{record.quantidade??'—'}</td><td>{unitName(record.unidade_id||record.unit||record.farmacia)}</td><td>{record.motivo||'—'}</td><td>{statusLabel(record.status)}</td><td><button className="btn secondary" onClick={()=>setSelected(selected===record.id?null:record.id)}> {selected===record.id?'Fechar':'Ver detalhes'} </button></td></tr>
          {selected===record.id&&<tr><td colSpan={7}><div style={{padding:12,background:'var(--surface,#f8fafc)',borderRadius:8,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10}}>
            {Object.entries(record).map(([key,value])=><div key={key}><small className="muted">{key.replace(/_/g,' ')}</small><div style={{overflowWrap:'anywhere'}}>{value===null||value===undefined?'—':typeof value==='object'?JSON.stringify(value):String(value)}</div></div>)}
          </div></td></tr>}
        </React.Fragment>;})}
        {!filtered.length&&<tr><td colSpan={7}>Nenhum registro encontrado com esses filtros.</td></tr>}</tbody></table></div>
    </>}
    {tab === 'audit' && <div className="table-wrap"><table><thead><tr><th>Data</th><th>Usuário</th><th>Ação</th><th>Registro / detalhes</th></tr></thead><tbody>
      {auditLogs.map((log,index)=><tr key={log.id||index}><td>{dateLabel(log.created_at||log.data||log.timestamp)}</td><td>{log.nome_usuario||log.usuario||log.user_name||'—'}</td><td>{log.tipo_acao||log.action||'—'}</td><td>{log.payload_detalhado||log.tabela_afetada||log.dados_novos||'—'}</td></tr>)}
      {!auditLogs.length&&<tr><td colSpan={4}>Este backup não contém eventos de auditoria de perdas.</td></tr>}
    </tbody></table></div>}
    {tab === 'medications' && <div className="table-wrap"><table><thead><tr><th>Código</th><th>Medicamento</th><th>Princípio ativo</th><th>Apresentação</th></tr></thead><tbody>
      {medications.map((med,index)=><tr key={med.id||index}><td>{med.codigo||'—'}</td><td><b>{med.nome_comercial||med.nome||'—'}</b></td><td>{med.principio_ativo||'—'}</td><td>{med.apresentacao||'—'}</td></tr>)}
      {!medications.length&&<tr><td colSpan={4}>Nenhum medicamento foi incluído neste backup.</td></tr>}
    </tbody></table></div>}
  </div>;
}
