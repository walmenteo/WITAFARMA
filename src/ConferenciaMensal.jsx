import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { Activity, Bell, CheckCircle2, ClipboardList, Download, History, Plus, Printer, Save, Settings2, Users, XCircle } from 'lucide-react';

const TABLES = {
  employees: 'pp_monthly_stock_employees',
  items: 'pp_monthly_stock_items',
  periods: 'pp_monthly_stock_periods'
};
const todayISO = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
};
const isoDate = value => {
  const [y,m,d] = String(value || '').slice(0,10).split('-').map(Number);
  return y && m && d ? new Date(y,m-1,d,12) : null;
};
const addDays = (value, days) => {
  const d = isoDate(value); d.setDate(d.getDate()+days);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
const sundayOf = value => {
  const d = isoDate(value); d.setDate(d.getDate()-d.getDay());
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
const br = value => isoDate(value)?.toLocaleDateString('pt-BR') || '—';
const id = () => crypto.randomUUID?.() || String(Date.now()) + Math.random();
const isManager = user => ['admin','pharmacist','farmaceutico'].includes(user?.role);
const isAuxiliary = user => ['assistant','auxiliary','auxiliar'].includes(String(user?.role || '').toLowerCase());
const emptyEntry = () => ({ physical:'', tasy:'', caf:'' });

export default function ConferenciaMensal({ currentUser, users = [], onConferenceSubmitted }) {
  const [tab,setTab] = useState('map');
  const [employees,setEmployees] = useState([]);
  const [items,setItems] = useState([]);
  const [periods,setPeriods] = useState([]);
  const [auditEvents,setAuditEvents] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [employeeUserId,setEmployeeUserId] = useState('');
  const [itemName,setItemName] = useState('');
  const [itemCode,setItemCode] = useState('');
  const [itemPresentation,setItemPresentation] = useState('');
  const [itemMinimum,setItemMinimum] = useState('');
  const [periodEntry,setPeriodEntry] = useState({});
  const [saving,setSaving] = useState(false);
  const [skipReason,setSkipReason] = useState('');
  const [anticipationReason,setAnticipationReason] = useState('');
  const [selectedMonth,setSelectedMonth] = useState(todayISO().slice(0,7));
  const generationLock = useRef(false);
  const manager = isManager(currentUser);
  const today = todayISO();
  const weekStart = sundayOf(today);
  const weekEnd = addDays(weekStart,6);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [e,i,p,a] = await Promise.all([
        ...Object.values(TABLES).map(table => supabase.from(table).select('id,data,updated_at')),
        supabase.from('pp_monthly_stock_audit').select('*').order('created_at',{ascending:false}).limit(500)
      ]);
      for (const result of [e,i,p,a]) if (result.error) throw result.error;
      const unpack = result => (result.data || []).map(row => ({...(row.data || {}),id:row.id}));
      const employeeRows=unpack(e).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'}));
      const itemRows=unpack(i).filter(x=>x.active !== false).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'}));
      const periodRows=unpack(p).sort((a,b)=>a.plannedStart.localeCompare(b.plannedStart));
      setEmployees(employeeRows); setItems(itemRows); setPeriods(periodRows); setAuditEvents(a.data||[]);
      // Gera automaticamente o primeiro período ou o próximo após a entrega, sem botão de start mensal.
      if(employeeRows.length && !generationLock.current){
        generationLock.current=true;
        const monthStart=isoDate(selectedMonth+'-01');
        const monthEnd=new Date(monthStart.getFullYear(),monthStart.getMonth()+1,0,12);
        const lastWeekOfMonth=sundayOf([monthEnd.getFullYear(),String(monthEnd.getMonth()+1).padStart(2,'0'),String(monthEnd.getDate()).padStart(2,'0')].join('-'));
        const latestPlanned=periodRows.map(p=>p.plannedStart).filter(Boolean).sort().slice(-1)[0];
        let cursor=latestPlanned ? addDays(latestPlanned,7) : weekStart;
        if(cursor<weekStart) cursor=weekStart;
        const planned=[...periodRows];
        // Só cria semanas atuais/futuras. Ao abrir um mês futuro, percorre também
        // todos os meses intermediários para não deixar buracos na sequência.
        if(selectedMonth>=today.slice(0,7)){
          while(cursor<=lastWeekOfMonth){
            if(!planned.some(x=>x.plannedStart===cursor)){
              const {data:createdPeriod,error:planError}=await supabase.rpc('pp_monthly_stock_plan_period',{p_period_start:cursor});
              if(planError) throw planError;
              if(!createdPeriod) break;
              planned.push({...createdPeriod,id:createdPeriod.id||cursor});
            }
            cursor=addDays(cursor,7);
          }
        }
        setPeriods(planned.sort((a,b)=>a.plannedStart.localeCompare(b.plannedStart)));
      }
    } catch (err) {
      setError('Não foi possível carregar a Conferência Semanal. Verifique se a migração SQL foi aplicada no Supabase. ' + (err.message || ''));
    } finally { generationLock.current=false; setLoading(false); }
  },[selectedMonth]);
  useEffect(()=>{load();},[load]);

  const write = async (table, record) => {
    const {error:err} = await supabase.from(table).upsert({id:record.id,data:record,updated_at:new Date().toISOString()},{onConflict:'id'});
    if(err) throw err;
  };
  const writeAudit = async event => {
    const {error:err}=await supabase.from('pp_monthly_stock_audit').insert({
      id:id(),
      period_id:event.periodId,
      event_type:event.type,
      actor_user_id:currentUser?.id||null,
      actor_name:currentUser?.name||'Usuário',
      reason:event.reason||null,
      details:event.details||{},
      created_at:new Date().toISOString()
    });
    if(err) throw err;
  };
  const currentPeriod = periods.find(p=>!['submitted','skipped'].includes(p.status) && p.plannedStart <= today && p.dueDate >= today)
    || periods.filter(p=>!['submitted','skipped','scheduled'].includes(p.status) && p.plannedStart <= today).slice(-1)[0];
  const activePeriod = currentPeriod;
  const assignedEmployee = employees.find(e=>e.id===activePeriod?.employeeId);
  const myEmployee = employees.find(e=>e.userId===currentUser?.id);
  const myPeriod = assignedEmployee?.userId === currentUser?.id;
  const activeEmployees = employees.filter(e=>e.active !== false && !((e.unavailable || []).some(u=>u.start <= (activePeriod?.plannedStart || weekStart) && u.end >= (activePeriod?.plannedStart || weekStart))));
  // A geração da escala é automática na sincronização: não existe botão mensal de início.

  const verifyCurrentAssignment = async () => {
    if(!activePeriod) throw new Error('Não há conferência ativa para validar.');
    const {data:latestRow,error:checkError}=await supabase.from(TABLES.periods).select('data').eq('id',activePeriod.id).maybeSingle();
    if(checkError) throw checkError;
    const latest=latestRow?.data;
    if(!latest || latest.employeeId!==activePeriod.employeeId || ['submitted','skipped'].includes(latest.status)){
      throw new Error('Esta conferência foi alterada ou reatribuída pelo farmacêutico. Atualize a tela antes de continuar.');
    }
    return latest;
  };

  const savePeriod = async patch => {
    if(!activePeriod) return false;
    setSaving(true);
    setError('');
    try {
      const latest=await verifyCurrentAssignment();
      const next={...latest,...patch,id:activePeriod.id,updatedAt:new Date().toISOString()};
      await write(TABLES.periods,next);
      setPeriods(old=>old.map(p=>p.id===next.id?next:p));
      return true;
    } catch(err) {
      setError('Falha ao salvar a conferência: '+err.message);
      return false;
    } finally { setSaving(false); }
  };
  const updateEntry = (itemId,field,value) => {
    const next={...periodEntry,[itemId]:{...(periodEntry[itemId]||activePeriod?.entries?.[itemId]||emptyEntry()),[field]:value}};
    setPeriodEntry(next);
  };
  useEffect(()=>{
    if(!activePeriod || assignedEmployee?.userId!==currentUser?.id || activePeriod.status==='submitted') return;
    if(!Object.keys(periodEntry).length) return;
    const timer=setTimeout(()=>savePeriod({entries:{...(activePeriod.entries||{}),...periodEntry},status:'in_progress',startedAt:activePeriod.startedAt||new Date().toISOString(),actualStart:activePeriod.actualStart||today}),500);
    return ()=>clearTimeout(timer);
  // Debounce para não disparar uma gravação no Supabase a cada tecla.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[periodEntry]);
  useEffect(()=>{setPeriodEntry(activePeriod?.entries||{});},[activePeriod?.id]);

  const saveCurrentConference = async () => {
    if(!activePeriod || assignedEmployee?.userId!==currentUser?.id || saving) return;
    const entries={...(activePeriod.entries||{}),...periodEntry};
    const saved=await savePeriod({
      entries,
      status:'in_progress',
      startedAt:activePeriod.startedAt||new Date().toISOString(),
      actualStart:activePeriod.actualStart||today
    });
    if(saved) setNotice('Conferência salva. Ela continua em andamento e ainda não foi concluída.');
  };
  const startConference = saveCurrentConference;
  const submitConference = async () => {
    if(!activePeriod || assignedEmployee?.userId!==currentUser?.id || saving) return;
    if(!items.length){setError('Não há itens cadastrados para esta conferência. A conclusão foi bloqueada.');return;}
    const entries={...(activePeriod.entries||{}),...periodEntry};
    const missing=items.filter(item=>!['physical','tasy','caf'].every(k=>String((entries[item.id]||{})[k]??'').trim()!==''));
    if(missing.length){
      setError('Não é possível concluir: ainda faltam quantidades físicas, do sistema ou CAF. Revise: '+missing.slice(0,5).map(x=>x.name).join(', ')+(missing.length>5?' e mais '+(missing.length-5)+' item(ns).':'.'));
      return;
    }
    setSaving(true);setError('');
    const submittedAt=new Date().toISOString();
    const completed={...activePeriod,entries,status:'submitted',submittedAt,updatedAt:submittedAt,startedAt:activePeriod.startedAt||submittedAt,actualStart:activePeriod.actualStart||today,signature:{
      userId:currentUser.id,
      userName:currentUser.name,
      signedAt:submittedAt,
      method:'button_confirmation'
    }};
    try {
      await verifyCurrentAssignment();
      await write(TABLES.periods,completed);
    } catch(err) {
      setError('Não foi possível concluir a conferência. Os dados não foram confirmados: '+(err.message||'erro desconhecido'));
      setSaving(false);
      return;
    }
    setPeriods(old=>old.map(p=>p.id===completed.id?completed:p));
    setPeriodEntry(entries);
    setNotice('Conferência concluída e confirmação registrada em nome de '+currentUser.name+'.');
    try {
      const submittedRows=items.map(item=>({item,entry:entries[item.id]||emptyEntry()}));
      const alertRows=submittedRows.filter(({item,entry}) => (entry.physical!=='' && entry.tasy!=='' && Number(entry.physical)!==Number(entry.tasy)) || (entry.physical!=='' && (Number(entry.physical)===0 || (item.minimum!==null && item.minimum!==undefined && Number(entry.physical)<=Number(item.minimum)))));
      if(alertRows.length) await onConferenceSubmitted?.({period:completed,employee:assignedEmployee,alerts:alertRows.map(({item,entry})=>({name:item.name,code:item.code,presentation:item.presentation,physical:entry.physical,tasy:entry.tasy,caf:entry.caf,divergence:entry.physical!==''&&entry.tasy!==''&&Number(entry.physical)!==Number(entry.tasy),shortage:entry.physical!==''&&(Number(entry.physical)===0||(item.minimum!==null&&item.minimum!==undefined&&Number(entry.physical)<=Number(item.minimum)))}))});
      await load();
    } catch(err) {
      setError('A conferência foi concluída, mas houve uma falha ao atualizar os alertas ou recarregar os dados: '+(err.message||'erro desconhecido'));
    } finally { setSaving(false); }
  };

  const skipToNextEmployee = async () => {
    if(!manager || !activePeriod || !['assigned','in_progress'].includes(activePeriod.status)) return;
    const reason=skipReason.trim();
    if(!reason){setError('Informe o motivo para pular esta semana.');return;}
    const nextStart=addDays(activePeriod.plannedStart,7);
    const alreadyPlanned=periods.find(p=>p.plannedStart===nextStart);
    if(alreadyPlanned && !['scheduled','assigned'].includes(alreadyPlanned.status)){
      setError('A próxima semana já foi iniciada. Não é seguro substituir uma conferência em andamento.');
      return;
    }
    const ordered=employees.slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'}));
    const currentIndex=ordered.findIndex(e=>e.id===activePeriod.employeeId);
    const nextDue=addDays(nextStart,6);
    const available=ordered.filter((e,index)=>{
      if(e.active===false || e.id===activePeriod.employeeId) return false;
      const unavailable=(e.unavailable||[]).some(u=>u.start<=nextDue && u.end>=nextStart);
      return !unavailable && (currentIndex<0 || index>currentIndex);
    });
    const wrapped=ordered.filter((e,index)=>{
      if(e.active===false || e.id===activePeriod.employeeId) return false;
      const unavailable=(e.unavailable||[]).some(u=>u.start<=nextDue && u.end>=nextStart);
      return !unavailable && (currentIndex>=0 && index<=currentIndex);
    });
    const nextEmployee=[...available,...wrapped][0];
    if(!nextEmployee){setError('Não há outro auxiliar ativo e disponível para assumir a próxima semana.');return;}
    setSaving(true);setError('');
    try{
      const {data:latestRow,error:refreshError}=await supabase.from(TABLES.periods).select('data').eq('id',activePeriod.id).maybeSingle();
      if(refreshError) throw refreshError;
      const latestPeriod={...(latestRow?.data||{}),id:activePeriod.id};
      if(latestPeriod.employeeId!==activePeriod.employeeId||!['assigned','in_progress'].includes(latestPeriod.status)) throw new Error('A conferência foi alterada em outra sessão. Atualize a tela antes de tentar novamente.');
      const now=new Date().toISOString();
      const skipped={...latestPeriod,status:'skipped',skippedAt:now,skippedBy:currentUser.id,skippedByName:currentUser.name,skipReason:reason,updatedAt:now};
      const nextPeriod={id:nextStart,plannedStart:nextStart,actualStart:null,dueDate:nextDue,employeeId:nextEmployee.id,employeeName:nextEmployee.name,status:nextStart<=today?'assigned':'scheduled',startedAt:null,submittedAt:null,signature:null,entries:{},createdAt:now,createdBySkip:true,previousPeriodId:latestPeriod.id};
      const replacementPeriod=alreadyPlanned?{...alreadyPlanned,employeeId:nextEmployee.id,employeeName:nextEmployee.name,reassignedFrom:alreadyPlanned.employeeId,reassignedAt:now,reassignedBy:currentUser.id,reassignmentReason:reason}:nextPeriod;
      await write(TABLES.periods,skipped);
      await write(TABLES.periods,replacementPeriod);
      const latestAfterChange=[...periods.filter(p=>p.id!==skipped.id&&p.id!==replacementPeriod.id),skipped,replacementPeriod].sort((a,b)=>a.plannedStart.localeCompare(b.plannedStart)).slice(-1)[0];
      if(latestAfterChange){
        const {error:cursorError}=await supabase.from('pp_monthly_stock_rotation').upsert({
          id:'global',
          last_employee_id:latestAfterChange.employeeId,
          last_employee_name:latestAfterChange.employeeName,
          updated_at:now
        },{onConflict:'id'});
        if(cursorError) throw cursorError;
      }
      await writeAudit({
        periodId:latestPeriod.id,
        type:'responsible_skipped',
        reason,
        details:{
          previousEmployeeId:latestPeriod.employeeId,
          previousEmployeeName:latestPeriod.employeeName,
          nextEmployeeId:nextEmployee.id,
          nextEmployeeName:nextEmployee.name,
          nextPeriodId:replacementPeriod.id,
          preservedEntries:latestPeriod.entries||{}
        }
      });
      setPeriods(old=>[...old.filter(p=>p.id!==skipped.id&&p.id!==replacementPeriod.id),skipped,replacementPeriod].sort((a,b)=>a.plannedStart.localeCompare(b.plannedStart)));
      setPeriodEntry({});
      setSkipReason('');
      setNotice('Semana marcada como não concluída. Os lançamentos parciais foram preservados no histórico, e '+nextEmployee.name+' assumirá a semana de '+br(nextStart)+'.');
    }catch(err){setError('Não foi possível pular a semana: '+err.message);}
    finally{setSaving(false);}
  };

  const anticipateResponsibleChange = async () => {
    if(!manager || !activePeriod || !['assigned','in_progress'].includes(activePeriod.status)) return;
    const reason=anticipationReason.trim();
    if(!reason){setError('Informe o motivo para antecipar a troca do responsável.');return;}
    const ordered=employees.slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'}));
    const currentIndex=ordered.findIndex(e=>e.id===activePeriod.employeeId);
    const due=activePeriod.dueDate||addDays(activePeriod.plannedStart,6);
    const eligible=ordered.filter(e=>e.active!==false&&e.id!==activePeriod.employeeId&&!((e.unavailable||[]).some(u=>u.start<=due&&u.end>=today)));
    const after=eligible.filter(e=>ordered.findIndex(x=>x.id===e.id)>currentIndex);
    const before=eligible.filter(e=>ordered.findIndex(x=>x.id===e.id)<=currentIndex);
    const nextEmployee=[...after,...before][0];
    if(!nextEmployee){setError('Não há outro auxiliar ativo e disponível para assumir esta conferência.');return;}
    setSaving(true);setError('');
    try{
      const {data:latestRow,error:refreshError}=await supabase.from(TABLES.periods).select('data').eq('id',activePeriod.id).maybeSingle();
      if(refreshError) throw refreshError;
      const latestPeriod={...(latestRow?.data||{}),id:activePeriod.id};
      if(latestPeriod.employeeId!==activePeriod.employeeId||!['assigned','in_progress'].includes(latestPeriod.status)) throw new Error('A conferência foi alterada em outra sessão. Atualize a tela antes de tentar novamente.');
      const now=new Date().toISOString();
      const reassigned={
        ...latestPeriod,
        employeeId:nextEmployee.id,
        employeeName:nextEmployee.name,
        reassignedFrom:activePeriod.employeeId,
        reassignedFromName:activePeriod.employeeName,
        reassignedAt:now,
        reassignedBy:currentUser.id,
        reassignedByName:currentUser.name,
        reassignmentReason:reason,
        status:activePeriod.status==='assigned'?'assigned':'in_progress',
        entries:latestPeriod.entries||{},
        updatedAt:now
      };
      await write(TABLES.periods,reassigned);
      await writeAudit({
        periodId:activePeriod.id,
        type:'responsible_change_anticipated',
        reason,
        details:{
          previousEmployeeId:latestPeriod.employeeId,
          previousEmployeeName:latestPeriod.employeeName,
          nextEmployeeId:nextEmployee.id,
          nextEmployeeName:nextEmployee.name,
          preservedEntries:latestPeriod.entries||{}
        }
      });
      setPeriods(old=>old.map(p=>p.id===reassigned.id?reassigned:p));
      setPeriodEntry(reassigned.entries||{});
      setAnticipationReason('');
      setNotice('Troca antecipada registrada. '+nextEmployee.name+' assumiu a conferência atual e os lançamentos anteriores foram preservados.');
    }catch(err){setError('Não foi possível antecipar a troca: '+err.message);}
    finally{setSaving(false);}
  };

  const addEmployee = async () => {
    const linkedUser=users.find(u=>u.id===employeeUserId && isAuxiliary(u));
    if(!manager || !linkedUser) return;
    if(employees.some(e=>e.userId===linkedUser.id)){setError('Esse auxiliar já está cadastrado. Para voltar a incluí-lo na escala, reative o cadastro existente.');return;}
    const record={id:id(),userId:linkedUser.id,name:linkedUser.name,active:true,unavailable:[],createdAt:new Date().toISOString()};
    try{await write(TABLES.employees,record);setEmployeeUserId('');await load();}
    catch(err){setError(err.message);}
  };
  const toggleEmployee = async employee => {
    if(!manager) return;
    await write(TABLES.employees,{...employee,active:employee.active===false});
    await load();
  };
  const addItem = async () => {
    if(!manager || !itemName.trim() || !itemCode.trim()) return;
    const record={id:id(),name:itemName.trim(),code:itemCode.trim(),presentation:itemPresentation.trim(),minimum:itemMinimum===''?null:Number(itemMinimum),active:true,createdAt:new Date().toISOString()};
    try{await write(TABLES.items,record);setItemName('');setItemCode('');setItemPresentation('');setItemMinimum('');await load();}
    catch(err){setError(err.message);}
  };
  const setUnavailable = async (employee,start,end,reason) => {
    if(!manager || !start || !end || end<start) return;
    await write(TABLES.employees,{...employee,unavailable:[...(employee.unavailable||[]),{id:id(),start,end,reason}]});
    await load();
  };
  const openPrint = () => window.print();
  const rows = useMemo(()=>items.map(item=>({item,entry:activePeriod?.entries?.[item.id]||periodEntry[item.id]||emptyEntry()})),[items,activePeriod?.entries,periodEntry]);
  const monthlyMapRows = useMemo(() => {
    const firstWeek = sundayOf(selectedMonth + '-01');
    const lastDay = new Date(Number(selectedMonth.slice(0,4)), Number(selectedMonth.slice(5,7)), 0, 12);
    const lastWeek = sundayOf([lastDay.getFullYear(), String(lastDay.getMonth()+1).padStart(2,'0'), String(lastDay.getDate()).padStart(2,'0')].join('-'));
    const result = [];
    for (let cursor = firstWeek, index = 1; cursor <= lastWeek; cursor = addDays(cursor, 7), index++) {
      const period = periods.find(p => p.plannedStart === cursor) || null;
      result.push({ weekStart: cursor, index, period });
    }
    return result;
  }, [periods, selectedMonth]);

  const visibleMapRows = manager ? monthlyMapRows : monthlyMapRows.filter(({period})=>period?.employeeId===myEmployee?.id);

  const divergences = rows.filter(({entry})=>entry.physical!=='' && entry.tasy!=='' && Number(entry.physical)!==Number(entry.tasy));
  const shortages = rows.filter(({item,entry})=>entry.physical!=='' && (Number(entry.physical)===0 || (item.minimum!==null && item.minimum!==undefined && Number(entry.physical)<=Number(item.minimum))));

  return <div className="panel" style={{padding:20}}>
    <div className="page-heading"><div><div className="eyebrow">WITAFARMA · FARMÁCIA CCO</div><h1>Conferência Semanal — Centro Cirúrgico</h1><p>Escala contínua, conferência de estoque e acompanhamento farmacêutico.</p></div><button className="btn secondary" onClick={openPrint}><Printer size={16}/> Imprimir mapa</button></div>
    {error&&<div className="critical-notice-banner" role="alert">{error}</div>}{notice&&<div className="incoming-message-banner">{notice}</div>}
    {myPeriod&&activePeriod.status==='assigned'&&<div className="critical-notice-banner"><b>Esta semana é sua, {currentUser.name}!</b><p>Você foi escalado para conferir os materiais e medicamentos de extrema importância da Farmácia do Centro Cirúrgico. Acesse o mapa e comece quando puder.</p></div>}
    {myPeriod&&activePeriod.status==='in_progress'&&(()=>{const left=Math.round((isoDate(activePeriod.dueDate)-isoDate(today))/86400000);return left<=1?<div className="incoming-message-banner"><b>Conferência pendente:</b> {left===1?'falta um dia para o encerramento previsto.':'o prazo previsto terminou e sua conferência ainda não foi enviada.'} Retorne ao mapa e finalize sua checagem.</div>:null})()}
    <div className="action-group" style={{flexWrap:'wrap',marginBottom:16}}>
      {[['map','Mapa semanal',ClipboardList],['cadastros','Cadastros',Users],['history','Histórico',History],['audit','Auditoria',Activity]].filter(([key])=>(key!=='audit'&&key!=='cadastros')||manager).map(([key,label,Icon])=><button key={key} className={'btn '+(tab===key?'primary':'secondary')} onClick={()=>setTab(key)}><Icon size={15}/>{label}</button>)}
      <button className="btn secondary" onClick={load}>Atualizar</button>
    </div>
    {loading?<p>Carregando dados...</p>:<>
      {tab==='map'&&<div className="table-wrap">
        <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap',marginBottom:12}}><div><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap',marginBottom:12}}><div><h2>{manager?'Mapa de semanas e responsáveis':'Minhas conferências semanais'}</h2><p className="muted">{manager?'Planejamento semanal completo, domingo a sábado.':'Exibindo somente as conferências atribuídas à sua conta.'}</p></div><div className="action-group"><button className="btn secondary" onClick={()=>setSelectedMonth(m=>{const d=isoDate(m+'-01');d.setMonth(d.getMonth()-1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');})}>Mês anterior</button><b>{isoDate(selectedMonth+'-01')?.toLocaleDateString('pt-BR',{month:'long',year:'numeric'})}</b><button className="btn secondary" onClick={()=>setSelectedMonth(m=>{const d=isoDate(m+'-01');d.setMonth(d.getMonth()+1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');})}>Próximo mês</button></div></div><div className="table-wrap" style={{marginBottom:20}}><table><thead><tr><th>Semana</th><th>Responsável</th><th>Período</th><th>Situação</th><th>Entrega / motivo</th></tr></thead><tbody>{visibleMapRows.map(({weekStart,index,period:p})=><tr key={'plan-'+weekStart}><td>{'Semana '+index}</td><td><b>{p?(p.employeeName||employees.find(e=>e.id===p.employeeId)?.name||'—'):'—'}</b></td><td>{br(weekStart)} a {br(addDays(weekStart,6))}</td><td>{!p?'Não planejada':p.status==='submitted'?'Entregue':p.status==='in_progress'?'Em andamento':p.status==='skipped'?'Interrompida / pulada':p.status==='scheduled'?'Programada':'Aguardando início'}</td><td>{!p?'—':p.status==='skipped'?(p.skippedByName+' · '+p.skipReason):p.submittedAt?new Date(p.submittedAt).toLocaleString('pt-BR'):'—'}</td></tr>)}{!visibleMapRows.length&&<tr><td colSpan={5}>Nenhuma conferência atribuída a você neste mês.</td></tr>}</tbody></table></div>{selectedMonth===today.slice(0,7)&&(manager||myPeriod)&&<><h2>Conferência da semana atual</h2><p className="muted">Período semanal: {activePeriod?br(activePeriod.plannedStart)+' a '+br(activePeriod.dueDate):br(weekStart)+' a '+br(weekEnd)}</p><p className="muted">Responsável: <b>{assignedEmployee?.name||'Escala ainda não gerada'}</b> · Situação: <b>{activePeriod?.status==='submitted'?'Entregue':activePeriod?.status==='in_progress'?'Em andamento':activePeriod?.status==='skipped'?'Interrompida / pulada':'Aguardando início'}</b></p></>}</div>{manager&&<span className="muted">O planejamento semanal fica salvo e pode ser consultado pela navegação acima.</span>}</div>
        {(manager||myPeriod)?<table><thead><tr><th>Material / medicamento</th><th>Código Tasy</th><th>Apresentação</th><th>Físico</th><th>Sistema</th><th>CAF</th></tr></thead><tbody>
          {rows.map(({item,entry})=><tr key={item.id}><td><b>{item.name}</b>{item.minimum!==null&&item.minimum!==undefined&&<small style={{display:'block'}}>Mínimo: {item.minimum}</small>}</td><td>{item.code}</td><td>{item.presentation||'—'}</td>{['physical','tasy','caf'].map(field=><td key={field}>{myPeriod&&activePeriod.status!=='submitted'?<input type="number" min="0" step="any" value={entry[field]??''} onChange={e=>updateEntry(item.id,field,e.target.value)} style={{width:82}}/>:entry[field]||'—'}</td>)}</tr>)}
        </tbody></table>:<div className="notice info"><b>Conferência de outro responsável</b><p>Esta conferência está atribuída a outro responsável. Os lançamentos ficam disponíveis somente para o responsável e para o farmacêutico.</p></div>}
        {!activePeriod&&(manager?<p>Nenhuma escala ativa. Cadastre funcionários para gerar o primeiro período.</p>:<p>Não há conferência ativa atribuída à sua conta nesta semana.</p>)}
        {myPeriod&&activePeriod.status!=='submitted'&&<div style={{marginTop:18,padding:16,background:'#f8fafc',borderRadius:10}}>
          <p><b>{activePeriod.status==='assigned'?'Sua semana chegou.':'Continue sua conferência de onde parou.'}</b> Os campos são salvos automaticamente. Você pode sair e retornar em outro plantão.</p>
          <p className="muted" style={{marginBottom:10}}>Atenção: clique em <b>Confirmar e concluir</b> somente depois de conferir e preencher todos os campos de todos os itens. A conclusão é bloqueada se houver qualquer quantidade pendente.</p>
          <div className="action-group">
            <button className="btn secondary" onClick={saveCurrentConference} disabled={saving}><Save size={15}/> Salvar</button>
            <button className="btn primary" onClick={submitConference} disabled={saving}><CheckCircle2 size={15}/> Confirmar e concluir</button>
          </div>
        </div>}
        {manager&&activePeriod&&['assigned','in_progress'].includes(activePeriod.status)&&<section className="table-wrap" style={{marginTop:16,padding:16}}>
          <h3>Pular esta semana e seguir a escala</h3>
          <p className="muted">Use quando a conferência desta semana não puder ser concluída. A semana atual fica registrada como não concluída, os lançamentos parciais são preservados e o próximo responsável assume a semana seguinte.</p>
          <textarea value={skipReason} onChange={e=>setSkipReason(e.target.value)} placeholder="Motivo da troca (ex.: atestado a partir de sexta-feira)" rows={2} style={{width:'100%',maxWidth:560}} />
          <div className="action-group" style={{marginTop:8}}>
            <button className="btn secondary" disabled={saving||!skipReason.trim()} onClick={skipToNextEmployee}>Pular esta semana</button>
          </div>
        </section>}
        {manager&&activePeriod&&['assigned','in_progress'].includes(activePeriod.status)&&<section className="table-wrap" style={{marginTop:16,padding:16}}>
          <h3>Substituir responsável desta semana</h3>
          <p className="muted">Use quando outra pessoa precisar terminar a conferência atual. O próximo auxiliar assume esta mesma semana, com os lançamentos já realizados preservados e a troca registrada na auditoria.</p>
          <textarea value={anticipationReason} onChange={e=>setAnticipationReason(e.target.value)} placeholder="Justificativa da troca antecipada" rows={2} style={{width:'100%',maxWidth:560}} />
          <div className="action-group" style={{marginTop:8}}>
            <button className="btn secondary" disabled={saving||!anticipationReason.trim()} onClick={anticipateResponsibleChange}>Passar esta conferência ao próximo auxiliar</button>
          </div>
        </section>}
        {manager&&<div className="action-group" style={{marginTop:14}}><span className="muted">Divergências físico × sistema: <b>{divergences.length}</b> · Estoque zerado/baixo: <b>{shortages.length}</b></span></div>}
      </div>}
      {tab==='cadastros'&&<div className="conference-settings-grid">
        {manager?<>
          <section className="table-wrap" style={{padding:16,marginBottom:18}}>
            <h2>Funcionários auxiliares</h2>
            <p className="muted">Cadastre somente usuários com perfil Auxiliar. Os nomes ficam em ordem alfabética e cada conta pode ser vinculada uma única vez.</p>
            <div className="action-group" style={{alignItems:'center'}}>
              <select value={employeeUserId} onChange={e=>setEmployeeUserId(e.target.value)} style={{minWidth:260}}>
                <option value="">Selecione um auxiliar para cadastrar</option>
                {users.filter(u=>u.active!==false && isAuxiliary(u) && !employees.some(e=>e.userId===u.id)).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'})).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <button className="btn primary" disabled={!employeeUserId} onClick={addEmployee}><Plus size={15}/> Adicionar auxiliar</button>
            </div>
            <div className="table-wrap">
              <table><thead><tr><th>Funcionário</th><th>Situação</th><th>Indisponibilidade</th><th>Ação</th></tr></thead>
                <tbody>{employees.slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR',{sensitivity:'base'})).map(e=><tr key={e.id}>
                  <td><b>{e.name}</b></td><td>{e.active===false?'Inativo':'Ativo'}</td>
                  <td>{(e.unavailable||[]).map(u=>u.reason+': '+br(u.start)+' a '+br(u.end)).join(' · ')||'—'}</td>
                  <td><button className="btn secondary" onClick={()=>toggleEmployee(e)}>{e.active===false?'Reativar':'Inativar'}</button></td>
                </tr>)}</tbody>
              </table>
            </div>
            <EmployeeAbsence employees={employees} onSave={setUnavailable}/>
          </section>
          <section className="table-wrap" style={{padding:16}}>
            <h2>Materiais e medicamentos</h2>
            <p className="muted">Cadastre e mantenha os itens que entram na conferência semanal.</p>
            <div className="form-grid">
              <input placeholder="Nome do item" value={itemName} onChange={e=>setItemName(e.target.value)}/>
              <input placeholder="Código Tasy" value={itemCode} onChange={e=>setItemCode(e.target.value)}/>
              <input placeholder="Apresentação / tamanho" value={itemPresentation} onChange={e=>setItemPresentation(e.target.value)}/>
              <input type="number" placeholder="Quantidade mínima (opcional)" value={itemMinimum} onChange={e=>setItemMinimum(e.target.value)}/>
            </div>
            <button className="btn primary" style={{marginTop:10}} onClick={addItem}><Plus size={15}/> Cadastrar item</button>
            <div className="table-wrap">
              <table><thead><tr><th>Item</th><th>Código Tasy</th><th>Apresentação</th><th>Mínimo</th></tr></thead>
                <tbody>{items.map(i=><tr key={i.id}><td>{i.name}</td><td>{i.code}</td><td>{i.presentation||'—'}</td><td>{i.minimum??'Não definido'}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
        </>:<p>Área administrativa disponível para farmacêuticos.</p>}
      </div>}
      {tab==='history'&&<div><h2>Histórico das conferências</h2><div className="table-wrap"><table><thead><tr><th>Semana prevista</th><th>Responsável</th><th>Início efetivo</th><th>Entrega</th><th>Confirmação</th><th>Situação</th><th>Troca / motivo</th></tr></thead><tbody>{periods.filter(p=>manager||p.employeeId===myEmployee?.id).map(p=><tr key={p.id}><td>{br(p.plannedStart)} a {br(p.dueDate)}</td><td>{p.employeeName}</td><td>{br(p.actualStart)}</td><td>{p.submittedAt?new Date(p.submittedAt).toLocaleString('pt-BR'):'—'}</td><td>{p.signature?.userName||'—'}</td><td>{p.status==='skipped'?'Não concluída / pulada':p.status}</td><td>{p.status==='skipped'?(p.skippedByName+' · '+p.skipReason):p.reassignmentReason||'—'}</td></tr>)}</tbody></table></div></div>}
      {tab==='audit'&&manager&&<div><h2>Auditoria de alterações</h2><p className="muted">Registro independente das trocas e alterações de responsável. Exibindo até 500 eventos mais recentes.</p><div className="table-wrap"><table><thead><tr><th>Data / hora</th><th>Evento</th><th>Semana</th><th>Responsável pela ação</th><th>Justificativa</th><th>Detalhes</th></tr></thead><tbody>{auditEvents.map(event=><tr key={event.id}><td>{event.created_at?new Date(event.created_at).toLocaleString('pt-BR'):'—'}</td><td>{event.event_type==='responsible_skipped'?'Responsável pulado':event.event_type==='responsible_change_anticipated'?'Troca antecipada':'Alteração'}</td><td>{br(event.period_id)}</td><td>{event.actor_name||'—'}</td><td>{event.reason||'—'}</td><td>{event.details?.previousEmployeeName||'—'} → {event.details?.nextEmployeeName||'—'}</td></tr>)}</tbody></table>{!auditEvents.length&&<p>Nenhuma alteração auditada até o momento.</p>}</div></div>}
    </>}
    <style>{`
      @media print { body * { visibility:hidden!important } .panel, .panel * {visibility:visible!important} .panel {position:absolute!important;inset:0!important;width:100%!important;border:0!important;box-shadow:none!important} .page-heading button,.action-group,.critical-notice-banner,.incoming-message-banner {display:none!important} table{font-size:9px!important} input{border:0!important;width:48px!important} }
    `}</style>
  </div>;
}

function EmployeeAbsence({employees,onSave}) {
  const [employeeId,setEmployeeId]=useState('');
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const [reason,setReason]=useState('Férias');
  const selected=employees.find(e=>e.id===employeeId);
  return <div className="panel" style={{marginTop:16,padding:14}}><h3>Registrar indisponibilidade</h3><div className="form-grid"><select value={employeeId} onChange={e=>setEmployeeId(e.target.value)}><option value="">Selecione o funcionário</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select><select value={reason} onChange={e=>setReason(e.target.value)}><option>Férias</option><option>Atestado</option><option>Afastamento</option><option>Outro</option></select><label>Início<input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label><label>Retorno<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></div><button className="btn secondary" disabled={!selected||!start||!end} onClick={()=>onSave(selected,start,end,reason)}>Salvar período</button></div>;
}
