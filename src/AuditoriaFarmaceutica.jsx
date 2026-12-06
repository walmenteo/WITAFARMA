import React, { useEffect, useMemo, useState } from 'react';
import { fetchCollection, upsertItem } from './supabaseClient';
import { Activity, Plus, ClipboardCheck, ClipboardList, LayoutDashboard, FileText, Pencil, Trash2, CalendarDays, Save, X, Download, ArrowLeft } from 'lucide-react';

const KEY='witafarma_auditoria_farmaceutica_v1';
const uid=()=>crypto.randomUUID?.()||('aud-'+Date.now()+'-'+Math.random());
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const monthOf=d=>String(d||'').slice(0,7);
const brDate=d=>d?new Date(d+'T12:00:00').toLocaleDateString('pt-BR'):'—';
const normalizeText=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const sectorKey=value=>normalizeText(value||'Sem setor')||'sem setor';
const sectorLabel=(current,candidate)=>{
 const a=String(current||'Sem setor'),b=String(candidate||'Sem setor');
 return /[áéíóúãõâêôç]/i.test(b)&&!/[áéíóúãõâêôç]/i.test(a)?b:a;
};
const assetIdentity=asset=>{
 const code=normalizeText(asset?.code);
 return code?'patrimonio:'+code:'setor-equipamento:'+sectorKey(asset?.sector)+'|'+normalizeText(asset?.name);
};
const initialQuestions=[
['Lacre e rastreabilidade','1.1','Lacre anterior íntegro e com numeração idêntica ao último registro de controle.'],
['Lacre e rastreabilidade','1.2','Planilha/lista fixa de padronização anexada ao carrinho e devidamente atualizada.'],
['Lacre e rastreabilidade','1.3','Conferência mensal realizada pela enfermagem'],
['Estrutura física, limpeza e organização','2.1','Estrutura externa, gavetas, divisórias e rodízios limpos, íntegros e sem avarias.'],
['Estrutura física, limpeza e organização','2.2','Travas das gavetas e freios dos rodízios funcionando adequadamente.'],
['Estrutura física, limpeza e organização','2.3','Itens organizados conforme o mapa/esquema visual das gavetas, sem mistura entre compartimentos.'],
['Estrutura física, limpeza e organização','2.4','Localização do carrinho desobstruída e de fácil acesso na unidade.'],
['Medicamentos e soluções (qualidade e padronização)','3.1','Quantitativo de todos os medicamentos e soluções exatamente igual à lista padrão da unidade.'],
['Medicamentos e soluções (qualidade e padronização)','3.2','Ausência de medicamentos vencidos ou dentro da faixa de recolhimento preventivo (ex: < 90 dias). EXCESSÃO DOS SINALIZADOS PELA FARMÁCIA'],
['Medicamentos e soluções (qualidade e padronização)','3.3','Etiqueta ou embalagem de rastreabilidade  primárias íntegras'],
['Medicamentos e soluções (qualidade e padronização)','3.4','Embalagens primárias íntegras, legíveis e sem sinais de alteração física (turbidez, precipitação, violação).'],
['Medicamentos e soluções (qualidade e padronização)','3.5','Medicamentos de Alta Vigilância (MAV) segregados e com identificação visual de alerta (etiqueta vermelha).'],
['Medicamentos e soluções (qualidade e padronização)','3.6','Medicamentos sujeitos a controle especial (Portaria 344/98) conferidos e armazenados em local próprio.'],
['Medicamentos e soluções (qualidade e padronização)','3.7','Ausência de medicamentos não padronizados ou excedentes deixados no interior do carrinho.'],
['Materiais médico-hospitalares (competência farmácia)','4.1','Quantitativo dos materiais e descartáveis conforme a padronização estabelecida.'],
['Materiais médico-hospitalares (competência farmácia)','4.2','Ausência de materiais vencidos ou com validade próxima ao limite institucional.'],
['Materiais médico-hospitalares (competência farmácia)','4.3','Embalagens estéreis íntegras, secas e sem perfurações ou sinais de violação.']
].map((q,i)=>({id:'q'+(i+1),category:q[0],code:q[1],text:q[2],active:true}));
const seed=()=>({modalities:[],questions:{},assets:[],audits:[]});
const load=()=>{try{const v=JSON.parse(localStorage.getItem(KEY)||'null');return v&&Array.isArray(v.modalities)?{...seed(),...v,questions:v.questions||{},assets:v.assets||[],audits:v.audits||[]}:seed()}catch{return seed()}};
const css={
 page:{display:'flex',flexDirection:'column',gap:16,color:'#20334b'},
 head:{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'},
 card:{background:'#fff',border:'1px solid #e2eaf1',borderRadius:13,padding:17,boxShadow:'0 3px 12px #183b5a08'},
 grid:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:12},
 row:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'},
 muted:{fontSize:12,color:'#71839a'},
 input:{width:'100%',boxSizing:'border-box',border:'1px solid #d7e1eb',borderRadius:8,padding:'10px 11px',fontSize:13,color:'#20334b',background:'#fff'},
 label:{display:'flex',flexDirection:'column',gap:6,fontSize:11,fontWeight:700,color:'#536980'},
 button:{border:'1px solid #d7e2ec',background:'#fff',color:'#31506b',borderRadius:9,padding:'9px 12px',display:'inline-flex',alignItems:'center',gap:7,cursor:'pointer',fontWeight:700,fontSize:12},
 primary:{background:'#247eac',borderColor:'#247eac',color:'#fff'},
 tab:{border:'1px solid #dce6ef',background:'#fff',borderRadius:9,padding:'10px 13px',color:'#486078',display:'inline-flex',gap:8,alignItems:'center',cursor:'pointer',fontWeight:700,fontSize:12},
 stat:{background:'#f5f9fc',border:'1px solid #e5edf4',borderRadius:11,padding:14}
};
const Field=({label,children})=><label style={css.label}><span>{label}</span>{children}</label>;
const Btn=({children,onClick,primary=false,disabled=false})=><button disabled={disabled} onClick={onClick} style={{...css.button,...(primary?css.primary:{}),opacity:disabled ? 0.5 : 1}}>{children}</button>;

export function AuditoriaFarmaceutica({currentUser, mode='manage', onBack}){
 const [data,setData]=useState(seed),[cloudReady,setCloudReady]=useState(false),[syncStatus,setSyncStatus]=useState('Conectando ao banco...'),[tab,setTab]=useState(mode==='start'?'start':'modalities'),[activeId,setActiveId]=useState(''),[selectedAssetId,setSelectedAssetId]=useState('');
 const [modName,setModName]=useState(''),[modDesc,setModDesc]=useState(''),[editMod,setEditMod]=useState(null);
 const [qText,setQText]=useState(''),[qCategory,setQCategory]=useState(''),[editQ,setEditQ]=useState(null);
 const [assetSector,setAssetSector]=useState(''),[assetName,setAssetName]=useState(''),[assetCode,setAssetCode]=useState(''),[editingAssetId,setEditingAssetId]=useState(null);
 const [draft,setDraft]=useState(null),[month,setMonth]=useState(monthOf(today())),[selectedMods,setSelectedMods]=useState([]),[search,setSearch]=useState(''),[dashboardSector,setDashboardSector]=useState('Todos');
 useEffect(()=>{
  let alive=true;
  (async()=>{
   try{
    const rows=await fetchCollection('pp_pharmacy_audit_state');
    const remote=rows.find(x=>x.id==='global');
    if(!alive)return;
    if(remote&&Array.isArray(remote.modalities)){
     setData({...seed(),...remote,questions:remote.questions||{},assets:remote.assets||[],audits:remote.audits||[]});
     localStorage.setItem(KEY,JSON.stringify(remote));
    }else{
     const local=load();
     setData(local);
    }
    setSyncStatus('Conectado ao Supabase');
    setCloudReady(true);
   }catch(error){
    if(!alive)return;
    setData(load());
    setSyncStatus('Sem conexão com o banco: '+(error?.message||'erro ao carregar'));
   }
  })();
  return()=>{alive=false};
 },[]);
 useEffect(()=>{
  localStorage.setItem(KEY,JSON.stringify(data));
  if(!cloudReady)return;
  const timer=setTimeout(async()=>{
   try{
    await upsertItem('pp_pharmacy_audit_state',{id:'global',...data});
    setSyncStatus('Sincronizado com Supabase');
   }catch(error){
    setSyncStatus('Falha ao sincronizar: '+(error?.message||'erro ao salvar'));
   }
  },500);
  return()=>clearTimeout(timer);
 },[data,cloudReady]);
 useEffect(()=>{
  const currentExists=data.modalities.some(x=>String(x.id)===String(activeId));
  if(currentExists)return;
  const next=data.modalities.find(x=>x.active!==false)||data.modalities[0];
  const nextId=next?.id||'';
  if(nextId!==activeId)setActiveId(nextId);
 },[data.modalities,activeId]);
 const modality=data.modalities.find(x=>String(x.id)===String(activeId))||data.modalities.find(x=>x.active!==false)||data.modalities[0];
 const questions=modality?(data.questions[modality.id]||[]):[];
 const assets=data.assets.filter(x=>String(x.modalityId)===String(modality?.id||activeId)&&x.active!==false);
 const auditModalityId=audit=>{
  const exact=data.modalities.find(x=>String(x.id)===String(audit.modalityId));
  if(exact)return exact.id;
  const name=normalizeText(audit.modalityName);
  if(!name)return null;
  const matches=data.modalities.filter(x=>normalizeText(x.name)===name);
  return matches.length===1?matches[0].id:null;
 };
 const auditModalityName=audit=>data.modalities.find(x=>String(x.id)===String(audit.modalityId))?.name||audit.modalityName||'Modalidade não identificada';
 const monthAudits=data.audits.filter(x=>(x.month||monthOf(x.date))===month&&selectedMods.includes(auditModalityId(x)));
 const rawSelectedAssets=data.assets.filter(x=>selectedMods.includes(x.modalityId)&&x.active!==false);
 const selectedAssetMap=new Map();
 rawSelectedAssets.forEach(asset=>{
  const key=assetIdentity(asset);
  const existing=selectedAssetMap.get(key);
  if(!existing)selectedAssetMap.set(key,{...asset,_identity:key});
  else selectedAssetMap.set(key,{...existing,sector:sectorLabel(existing.sector,asset.sector),code:existing.code||asset.code});
 });
 const selectedAssets=[...selectedAssetMap.values()];
 const auditIdentity=audit=>{
  const linkedAsset=data.assets.find(asset=>asset.id===audit.assetId);
  return linkedAsset?assetIdentity(linkedAsset):'setor-equipamento:'+sectorKey(audit.sector)+'|'+normalizeText(audit.assetName);
 };
 const auditedAssetKeys=new Set(monthAudits.map(auditIdentity));
 const completedAssets=selectedAssets.filter(asset=>auditedAssetKeys.has(asset._identity));
 const pendingAssets=selectedAssets.filter(asset=>!auditedAssetKeys.has(asset._identity));



 const totals=useMemo(()=>({done:monthAudits.length,approved:monthAudits.filter(x=>x.conclusion==='Aprovado').length,remarks:monthAudits.filter(x=>x.conclusion==='Aprovado com ressalvas').length,rejected:monthAudits.filter(x=>x.conclusion==='Reprovado').length,conforming:monthAudits.reduce((n,x)=>n+x.answers.filter(a=>a.value==='C').length,0),nc:monthAudits.reduce((n,x)=>n+x.answers.filter(a=>a.value==='NC').length,0),blank:monthAudits.reduce((n,x)=>n+x.answers.filter(a=>!a.value).length,0)}),[monthAudits]);

 const totalItems=totals.conforming+totals.nc+totals.blank;
 const complianceRate=totalItems?Math.round(100*totals.conforming/totalItems):0;
 const coverageRate=selectedAssets.length?Math.round(100*completedAssets.length/selectedAssets.length):0;
 const sectorMetrics=useMemo(()=>{
  const sectorNames=new Map();
  [...selectedAssets.map(a=>a.sector||'Sem setor'),...monthAudits.map(a=>a.sector||'Sem setor')].forEach(name=>{
   const key=sectorKey(name),current=sectorNames.get(key);
   sectorNames.set(key,current?sectorLabel(current,name):name);
  });
  return [...sectorNames.entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR')).map(([key,name])=>{
   const sectorAssets=selectedAssets.filter(a=>sectorKey(a.sector)===key);
   const rows=monthAudits.filter(a=>sectorKey(a.sector)===key);
   const completedKeys=new Set(rows.map(auditIdentity));

   const conforming=rows.reduce((n,a)=>n+(a.answers||[]).filter(x=>x.value==='C').length,0);
   const nc=rows.reduce((n,a)=>n+(a.answers||[]).filter(x=>x.value==='NC').length,0);
   const blank=rows.reduce((n,a)=>n+(a.answers||[]).filter(x=>!x.value).length,0);
   const items=conforming+nc+blank;
   return {name,assets:sectorAssets.length,audits:rows.length,pending:sectorAssets.filter(a=>!completedKeys.has(a._identity)).length,approved:rows.filter(a=>a.conclusion==='Aprovado').length,remarks:rows.filter(a=>a.conclusion==='Aprovado com ressalvas').length,rejected:rows.filter(a=>a.conclusion==='Reprovado').length,conforming,nc,blank,compliance:items?Math.round(100*conforming/items):0,rows};
  });
 },[selectedAssets,monthAudits]);
 const criticalQuestions=useMemo(()=>{
  const map=new Map();
  monthAudits.forEach(a=>(a.answers||[]).filter(x=>x.value==='NC').forEach(x=>{
   const key=String(x.code||'')+'|'+String(x.text||'');
   const item=map.get(key)||{code:x.code||'—',text:x.text||'Verificação sem descrição',count:0,sectors:new Set(),assets:new Set()};
   item.count++;item.sectors.add(a.sector||'Sem setor');item.assets.add(a.assetName||'Equipamento');
   map.set(key,item);
  }));
  return [...map.values()].sort((a,b)=>b.count-a.count);
 },[monthAudits]);

 const setPart=patch=>setData(old=>({...old,...patch}));
 const createMod=()=>{if(!modName.trim())return;const id=uid();setPart({modalities:[...data.modalities,{id,name:modName.trim(),description:modDesc.trim(),active:true}],questions:{...data.questions,[id]:[]}});setActiveId(id);setSelectedMods(old=>old.includes(id)?old:[...old,id]);setModName('');setModDesc('');setEditMod(null)};
 const saveMod=()=>{if(editMod==='new')createMod();else{setPart({modalities:data.modalities.map(x=>x.id===editMod?{...x,name:modName.trim(),description:modDesc.trim()}:x)});setEditMod(null)}};
 const saveQuestion=()=>{if(!qText.trim())return;const list=[...questions];if(editQ&&editQ!=='new'){const i=list.findIndex(x=>x.id===editQ);if(i>=0)list[i]={...list[i],text:qText.trim(),category:qCategory.trim()||'Geral'}}else list.push({id:uid(),code:String(list.length+1),category:qCategory.trim()||'Geral',text:qText.trim(),active:true});setPart({questions:{...data.questions,[activeId]:list}});setEditQ(null);setQText('');setQCategory('')};
 const resetAssetForm=()=>{setEditingAssetId(null);setAssetSector('');setAssetName('');setAssetCode('')};
 const addAsset=()=>{if(!assetSector.trim()||!assetName.trim())return;setPart({assets:[...data.assets,{id:uid(),modalityId:activeId,sector:assetSector.trim(),name:assetName.trim(),code:assetCode.trim(),active:true}]});resetAssetForm()};
 const beginEditAsset=asset=>{setEditingAssetId(asset.id);setAssetSector(asset.sector||'');setAssetName(asset.name||'');setAssetCode(asset.code||'')};
 const saveAsset=()=>{if(!editingAssetId||!assetSector.trim()||!assetName.trim())return;setPart({assets:data.assets.map(a=>a.id===editingAssetId?{...a,sector:assetSector.trim(),name:assetName.trim(),code:assetCode.trim()}:a)});resetAssetForm()};
 const archiveAsset=asset=>{if(!window.confirm('Excluir este equipamento do cadastro? O histórico de auditorias será preservado.'))return;setPart({assets:data.assets.map(a=>a.id===asset.id?{...a,active:false}:a)});if(editingAssetId===asset.id)resetAssetForm()};
 const startAudit=asset=>{const date=today();const existing=data.audits.find(x=>asset?.id&&x.assetId===asset.id&&x.month===monthOf(date));if(existing){window.alert('Este equipamento já possui uma auditoria registrada neste mês. Consulte o histórico para evitar duplicidade.');return}const qs=questions.filter(x=>x.active!==false);setDraft({id:uid(),modalityId:activeId,modalityName:modality.name,assetId:asset?.id||'',assetName:asset?.name||'',sector:asset?.sector||'',assetCode:asset?.code||'',date,month:monthOf(date),time:new Date().toTimeString().slice(0,5),sealPrevious:'',sealNew:'',nurse:'',pharmacist:currentUser?.name||'',pharmacistId:currentUser?.id||'',answers:qs.map(q=>({...q,value:'',observation:''})),expiredRemoved:'',summary:'',conclusion:'',conclusionNotes:''});setTab('form')};
 const changeAnswer=(id,patch)=>setDraft(old=>({...old,answers:old.answers.map(a=>a.id===id?{...a,...patch}:a)}));
 const deleteAudit=async audit=>{if(currentUser?.role!=='admin'){window.alert('Somente o administrador pode excluir auditorias.');return}const password=window.prompt('Confirme a senha do administrador para excluir esta auditoria:');if(password===null)return;if(!currentUser?.password||password!==currentUser.password){window.alert('Senha incorreta. A auditoria não foi excluída.');return}const confirmation=window.confirm('Excluir definitivamente a auditoria de '+audit.assetName+' ('+audit.sector+') realizada em '+brDate(audit.date)+'? Esta ação não poderá ser desfeita.');if(!confirmation)return;const event={id:uid(),auditId:audit.id,assetName:audit.assetName,sector:audit.sector,modalityName:audit.modalityName,deletedBy:currentUser.name||currentUser.username||'Administrador',deletedById:currentUser.id,deletedAt:new Date().toISOString()};setData(old=>({...old,audits:old.audits.filter(x=>x.id!==audit.id),auditDeletionLog:[...(old.auditDeletionLog||[]),event]}));window.alert('Auditoria excluída. A alteração será sincronizada com o Supabase.');};
 const saveAudit=()=>{if(!draft?.assetName.trim()||!draft?.sector.trim()||!draft?.nurse.trim()||!draft?.conclusion){window.alert('Preencha setor, equipamento, enfermeiro acompanhante e conclusão.');return}if(draft.answers.some(a=>!a.value)){window.alert('Responda todos os itens do checklist antes de concluir.');return}if(data.audits.some(a=>a.id!==draft.id&&a.assetId===draft.assetId&&a.month===monthOf(draft.date))){window.alert('Já existe uma auditoria deste equipamento no mês selecionado. Consulte o histórico antes de registrar outra.');return}if(draft.answers.some(a=>a.value==='NC'&&!String(a.observation||'').trim())){window.alert('Registre a observação ou ação corretiva de cada item não conforme.');return}const record={...draft,month:monthOf(draft.date),updatedAt:new Date().toISOString()};setPart({audits:[record,...data.audits.filter(x=>x.id!==record.id)]});setDraft(null);setMonth(record.month);setTab(mode==='start'?'done':'history')};
 const exportAuditReport=a=>{
  const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const nonconformities=a.answers.filter(x=>x.value==='NC');
  const conforming=a.answers.filter(x=>x.value==='C');
  const unanswered=a.answers.filter(x=>!x.value);
  const status=x=>x.value==='C'?'Conforme':x.value==='NC'?'NÃO CONFORME':'Sem resposta';
  const rows=a.answers.map(x=>'<tr class="'+(x.value==='NC'?'nc-row':x.value==='C'?'ok-row':'blank-row')+'"><td class="code">'+esc(x.code)+'</td><td>'+esc(x.text)+'</td><td><span class="status '+(x.value==='NC'?'status-nc':x.value==='C'?'status-ok':'status-blank')+'">'+status(x)+'</span></td><td>'+esc(x.observation||'—')+'</td></tr>').join('');
  const findings=nonconformities.length?nonconformities.map(x=>'<article class="finding"><div class="finding-head"><strong>⚠ NÃO CONFORME · ITEM '+esc(x.code)+'</strong></div><p class="finding-text">'+esc(x.text)+'</p><div class="finding-action"><b>Observação / ação corretiva</b><p>'+esc(x.observation||'Não informada')+'</p></div></article>').join(''):'<div class="no-findings">✓ Nenhuma não conformidade registrada nesta auditoria.</div>';
  const html='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relatório de Auditoria</title><style>'+
  '*{box-sizing:border-box}body{font:13px Arial,sans-serif;color:#20334b;background:#f3f6f9;padding:24px;margin:0}.page{max-width:1050px;margin:auto;background:#fff;padding:30px;border:1px solid #e1e8ef;border-radius:12px}h1{font-size:23px;margin:0 0 6px;color:#174e75}.subtitle{color:#71839a;margin:0 0 22px}.toolbar{display:flex;justify-content:flex-end;margin-bottom:16px}.print{border:0;border-radius:8px;padding:10px 15px;background:#176b98;color:white;font-weight:700;cursor:pointer}.meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 20px;line-height:1.5;padding:16px;background:#f5f8fb;border:1px solid #e5edf3;border-radius:10px}.meta b{color:#526a80}.box{padding:16px;border-radius:10px;margin:16px 0;background:#f5f8fb;border:1px solid #e5edf3;line-height:1.7}.box strong{color:#174e75}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0}.metric{padding:13px;border:1px solid #e3eaf0;border-radius:9px;background:#fff}.metric b{display:block;font-size:23px;margin-bottom:3px}.metric.nc b{color:#b42318}.metric.ok b{color:#16845d}.metric.blank b{color:#8a6d3b}h2{font-size:16px;margin:24px 0 10px;color:#174e75}.finding{border:1px solid #e7a09a;border-left:6px solid #c62828;border-radius:8px;background:#fff1f0;margin:10px 0;overflow:hidden;break-inside:avoid}.finding-head{background:#b42318;color:white;padding:9px 12px;font-size:12px;letter-spacing:.3px}.finding-text{font-size:14px;font-weight:700;color:#7f1d1d;padding:12px;margin:0}.finding-action{margin:0 12px 12px;padding:10px 12px;background:#fff;border:1px solid #f1c7c3;border-radius:6px}.finding-action b{color:#8f2520;font-size:11px;text-transform:uppercase}.finding-action p{margin:5px 0 0;line-height:1.5}.no-findings{padding:14px;border:1px solid #a7ddc1;background:#effaf3;color:#176b45;border-radius:8px;font-weight:700}table{width:100%;border-collapse:collapse;margin-top:12px;font-size:12px}th,td{border:1px solid #dfe7ee;padding:9px;text-align:left;vertical-align:top}th{background:#edf3f7;color:#38536b}.nc-row{background:#fff1f0}.nc-row td{border-color:#efc4c0}.ok-row{background:#f2fbf6}.blank-row{background:#fffaf0}.code{font-weight:700;white-space:nowrap}.status{display:inline-block;border-radius:5px;padding:5px 7px;font-weight:800;font-size:10px;white-space:nowrap}.status-nc{background:#b42318;color:#fff}.status-ok{background:#d9f3e4;color:#12633e}.status-blank{background:#f8edcf;color:#76551b}.footer{margin-top:24px;padding-top:12px;border-top:1px solid #e5edf3;color:#71839a;font-size:10px}@media(max-width:650px){body{padding:0}.page{padding:16px;border:0}.meta{grid-template-columns:1fr}.summary-grid{grid-template-columns:1fr 1fr}table{font-size:11px}th,td{padding:6px}}@media print{body{background:#fff;padding:0}.page{max-width:none;padding:0;border:0;border-radius:0}.toolbar{display:none}.finding,.nc-row,.ok-row,.status-nc,.status-ok{print-color-adjust:exact;-webkit-print-color-adjust:exact}.finding{break-inside:avoid}h2{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid;break-after:auto}}'+
  '</style></head><body><main class="page"><div class="toolbar"><button class="print" onclick="window.print()">Imprimir / salvar como PDF</button></div><h1>Relatório Individual de Auditoria Farmacêutica</h1><p class="subtitle">WITAFARMA · Gestão da qualidade e segurança</p>'+
  '<section class="meta"><div><b>Modalidade:</b> '+esc(auditModalityName(a))+'</div><div><b>Setor:</b> '+esc(a.sector)+'</div><div><b>Equipamento:</b> '+esc(a.assetName)+'</div><div><b>Código / patrimônio:</b> '+esc(a.assetCode||'—')+'</div><div><b>Data e hora:</b> '+esc(brDate(a.date))+' · '+esc(a.time)+'</div><div><b>Farmacêutico:</b> '+esc(a.pharmacist)+'</div><div><b>Enfermeiro(a):</b> '+esc(a.nurse)+'</div><div><b>Lacre anterior:</b> '+esc(a.sealPrevious||'—')+'</div><div><b>Novo lacre:</b> '+esc(a.sealNew||'—')+'</div></section>'+
  '<section class="summary-grid"><div class="metric ok"><b>'+conforming.length+'</b>Itens conformes</div><div class="metric nc"><b>'+nonconformities.length+'</b>Não conformidades</div><div class="metric blank"><b>'+unanswered.length+'</b>Sem resposta</div></section>'+
  '<section class="box"><strong>Conclusão do farmacêutico:</strong> '+esc(a.conclusion)+'<br><strong>Justificativa:</strong> '+esc(a.conclusionNotes||'Não informada')+'<br><strong>Medicamentos vencidos retirados:</strong> '+esc(a.expiredRemoved||'Nenhum informado')+'<br><strong>Resumo das providências:</strong> '+esc(a.summary||'Não informado')+'</section>'+
  '<h2>Não conformidades identificadas — atenção</h2>'+findings+
  '<h2>Checklist completo</h2><table><thead><tr><th style="width:75px">Item</th><th>Ponto de verificação</th><th style="width:125px">Resultado</th><th>Observação / ação corretiva</th></tr></thead><tbody>'+rows+'</tbody></table>'+
  '<div class="footer">Relatório gerado pelo WITAFARMA. A conclusão registrada corresponde à avaliação manual do farmacêutico responsável.</div></main></body></html>';
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='relatorio-auditoria-'+a.date+'-'+String(a.assetName||'equipamento').replace(/[^a-z0-9]+/gi,'-')+'.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1500)
 };
 const visibleAudits=data.audits.filter(x=>auditModalityId(x)===modality?.id&&(month==='todos'||(x.month||monthOf(x.date))===month)&&(!search||(x.sector+' '+x.assetName+' '+x.pharmacist).toLowerCase().includes(search.toLowerCase())));
 const buildDashboardHtml=()=>{
  const esc=v=>String(v??'—').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const pct=(n,d)=>d?Math.round(100*n/d):0;
  const selectedAssetRows=selectedAssets.map(asset=>{
   const audit=monthAudits.find(a=>auditIdentity(a)===asset._identity);
   return '<tr><td>'+esc(asset.sector)+'</td><td>'+esc(asset.name)+'</td><td>'+esc(asset.code||'—')+'</td><td>'+(audit?'<b class="ok">Auditado</b>':'<b class="bad">Pendente</b>')+'</td><td>'+(audit?esc(audit.conclusion):'—')+'</td></tr>';
  }).join('');
  const sectorsHtml=sectorMetrics.map(s=>'<tr><td><b>'+esc(s.name)+'</b></td><td>'+s.assets+'</td><td>'+s.audits+'</td><td>'+s.pending+'</td><td>'+s.approved+'</td><td>'+s.remarks+'</td><td>'+s.rejected+'</td><td class="bad">'+s.nc+'</td><td>'+s.compliance+'%</td></tr>').join('');
  const criticalHtml=criticalQuestions.length?criticalQuestions.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(x.code)+'</td><td>'+esc(x.text)+'</td><td class="bad"><b>'+x.count+'</b></td><td>'+esc([...x.sectors].join(', '))+'</td><td>'+esc([...x.assets].join(', '))+'</td></tr>').join(''):'<tr><td colspan="6">Nenhuma não conformidade registrada no período.</td></tr>';
  const individualHtml=monthAudits.map(a=>{
   const answers=a.answers||[], ncs=answers.filter(x=>x.value==='NC'), cs=answers.filter(x=>x.value==='C'), blanks=answers.filter(x=>!x.value);
   const ncHtml=ncs.length?ncs.map(x=>'<article class="finding"><div class="finding-head">⚠ NÃO CONFORME · ITEM '+esc(x.code)+'</div><div class="finding-body"><b>'+esc(x.text)+'</b><p><b>Observação / ação corretiva:</b> '+esc(x.observation||'Não informada')+'</p></div></article>').join(''):'<p class="ok">Nenhuma não conformidade identificada.</p>';
   const checklist=answers.map(x=>'<tr class="'+(x.value==='NC'?'nc-row':x.value==='C'?'ok-row':'blank-row')+'"><td>'+esc(x.code)+'</td><td>'+esc(x.text)+'</td><td>'+(x.value==='NC'?'<span class="tag bad-bg">NÃO CONFORME</span>':x.value==='C'?'<span class="tag ok-bg">Conforme</span>':'Sem resposta')+'</td><td>'+esc(x.observation||'—')+'</td></tr>').join('');
   return '<details class="audit"><summary>'+esc(a.sector)+' · '+esc(a.assetName)+' <span class="tag">'+esc(a.conclusion)+'</span> <small>'+esc(brDate(a.date))+' · '+ncs.length+' NC</small></summary><div class="audit-body"><div class="meta"><span><b>Modalidade:</b> '+esc(auditModalityName(a))+'</span><span><b>Equipamento:</b> '+esc(a.assetName)+' · '+esc(a.assetCode||'—')+'</span><span><b>Data/hora:</b> '+esc(brDate(a.date))+' · '+esc(a.time)+'</span><span><b>Farmacêutico:</b> '+esc(a.pharmacist)+'</span><span><b>Enfermeiro(a):</b> '+esc(a.nurse)+'</span><span><b>Lacre anterior:</b> '+esc(a.sealPrevious||'—')+'</span><span><b>Novo lacre:</b> '+esc(a.sealNew||'—')+'</span></div><div class="mini-kpis"><b class="ok">'+cs.length+' conformes</b><b class="bad">'+ncs.length+' não conformidades</b><b>'+blanks.length+' sem resposta</b></div><h3>Não conformidades — pontos críticos</h3>'+ncHtml+'<h3>Conclusão do farmacêutico</h3><p><b>'+esc(a.conclusion)+'</b></p><p>'+esc(a.conclusionNotes||'Sem justificativa adicional.')+'</p><h3>Providências e observações gerais</h3><p><b>Resumo:</b> '+esc(a.summary||'Não informado')+'</p><p><b>Medicamentos vencidos retirados:</b> '+esc(a.expiredRemoved||'Nenhum informado')+'</p><h3>Checklist completo</h3><div class="table-wrap"><table><thead><tr><th>Item</th><th>Ponto de verificação</th><th>Resultado</th><th>Observação / ação corretiva</th></tr></thead><tbody>'+checklist+'</tbody></table></div></div></details>';
  }).join('')||'<p>Nenhuma auditoria registrada nas modalidades selecionadas neste mês.</p>';
  const generated=new Date().toLocaleString('pt-BR');
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relatório Gerencial de Auditorias Farmacêuticas</title><style>'+
  '*{box-sizing:border-box}body{margin:0;background:#f2f6fa;color:#20334b;font:13px Arial,sans-serif}.wrap{max-width:1320px;margin:auto;padding:26px}.hero{background:linear-gradient(120deg,#153f60,#247eac);color:#fff;padding:28px;border-radius:14px;margin-bottom:18px}.hero h1{margin:8px 0;font-size:25px}.hero p{opacity:.9}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.card{background:#fff;border:1px solid #e1eaf1;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 3px 12px #183b5a08}.num{font-size:28px;font-weight:800;margin-top:7px}.muted,small{color:#71839a}.ok{color:#16845d}.bad{color:#b42318}.warn{color:#a16b15}.bar{height:10px;background:#edf2f6;border-radius:20px;overflow:hidden;margin:8px 0}.bar>i{display:block;height:100%;background:#278db8}.section-title{margin:0 0 12px;color:#174e75}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{text-align:left;padding:9px;border:1px solid #e3eaf0;vertical-align:top}th{background:#edf3f7}.nc-row{background:#fff0ef}.ok-row{background:#effaf3}.blank-row{background:#fff9e9}.tag{display:inline-block;border-radius:5px;background:#edf3f7;padding:4px 7px;font-size:10px;font-weight:800}.bad-bg{background:#b42318;color:white}.ok-bg{background:#d9f3e4;color:#12633e}.audit{border:1px solid #e1eaf1;border-radius:10px;margin:10px 0;background:#fff}.audit summary{padding:14px;cursor:pointer;font-weight:700}.audit-body{padding:0 15px 16px}.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;line-height:1.5;background:#f6f9fb;padding:12px;border-radius:8px}.mini-kpis{display:flex;gap:18px;flex-wrap:wrap;padding:12px 0}.finding{border:1px solid #e7aaa5;border-left:6px solid #b42318;background:#fff1f0;border-radius:8px;margin:9px 0;break-inside:avoid}.finding-head{background:#b42318;color:white;padding:8px 11px;font-weight:800}.finding-body{padding:10px 12px;color:#7f1d1d}.finding-body p{margin:8px 0 0;color:#263b50}.toolbar{display:flex;justify-content:flex-end;margin-bottom:12px}.toolbar button{background:#176b98;color:white;border:0;padding:10px 14px;border-radius:8px;font-weight:700;cursor:pointer}@media(max-width:650px){.wrap{padding:10px}.hero{padding:18px}.num{font-size:23px}}@media print{body{background:#fff}.wrap{padding:0;max-width:none}.toolbar{display:none}.card,.audit,.finding{break-inside:avoid;box-shadow:none}.finding,.nc-row,.ok-row,.bad-bg,.ok-bg{print-color-adjust:exact;-webkit-print-color-adjust:exact}details{break-inside:avoid}details[open] .audit-body{display:block}}'+
  '</style></head><body><main class="wrap"><div class="toolbar"><button onclick="window.print()">Imprimir / salvar como PDF</button></div><header class="hero"><div>WITAFARMA · GESTÃO DA QUALIDADE FARMACÊUTICA</div><h1>Relatório Gerencial de Auditorias</h1><p>Competência: '+esc(month)+' · Gerado em '+esc(generated)+'</p><p>Modalidades: '+esc(data.modalities.filter(m=>selectedMods.includes(m.id)).map(m=>m.name).join(' | '))+'</p></header>'+
  '<section class="grid"><div class="card"><div class="muted">Auditorias realizadas</div><div class="num">'+totals.done+'</div></div><div class="card"><div class="muted">Equipamentos ativos</div><div class="num">'+selectedAssets.length+'</div></div><div class="card"><div class="muted">Equipamentos auditados</div><div class="num">'+completedAssets.length+'</div><div class="bar"><i style="width:'+coverageRate+'%"></i></div><b>'+coverageRate+'% de cobertura</b></div><div class="card"><div class="muted">Pendentes</div><div class="num bad">'+pendingAssets.length+'</div></div><div class="card"><div class="muted">Aprovadas</div><div class="num ok">'+totals.approved+'</div></div><div class="card"><div class="muted">Com ressalvas</div><div class="num warn">'+totals.remarks+'</div></div><div class="card"><div class="muted">Reprovadas</div><div class="num bad">'+totals.rejected+'</div></div><div class="card"><div class="muted">Não conformidades</div><div class="num bad">'+totals.nc+'</div></div><div class="card"><div class="muted">Conformidade dos itens</div><div class="num">'+complianceRate+'%</div><div class="bar"><i style="width:'+complianceRate+'%"></i></div></div></section>'+
  '<section class="card"><h2 class="section-title">Análise de desempenho por setor</h2><div class="table-wrap"><table><thead><tr><th>Setor</th><th>Equipamentos</th><th>Auditorias</th><th>Pendentes</th><th>Aprovadas</th><th>Ressalvas</th><th>Reprovadas</th><th>NC</th><th>Conformidade</th></tr></thead><tbody>'+sectorsHtml+'</tbody></table></div></section>'+
  '<section class="card"><h2 class="section-title">Pontos críticos — não conformidades mais frequentes</h2><div class="table-wrap"><table><thead><tr><th>#</th><th>Item</th><th>Ponto de verificação</th><th>Ocorrências</th><th>Setores envolvidos</th><th>Equipamentos envolvidos</th></tr></thead><tbody>'+criticalHtml+'</tbody></table></div></section>'+
  '<section class="card"><h2 class="section-title">Cobertura dos equipamentos cadastrados</h2><div class="table-wrap"><table><thead><tr><th>Setor</th><th>Equipamento</th><th>Patrimônio</th><th>Status no mês</th><th>Conclusão</th></tr></thead><tbody>'+selectedAssetRows+'</tbody></table></div></section>'+
  '<section class="card"><h2 class="section-title">Relatórios individuais completos</h2><p class="muted">Abra cada auditoria para consultar responsáveis, lacres, conclusão, não conformidades, providências e checklist.</p>'+individualHtml+'</section>'+
  '<p class="muted">Relatório gerado pelo WITAFARMA. A conclusão de cada auditoria é definida manualmente pelo farmacêutico responsável; os indicadores não alteram essa decisão.</p></main></body></html>';
 };
 const exportHtml=()=>{const html=buildDashboardHtml();const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='relatorio-gerencial-auditorias-'+month+'.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1500)};
 const printDashboard=()=>{const html=buildDashboardHtml();const w=window.open('','_blank');if(!w){alert('Permita pop-ups para imprimir ou salvar em PDF.');return}w.document.open();w.document.write(html);w.document.close();w.onload=()=>w.print()};
 return <div style={css.page}>
 <div style={css.head}><div><div style={{fontSize:11,fontWeight:800,color:'#247eac',letterSpacing:'.08em',display:'flex',gap:8,alignItems:'center'}}><Activity size={16}/> MÓDULO INDEPENDENTE</div><h1 style={{fontSize:22,margin:'5px 0'}}>{mode==='start'?'Iniciar auditoria':'Auditoria Farmacêutica'}</h1><div style={css.muted}>{mode==='start'?'Selecione uma modalidade e um equipamento para carregar o checklist correto.':'Configure modalidades, equipamentos, checklists, histórico e indicadores.'}</div><div style={{fontSize:11,marginTop:5,color:syncStatus.includes('Falha')||syncStatus.includes('Sem conexão')?'#b45309':'#188052'}}>{syncStatus}</div></div>{mode==='manage'?<Btn primary onClick={()=>{setEditMod('new');setModName('');setModDesc('')}}><Plus size={15}/> Nova modalidade</Btn>:<Btn onClick={onBack}><ArrowLeft size={14}/> Voltar à configuração</Btn>}</div>
 {mode==='manage'&&<div style={{display:'flex',gap:8,flexWrap:'wrap',borderBottom:'1px solid #e5edf4',paddingBottom:12}}>{[['modalities','Modalidades',ClipboardList],['assets','Equipamentos',Activity],['checklist','Checklist',ClipboardCheck],['history','Histórico',CalendarDays],['dashboard','Dashboard',LayoutDashboard]].map(([id,label,Icon])=><button key={id} style={{...css.tab,...(tab===id?{background:'#eaf5fb',borderColor:'#9ccce3',color:'#176b98'}:{})}} onClick={()=>setTab(id)}><Icon size={15}/>{label}</button>)}</div>}
 {editMod&&<section style={css.card}><div style={css.row}><b>{editMod==='new'?'Criar modalidade':'Editar modalidade'}</b><button style={css.button} onClick={()=>setEditMod(null)}><X size={14}/></button></div><div style={{...css.grid,marginTop:12}}><Field label="Nome da auditoria"><input style={css.input} value={modName} onChange={e=>setModName(e.target.value)} placeholder="Ex.: Auditoria de geladeiras"/></Field><Field label="Descrição"><input style={css.input} value={modDesc} onChange={e=>setModDesc(e.target.value)} placeholder="Objetivo da auditoria"/></Field></div><div style={{marginTop:12}}><Btn primary onClick={saveMod}><Save size={14}/> Salvar</Btn></div></section>}
 {tab==='modalities'&&mode==='manage'&&<div style={css.grid}>{data.modalities.filter(x=>x.active!==false).map(m=><article key={m.id} style={css.card}><div style={css.row}><span style={{fontSize:10,fontWeight:800,color:'#247eac'}}>MODALIDADE</span><Btn onClick={()=>{setEditMod(m.id);setModName(m.name);setModDesc(m.description||'')}}><Pencil size={13}/> Editar</Btn></div><h2 style={{fontSize:16}}>{m.name}</h2><p style={css.muted}>{m.description||'Sem descrição.'}</p><div style={css.row}><span style={css.muted}>{(data.questions[m.id]||[]).length} perguntas · {data.assets.filter(x=>x.modalityId===m.id&&x.active!==false).length} equipamentos</span><Btn onClick={()=>{setActiveId(m.id);setTab('checklist')}}>Configurar</Btn></div><button style={{...css.button,color:'#a13f3f',marginTop:10}} onClick={()=>{if(confirm('Desativar modalidade? O histórico será preservado.'))setPart({modalities:data.modalities.map(x=>x.id===m.id?{...x,active:false}:x)})}}><Trash2 size={13}/> Desativar</button></article>)}</div>}
 {tab==='assets'&&mode==='manage'&&<section style={css.card}><div style={css.row}><div><h2 style={{fontSize:16,margin:0}}>Cadastro de equipamentos</h2><p style={css.muted}>Cadastre cada carrinho ou geladeira individualmente por setor.</p></div><b>{assets.length} ativos</b></div><div style={{...css.grid,margin:'14px 0'}}><Field label="Modalidade"><select style={css.input} value={activeId} onChange={e=>{setActiveId(e.target.value);resetAssetForm()}}>{data.modalities.filter(x=>x.active!==false).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Field label="Setor"><input style={css.input} value={assetSector} onChange={e=>setAssetSector(e.target.value)} placeholder="Ex.: Hemodiálise"/></Field><Field label="Equipamento"><input style={css.input} value={assetName} onChange={e=>setAssetName(e.target.value)} placeholder="Ex.: Carrinho 1"/></Field><Field label="Código / patrimônio"><input style={css.input} value={assetCode} onChange={e=>setAssetCode(e.target.value)}/></Field></div><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><Btn primary onClick={editingAssetId?saveAsset:addAsset}><Save size={14}/>{editingAssetId?'Salvar alterações':'Cadastrar equipamento'}</Btn>{editingAssetId&&<Btn onClick={resetAssetForm}>Cancelar edição</Btn>}</div><div style={{marginTop:14}}>{data.assets.filter(x=>x.modalityId===activeId).map(x=><div key={x.id} style={{...css.row,borderTop:'1px solid #edf1f5',padding:'10px 0'}}><div><b>{x.sector} — {x.name}</b><div style={css.muted}>{x.code||'Sem código'} · {x.active===false?'Excluído do cadastro':'Ativo'}</div></div><div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{x.active!==false&&<Btn onClick={()=>beginEditAsset(x)}><Pencil size={13}/> Editar</Btn>}{x.active===false?<Btn onClick={()=>setPart({assets:data.assets.map(a=>a.id===x.id?{...a,active:true}:a)})}>Reativar</Btn>:<Btn onClick={()=>archiveAsset(x)}><Trash2 size={13}/> Excluir</Btn>}</div></div>)}</div></section>}
 {tab==='checklist'&&mode==='manage'&&<section style={css.card}><div style={css.row}><div><h2 style={{fontSize:16,margin:0}}>Gerenciador de checklist</h2><p style={css.muted}>Novas versões valem para próximas auditorias; registros antigos guardam suas perguntas.</p></div><Btn primary onClick={()=>{setEditQ('new');setQText('');setQCategory('')}}><Plus size={14}/> Adicionar pergunta</Btn></div><Field label="Modalidade"><select style={{...css.input,margin:'12px 0'}} value={activeId} onChange={e=>setActiveId(e.target.value)}>{data.modalities.filter(x=>x.active!==false).map(x=><option value={x.id}>{x.name}</option>)}</select></Field>{editQ&&<div style={{background:'#f5f9fc',padding:12,borderRadius:9,marginBottom:12}}><div style={css.grid}><Field label="Categoria"><input style={css.input} value={qCategory} onChange={e=>setQCategory(e.target.value)}/></Field><Field label="Pergunta"><input style={css.input} value={qText} onChange={e=>setQText(e.target.value)}/></Field></div><div style={{display:'flex',gap:8,marginTop:10}}><Btn primary onClick={saveQuestion}><Save size={14}/> Salvar pergunta</Btn><Btn onClick={()=>setEditQ(null)}>Cancelar</Btn></div></div>}{questions.map((q,i)=><div key={q.id} style={{borderTop:'1px solid #edf1f5',padding:'11px 0'}}><div style={css.row}><span style={css.muted}>{q.category} · {q.code||i+1}</span><div style={{display:'flex',gap:6}}><Btn onClick={()=>{setEditQ(q.id);setQText(q.text);setQCategory(q.category)}}><Pencil size={13}/> Editar</Btn><Btn onClick={()=>{if(confirm('Excluir pergunta das próximas auditorias?'))setPart({questions:{...data.questions,[activeId]:questions.filter(x=>x.id!==q.id)}})}}><Trash2 size={13}/></Btn></div></div><b style={{fontSize:12}}>{q.text}</b></div>)}</section>}
 {tab==='history'&&mode==='manage'&&<section style={css.card}><div style={css.row}><div><h2 style={{fontSize:16,margin:0}}>Histórico de auditorias</h2><p style={css.muted}>Consulta separada por mês e ano. Exclusão disponível somente para administrador.</p></div><Field label="Mês de referência"><input style={css.input} type="month" value={month} onChange={e=>setMonth(e.target.value)}/></Field></div><div style={{...css.grid,margin:'12px 0'}}><Field label="Modalidade"><select style={css.input} value={activeId} onChange={e=>setActiveId(e.target.value)}>{data.modalities.map(x=><option value={x.id}>{x.name}</option>)}</select></Field><Field label="Pesquisar"><input style={css.input} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Setor, carrinho ou farmacêutico"/></Field></div>{visibleAudits.map(a=><div key={a.id} style={{borderTop:'1px solid #edf1f5',padding:'12px 0'}}><div style={css.row}><div><b>{a.sector} — {a.assetName}</b><div style={css.muted}>{brDate(a.date)} · {a.pharmacist} · Enfermeiro(a): {a.nurse}</div></div><b style={{fontSize:12,color:a.conclusion==='Reprovado'?'#b43e3e':a.conclusion==='Aprovado'?'#188052':'#93691c'}}>{a.conclusion}</b></div><div style={{...css.row,marginTop:7}}><div style={css.muted}>Conformes: {a.answers.filter(x=>x.value==='C').length} · NC: {a.answers.filter(x=>x.value==='NC').length} · Sem resposta: {a.answers.filter(x=>!x.value).length}</div><div style={{display:'flex',gap:7,flexWrap:'wrap'}}><Btn onClick={()=>exportAuditReport(a)}><Download size={13}/> Relatório individual HTML</Btn>{currentUser?.role==='admin'&&<Btn onClick={()=>deleteAudit(a)}><Trash2 size={13}/> Excluir auditoria</Btn>}</div></div></div>)}{!visibleAudits.length&&<p style={css.muted}>Nenhuma auditoria encontrada neste período.</p>}</section>}
 {tab==='dashboard'&&mode==='manage'&&<div style={css.page}>
 <section style={css.card}>
  <div style={css.row}><div><h2 style={{fontSize:18,margin:0}}>Dashboard gerencial de qualidade farmacêutica</h2><p style={css.muted}>Cobertura, desempenho, pontos críticos e auditorias individuais da competência selecionada.</p></div><Field label="Mês / ano"><input style={css.input} type="month" value={month} onChange={e=>{setMonth(e.target.value);setDashboardSector('Todos')}}/></Field></div>
  <b style={{fontSize:12}}>Modalidades incluídas no relatório</b><div style={{display:'flex',gap:14,flexWrap:'wrap',marginTop:8}}><div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
   <Btn onClick={()=>setSelectedMods([])} disabled={!selectedMods.length}>Limpar seleção</Btn>
   <Btn onClick={()=>setSelectedMods(data.modalities.filter(x=>x.active!==false).map(x=>x.id))} disabled={selectedMods.length===data.modalities.filter(x=>x.active!==false).length}>Selecionar todas</Btn>
   {data.modalities.filter(x=>x.active!==false).map(x=><label key={x.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:12}}><input type="checkbox" checked={selectedMods.includes(x.id)} onChange={e=>{setDashboardSector('Todos');setSelectedMods(old=>e.target.checked?[...old,x.id]:old.filter(id=>id!==x.id))}}/>{x.name}</label>)}
  </div></div>
 </section>
 {selectedMods.length===0&&<section style={{...css.card,background:'#f8fafc',color:'#536980'}}><b>Nenhuma modalidade selecionada</b><p style={{...css.muted,marginBottom:0}}>Selecione uma ou mais modalidades acima para calcular os indicadores e gerar o relatório gerencial.</p></section>}
 <div style={{...css.grid,opacity:selectedMods.length?1:0.65}}>
  {[['Auditorias realizadas',totals.done,'#20334b'],['Equipamentos ativos',selectedAssets.length,'#20334b'],['Equipamentos auditados',completedAssets.length,'#188052'],['Cobertura do mês',coverageRate+'%','#247eac'],['Pendentes',pendingAssets.length,'#b43e3e'],['Aprovadas',totals.approved,'#188052'],['Com ressalvas',totals.remarks,'#93691c'],['Reprovadas',totals.rejected,'#b43e3e'],['Não conformidades',totals.nc,'#b43e3e'],['Conformidade dos itens',complianceRate+'%','#188052']].map(([label,value,color])=><div key={label} style={css.stat}><div style={css.muted}>{label}</div><div style={{fontSize:25,fontWeight:800,color,marginTop:5}}>{value}</div></div>)}
 </div>
 <section style={css.card}>
  <div style={css.row}><b>Cobertura de auditorias por equipamento</b><span style={css.muted}>{completedAssets.length} de {selectedAssets.length} equipamentos ativos</span></div>
  <div style={{height:13,background:'#edf2f6',borderRadius:20,overflow:'hidden',margin:'12px 0'}}><div style={{height:'100%',width:coverageRate+'%',background:'#278db8',borderRadius:20}}/></div>
  <div style={{...css.row,fontSize:12}}><span style={{color:'#188052'}}>Auditados: {completedAssets.length}</span><span style={{color:'#b43e3e'}}>Pendentes: {pendingAssets.length}</span><b>{coverageRate}%</b></div>
 </section>
 <section style={css.card}>
  <div style={css.row}><b>Análise comparativa por setor</b><span style={css.muted}>{sectorMetrics.length} setor(es)</span></div>
  <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',fontSize:12,marginTop:10}}><thead><tr style={{background:'#f4f8fb',textAlign:'left'}}>{['Setor','Equip.','Auditorias','Pendentes','Aprovadas','Ressalvas','Reprovadas','NC','Conformidade'].map(x=><th key={x} style={{padding:9,borderBottom:'1px solid #e5edf4'}}>{x}</th>)}</tr></thead><tbody>{sectorMetrics.map(s=><tr key={s.name} onClick={()=>setDashboardSector(dashboardSector===s.name?'Todos':s.name)} style={{cursor:'pointer',background:dashboardSector===s.name?'#eaf5fb':'#fff'}}><td style={{padding:9,borderBottom:'1px solid #edf1f5'}}><b>{s.name}</b></td><td>{s.assets}</td><td>{s.audits}</td><td style={{color:s.pending?'#b43e3e':'#188052',fontWeight:700}}>{s.pending}</td><td>{s.approved}</td><td>{s.remarks}</td><td style={{color:s.rejected?'#b43e3e':'inherit'}}>{s.rejected}</td><td style={{color:s.nc?'#b43e3e':'#188052',fontWeight:700}}>{s.nc}</td><td>{s.compliance}%</td></tr>)}</tbody></table></div>
  {dashboardSector!=='Todos'&&<div style={{marginTop:10}}><Btn onClick={()=>setDashboardSector('Todos')}>Limpar filtro: {dashboardSector}</Btn></div>}
 </section>
 <section style={css.card}>
  <b>Pontos críticos — não conformidades mais frequentes</b><p style={css.muted}>Itens do checklist com maior número de ocorrências no período selecionado.</p>
  {criticalQuestions.length?criticalQuestions.slice(0,10).map((x,i)=><div key={x.code+'-'+i} style={{padding:'11px 0',borderTop:'1px solid #edf1f5'}}><div style={css.row}><b style={{fontSize:12}}>{i+1}. Item {x.code}</b><span style={{fontWeight:800,color:'#b43e3e'}}>{x.count} ocorrência(s)</span></div><div style={{fontSize:12,marginTop:5}}>{x.text}</div><div style={css.muted}>Setores: {[...x.sectors].join(', ')} · Equipamentos: {[...x.assets].join(', ')}</div></div>):<p style={css.muted}>Nenhuma não conformidade registrada neste período.</p>}
 </section>
 <section style={css.card}>
  <div style={css.row}><b>Equipamentos pendentes de auditoria</b><span style={css.muted}>{pendingAssets.length} pendente(s)</span></div>
  {pendingAssets.length?pendingAssets.map(a=><div key={a._identity} style={{padding:'9px 0',borderTop:'1px solid #edf1f5'}}><b>{a.sector} — {a.name}</b><div style={css.muted}>{a.code||'Sem patrimônio'} · {data.modalities.filter(m=>selectedMods.includes(m.id)&&data.assets.some(item=>item.id===a.id&&item.modalityId===m.id)).map(m=>m.name).join(', ')||'Modalidade'}</div></div>):<p style={{color:selectedMods.length?'#188052':'#71839a',fontSize:12}}>{selectedMods.length?'Todos os equipamentos ativos selecionados foram auditados nesta competência.':'Selecione uma modalidade para visualizar os equipamentos pendentes.'}</p>}
 </section>
 <section style={css.card}>
  <div style={css.row}><b>{dashboardSector==='Todos'?'Auditorias individuais do período':'Auditorias do setor: '+dashboardSector}</b><span style={css.muted}>{monthAudits.filter(a=>dashboardSector==='Todos'||sectorKey(a.sector)===sectorKey(dashboardSector)).length} registro(s)</span></div>
  {monthAudits.filter(a=>dashboardSector==='Todos'||sectorKey(a.sector)===sectorKey(dashboardSector)).map(a=><div key={a.id} style={{borderTop:'1px solid #edf1f5',padding:'12px 0'}}><div style={css.row}><div><b>{a.sector} — {a.assetName}</b><div style={css.muted}>{auditModalityName(a)} · {brDate(a.date)} · Farmacêutico: {a.pharmacist} · Enfermagem: {a.nurse}</div></div><b style={{fontSize:12,color:a.conclusion==='Reprovado'?'#b43e3e':a.conclusion==='Aprovado'?'#188052':'#93691c'}}>{a.conclusion}</b></div><div style={{...css.muted,marginTop:6}}>Conformes: {a.answers.filter(x=>x.value==='C').length} · NC: {a.answers.filter(x=>x.value==='NC').length} · Sem resposta: {a.answers.filter(x=>!x.value).length}</div><div style={{display:'flex',gap:7,flexWrap:'wrap',marginTop:8}}><Btn onClick={()=>exportAuditReport(a)}><Download size={13}/> Relatório individual completo</Btn></div></div>)}
  {!monthAudits.length&&<p style={css.muted}>Nenhuma auditoria realizada nas modalidades selecionadas neste mês.</p>}
 </section>
 <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><Btn primary disabled={!selectedMods.length} onClick={exportHtml}><Download size={14}/> Exportar relatório gerencial HTML</Btn><Btn disabled={!selectedMods.length} onClick={printDashboard}><FileText size={14}/> Imprimir / salvar PDF</Btn></div>
 </div>}
 {tab==='start'&&mode==='start'&&<section style={css.card}><div style={css.row}><div><h2 style={{fontSize:18,margin:0}}>Iniciar nova auditoria</h2><p style={css.muted}>Escolha a modalidade e o equipamento. O checklist será carregado automaticamente.</p></div></div><div style={{...css.grid,marginTop:16}}><Field label="Modalidade de auditoria"><select style={css.input} value={activeId} onChange={e=>{setActiveId(e.target.value);setSelectedAssetId('')}}>{data.modalities.filter(x=>x.active!==false).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Field label="Setor / equipamento cadastrado"><select style={css.input} value={selectedAssetId} onChange={e=>setSelectedAssetId(e.target.value)}><option value="">Selecione o equipamento</option>{assets.map(x=><option key={x.id} value={x.id}>{x.sector} — {x.name}{x.code?' · Nº '+x.code:''}</option>)}</select></Field></div>{selectedAssetId&&(()=>{const chosen=assets.find(x=>x.id===selectedAssetId);return chosen?<div style={{background:'#f3f8fb',borderRadius:10,padding:14,marginTop:12}}><b>{chosen.name}</b><div style={css.muted}>Setor: {chosen.sector} · Número / patrimônio: {chosen.code||'Não informado'} · {(data.questions[activeId]||[]).filter(q=>q.active!==false).length} perguntas vinculadas</div></div>:null})()}<div style={{marginTop:14}}><Btn primary disabled={!selectedAssetId} onClick={()=>{const chosen=assets.find(x=>x.id===selectedAssetId);if(chosen)startAudit(chosen)}}><ClipboardCheck size={14}/> Carregar checklist e iniciar</Btn></div>{!assets.length&&<p style={{...css.muted,marginTop:12}}>Ainda não há equipamentos cadastrados nesta modalidade. Cadastre-os em Auditoria Farmacêutica → Equipamentos.</p>}</section>}{tab==='done'&&mode==='start'&&<section style={css.card}><div style={{textAlign:'center',padding:'24px 10px'}}><div style={{fontSize:42,color:'#188052'}}>✓</div><h2 style={{fontSize:20}}>Auditoria registrada</h2><p style={css.muted}>O registro foi salvo e enviado para a base compartilhada do WITAFARMA. Confira o indicador de sincronização no topo antes de fechar esta tela.</p><div style={{display:'flex',justifyContent:'center',gap:8,flexWrap:'wrap',marginTop:16}}><Btn primary onClick={()=>{setSelectedAssetId('');setTab('start')}}><ClipboardCheck size={14}/> Iniciar outra auditoria</Btn><Btn onClick={onBack}><ArrowLeft size={14}/> Voltar à configuração</Btn></div></div></section>}{tab==='form'&&draft&&<section style={css.card}><div style={css.row}><div><h2 style={{fontSize:17,margin:0}}>Nova auditoria</h2><p style={css.muted}>{draft.modalityName}</p></div><Btn onClick={()=>{setDraft(null);setTab(mode==='start'?'start':'assets')}}><ArrowLeft size={14}/> Voltar</Btn></div><div style={{...css.grid,margin:'14px 0'}}>{[['Setor','sector'],['Data','date'],['Hora','time'],['Lacre anterior','sealPrevious'],['Novo lacre','sealNew'],['Enfermeiro(a) acompanhante','nurse']].map(([label,key])=><Field label={label}><input style={css.input} type={key==='date'?'date':key==='time'?'time':'text'} value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value,...(key==='date'?{month:monthOf(e.target.value)}:{})})}/></Field>)}<Field label="Farmacêutico responsável"><input style={css.input} value={draft.pharmacist} readOnly/></Field></div><div style={css.grid}><Field label="Equipamento"><input style={css.input} value={draft.assetName} readOnly/></Field><Field label="Número do carrinho / patrimônio"><input style={css.input} value={draft.assetCode||''} readOnly/></Field></div><h3 style={{fontSize:15}}>Checklist de conferência</h3>{draft.answers.map(a=><div key={a.id} style={{borderTop:'1px solid #edf1f5',padding:'12px 0'}}><div style={css.muted}>{a.category} · {a.code}</div><b style={{fontSize:13,display:'block',margin:'5px 0 10px'}}>{a.text}</b><div style={{display:'flex',gap:18,flexWrap:'wrap'}}><label style={{fontSize:12}}><input type="radio" name={'answer-'+a.id} checked={a.value==='C'} onChange={()=>changeAnswer(a.id,{value:'C'})}/> Conforme</label><label style={{fontSize:12}}><input type="radio" name={'answer-'+a.id} checked={a.value==='NC'} onChange={()=>changeAnswer(a.id,{value:'NC'})}/> Não conforme</label></div>{a.value==='NC'&&<Field label="Observação / ação corretiva"><textarea style={css.input} rows={2} value={a.observation} onChange={e=>changeAnswer(a.id,{observation:e.target.value})}/></Field>}</div>)}<div style={css.grid}><Field label="Medicamentos vencidos retirados do carrinho"><textarea style={css.input} rows={2} value={draft.expiredRemoved} onChange={e=>setDraft({...draft,expiredRemoved:e.target.value})}/></Field><Field label="Resumo das não conformidades e providências"><textarea style={css.input} rows={2} value={draft.summary} onChange={e=>setDraft({...draft,summary:e.target.value})}/></Field></div><section style={{...css.card,background:'#f6f9fc',marginTop:14}}><h3 style={{marginTop:0,fontSize:15}}>Conclusão do farmacêutico</h3><p style={css.muted}>O sistema não aprova nem reprova automaticamente. A decisão final é do farmacêutico.</p><Field label="Resultado final"><select style={css.input} value={draft.conclusion} onChange={e=>setDraft({...draft,conclusion:e.target.value})}><option value="">Selecione...</option><option>Aprovado</option><option>Aprovado com ressalvas</option><option>Reprovado</option></select></Field><Field label="Justificativa / conclusão"><textarea style={css.input} rows={3} value={draft.conclusionNotes} onChange={e=>setDraft({...draft,conclusionNotes:e.target.value})}/></Field></section><div style={{display:'flex',justifyContent:'flex-end',marginTop:14}}><Btn primary onClick={saveAudit}><Save size={14}/> Finalizar e salvar auditoria</Btn></div></section>}
 </div>;
}
