import{createDataService,preferences}from'./database.js?v=44';
import{readExcel,readProductionPlan,readEmployeeDatabase,filterRows,normalizeColumnName}from'./excel-reader.js';
import{generateExcel,getFormConfig,downloadFile,MATERIAL_ROWS,buildMaterialDocumentIdentity}from'./form-generator.js?v=46';
import{NPI_EMPLOYEES}from'./npi-employees.js';

const APP_VERSION='1.1';
const VALIDATED_CACHE_PREFIX='validated:v1:';
const state={plan:[],employees:[],npiEmployees:[...NPI_EMPLOYEES],currentProductionRecord:null,selectedSchedule:null,selectedEmployee:null,pendingProductionImport:null,pendingProductionFile:null,planFile:null,employeeFile:null,templates:{},employeePage:1,employeePageSize:25,employeeFiltered:[]};
const EFM_EMPLOYEES=[{employeeNumber:'',fullName:'RUBEN',shift:'',position:'Responsable EFM',department:'EFM',area:'EFM'}];
let dataService=createDataService();
let productionPlanRealtimeSubscription=null,realtimePlanReloadTimer=null,productionPlanRealtimeInit=null,historyItems=[],historyCanDelete=false;
let longSessionRefreshInit=false,lastLiveRefreshAt=Date.now(),liveRefreshInFlight=null;
const LIVE_REFRESH_INTERVAL_MS=5*60*1000,LIVE_REFRESH_STALE_MS=12*60*1000;
const $=s=>document.querySelector(s==='#employeesSearch'?'#employeeSearch':s),$$=s=>[...document.querySelectorAll(s)];
const titles={dashboard:['Dashboard','Resumen de formatos y actividad'],material:['Material Delivery Record','Generar registro de entrega de material'],generated:['Generated Files','Historial de documentos'],plan:['Production Plan','Consulta y seleccion de ordenes'],employees:['Employees','Catalogo de empleados'],settings:['Settings','Preferencias de la aplicacion']};
function setText(selector,value){const element=$(selector);if(element)element.textContent=value}

function injectEmployeeStyles(){if($('#employeeRuntimeStyles'))return;const style=document.createElement('style');style.id='employeeRuntimeStyles';style.textContent='.table-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 4px 0;color:var(--muted);font-size:11px}.pagination-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.pagination-controls label{display:flex;align-items:center;gap:6px}.pagination-controls select{border:1px solid var(--line);border-radius:7px;padding:7px 9px;background:#fff;font:11px Inter}.pagination-controls .btn{padding:7px 11px}.pagination-controls .btn:disabled{opacity:.45;cursor:not-allowed}.model-change-form .notice{margin-bottom:16px}.model-change-form fieldset{border:1px solid var(--line);border-radius:8px;padding:12px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}.model-change-form fieldset legend{padding:0 6px;color:var(--muted);font-size:10px;font-weight:700}.loss-sections{display:grid;gap:18px;margin-top:18px}.loss-section{border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#fff}.loss-section h3{margin:0;padding:12px 14px;background:#f8fafb;border-bottom:1px solid var(--line);font-size:13px}.loss-section table{width:100%;border-collapse:collapse}.loss-section th,.loss-section td{border-bottom:1px solid var(--line);padding:8px;vertical-align:top}.loss-section th{font-size:10px;color:var(--muted);text-align:left;background:#fbfcfd}.loss-section input{width:100%;min-width:90px;border:1px solid var(--line);border-radius:6px;padding:8px;font:11px Inter}.loss-time-input{max-width:80px}@media(max-width:900px){.loss-section{overflow-x:auto}.loss-section table{min-width:900px}}@media(max-width:600px){.table-pagination{align-items:flex-start;flex-direction:column}}';document.head.appendChild(style)}
function toast(message,error=false){const el=$('#toast');el.textContent=message;el.className=`toast show${error?' error':''}`;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.className='toast',3200)}
function navigate(view){$$('.view').forEach(x=>x.classList.remove('active'));$(`#${view}View`).classList.add('active');$$('.nav-item').forEach(x=>x.classList.toggle('active',x.dataset.view===view));$('#pageTitle').textContent=titles[view][0];$('#pageSubtitle').textContent=titles[view][1];$('#sidebar').classList.remove('open');if(view==='generated')renderHistory();if(view==='dashboard')updateDocumentDashboard()}
window.hubOpenFormatosView=view=>{if(!titles[view]||!$(`#${view}View`))return false;navigate(view);return true}
function initNavigation(){$$('.nav-item').forEach(b=>b.onclick=()=>navigate(b.dataset.view));$$('[data-go]').forEach(b=>b.onclick=()=>navigate(b.dataset.go));$('#menuToggle').onclick=()=>$('#sidebar').classList.toggle('open')}
function renderTable(kind,rows){if(kind==='plan'){renderProductionTable(rows);return}if(kind==='employees'){renderEmployeeTable(rows);return}const head=$(`#${kind}Head`),body=$(`#${kind}Body`);if(!rows.length){head.innerHTML='';body.innerHTML='<tr><td><div class="empty">No hay resultados.</div></td></tr>';return}const headers=Object.keys(rows[0]).slice(0,10);head.innerHTML=`<tr>${headers.map(h=>`<th>${escapeHtml(h)}</th>`).join('')}</tr>`;body.innerHTML=rows.slice(0,500).map(r=>`<tr data-index="${state[kind].indexOf(r)}">${headers.map(h=>`<td title="${escapeHtml(r[h])}">${escapeHtml(r[h])}</td>`).join('')}</tr>`).join('')}
const escapeHtml=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

async function confirmDeletePassword(){
  const password=prompt('Escribe la contraseña para eliminar este documento:');
  if(password===null)return false;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(password));
  const hash=[...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
  if(hash==='45a24631c7de203e7fd2ebc394a5f3d9b37bcccc0fa6e502a592ae3794be66d8')return true;
  toast('Contraseña incorrecta. No se eliminó el documento.',true);
  return false;
}

export class EmployeeAutocomplete{
  constructor({input,results,employees,placeholder='',fieldName='',selected=null,onSelect=()=>{}}){this.input=input;this.results=results;this.employees=typeof employees==='function'?employees:()=>employees||[];this.fieldName=fieldName;this.onSelect=onSelect;this.matches=[];this.activeIndex=-1;this.selected=null;if(placeholder)this.input.placeholder=placeholder;if(selected)this.setSelected(selected);input.addEventListener('input',()=>{this.selected=null;this.search()});input.addEventListener('keydown',event=>this.onKeydown(event));document.addEventListener('click',event=>{if(!this.results.contains(event.target)&&event.target!==this.input)this.close()})}
  search(){const query=normalizeColumnName(this.input.value);if(!query){this.close();return}this.matches=this.employees().filter(employee=>[employee.employeeNumber,employee.fullName,employee.area,employee.line].some(value=>normalizeColumnName(value).includes(query))).slice(0,10);this.activeIndex=-1;this.render()}
  render(){if(!this.matches.length){this.results.innerHTML='<div class="empty compact">Sin coincidencias.</div>';this.results.hidden=false;return}this.results.innerHTML=this.matches.map((employee,index)=>`<button type="button" class="autocomplete-item" data-index="${index}"><span class="autocomplete-avatar">${escapeHtml((employee.fullName||employee.employeeNumber).slice(0,2).toUpperCase())}</span><span class="autocomplete-copy"><strong>${escapeHtml(employee.employeeNumber)} · ${escapeHtml(employee.fullName)}</strong><small>${escapeHtml([employee.area,employee.shift,employee.line].filter(Boolean).join(' · '))}</small></span></button>`).join('');this.results.hidden=false;this.results.querySelectorAll('.autocomplete-item').forEach(button=>button.onclick=()=>this.select(this.matches[+button.dataset.index]))}
  onKeydown(event){if(this.results.hidden||!this.matches.length)return;if(event.key==='ArrowDown'){event.preventDefault();this.activeIndex=Math.min(this.activeIndex+1,this.matches.length-1)}else if(event.key==='ArrowUp'){event.preventDefault();this.activeIndex=Math.max(this.activeIndex-1,0)}else if(event.key==='Enter'&&this.activeIndex>=0){event.preventDefault();this.select(this.matches[this.activeIndex]);return}else if(event.key==='Escape'){this.close();return}else return;this.results.querySelectorAll('.autocomplete-item').forEach((item,index)=>item.classList.toggle('active',index===this.activeIndex))}
  setSelected(employee){this.selected=employee;this.input.value=employee?.fullName||employee?.employeeNumber||''}
  clear(){this.selected=null;this.input.value='';this.close()}
  select(employee){this.setSelected(employee);this.close();this.onSelect(employee);document.dispatchEvent(new CustomEvent('employee-selected',{detail:{employee,fieldName:this.fieldName}}));return employee}
  close(){this.results.hidden=true;this.activeIndex=-1}
}

function renderEmployeeTable(rows){state.employeeFiltered=rows;const head=$('#employeeHead'),body=$('#employeeBody'),totalPages=Math.max(1,Math.ceil(rows.length/state.employeePageSize));if(state.employeePage>totalPages)state.employeePage=totalPages;const start=(state.employeePage-1)*state.employeePageSize,pageRows=rows.slice(start,start+state.employeePageSize);head.innerHTML='<tr><th>Employee Number</th><th>Full Name</th><th>Shift</th><th>Line</th><th>Area</th><th>Position</th><th>Operation</th></tr>';if(!rows.length){body.innerHTML='<tr><td colspan="7"><div class="empty">No hay empleados que coincidan con los filtros.</div></td></tr>'}else{body.innerHTML=pageRows.map(employee=>`<tr><td><strong>${escapeHtml(employee.employeeNumber)}</strong></td><td>${escapeHtml(employee.fullName)}</td><td>${escapeHtml(employee.shift)}</td><td>${escapeHtml(employee.line)}</td><td>${escapeHtml(employee.area)}</td><td>${escapeHtml(employee.position)}</td><td>${escapeHtml(employee.operation)}</td></tr>`).join('')}renderEmployeePagination(rows.length,totalPages,start,pageRows.length)}
function renderEmployeePagination(total,totalPages,start,count){let box=$('#employeePagination');if(!box){const table=$('#employeeBody')?.closest('.table-card');if(!table)return;box=document.createElement('div');box.id='employeePagination';box.className='table-pagination';table.appendChild(box)}box.innerHTML=`<div class="pagination-info">${total?`${(start+1).toLocaleString()}-${(start+count).toLocaleString()} de ${total.toLocaleString()}`:'0 de 0'}</div><div class="pagination-controls"><label>Rows <select id="employeePageSize"><option value="25">25</option><option value="50">50</option><option value="100">100</option></select></label><button class="btn btn-light" id="employeePrevPage" type="button" ${state.employeePage<=1?'disabled':''}>Prev</button><span>${state.employeePage} / ${totalPages}</span><button class="btn btn-light" id="employeeNextPage" type="button" ${state.employeePage>=totalPages?'disabled':''}>Next</button></div>`;$('#employeePageSize').value=String(state.employeePageSize);$('#employeePageSize').onchange=event=>{state.employeePageSize=Number(event.target.value)||25;state.employeePage=1;renderEmployeeTable(state.employeeFiltered)};$('#employeePrevPage').onclick=()=>{state.employeePage=Math.max(1,state.employeePage-1);renderEmployeeTable(state.employeeFiltered)};$('#employeeNextPage').onclick=()=>{state.employeePage=Math.min(totalPages,state.employeePage+1);renderEmployeeTable(state.employeeFiltered)}}
function employeeOptions(field){return[...new Set(state.employees.map(employee=>String(employee[field]??'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))}
function populateEmployeeFilters(){for(const[id,field,label]of[['shiftFilter','shift','Todos los turnos'],['employeeLineFilter','line','Todas las lineas'],['areaFilter','area','Todas las areas']]){const select=$(`#${id}`);select.innerHTML=`<option value="">${label}</option>${employeeOptions(field).map(value=>`<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}`;select.disabled=false}}
function applyEmployeeFilters(resetPage=true){if(resetPage)state.employeePage=1;const query=normalizeColumnName($('#employeeSearch').value),shift=$('#shiftFilter').value,line=$('#employeeLineFilter').value,area=$('#areaFilter').value;let rows=state.employees.filter(employee=>!query||[employee.employeeNumber,employee.fullName,employee.line,employee.area,employee.position,employee.operation].some(value=>normalizeColumnName(value).includes(query)));if(shift)rows=rows.filter(employee=>String(employee.shift)===shift);if(line)rows=rows.filter(employee=>String(employee.line)===line);if(area)rows=rows.filter(employee=>String(employee.area)===area);renderEmployeeTable(rows);$('#employeeMeta').textContent=`${rows.length.toLocaleString()} de ${state.employees.length.toLocaleString()} empleados encontrados`}
function selectEmployee(employee){state.selectedEmployee=employee;const box=$('#selectedEmployeeSummary');box.hidden=false;box.innerHTML=`<div class="selected-heading"><h3>Empleado seleccionado</h3><span>Ready</span></div><div class="selected-grid"><div><small>Employee Number</small><strong>${escapeHtml(employee.employeeNumber)}</strong></div><div><small>Full Name</small><strong>${escapeHtml(employee.fullName)}</strong></div><div><small>Shift</small><strong>${escapeHtml(employee.shift)}</strong></div><div><small>Line</small><strong>${escapeHtml(employee.line)}</strong></div><div><small>Area</small><strong>${escapeHtml(employee.area)}</strong></div></div>`}

function scheduleLabel(schedule){return`${schedule.date} ${schedule.shift} · ${Number(schedule.quantity).toLocaleString('es-MX')}`}
function isSignedPayload(raw){try{return JSON.parse(raw)?.kind==='signature'}catch{return false}}
function signaturePayload(raw){try{const value=typeof raw==='string'?JSON.parse(raw):raw;return value?.kind==='signature'?value:null}catch{return null}}
function materialValuesForItem(item={}){
  const saved=item.values||{},rolling=String(saved.rolling||item.order||'').trim();
  const plan=state.plan.find(record=>normalizeColumnName(record.rolling||record.orderNo)===normalizeColumnName(rolling))||{};
  return{...saved,internalModel:saved.internalModel||item.internalModel||plan.internalModel||'',customerModel:saved.customerModel||item.customerModel||plan.customerModel||'',rolling:rolling||plan.rolling||plan.orderNo||''};
}
function materialIdentityForItem(item={}){return buildMaterialDocumentIdentity(materialValuesForItem(item))}
function displayMaterialReportNumber(reportNumber=''){return String(reportNumber||'').replace(/^MDR-/,'NMMDR-')}
function pendingCommentForItem(item={},reasons=[]){
  const values=item.values||{},codes=[...new Set(reasons.map(reason=>String(reason.code||'').split('-')[0]))],labels={efm:'EFM',sap:sapDisplayName(values),pfa:'PFA',qm:'QM'};
  return codes.map(code=>{const text=String(values[`${code}Comments`]||'').trim();return text?`${labels[code]||code.toUpperCase()}: ${text}`:null}).filter(Boolean).join(' · ');
}
function npiFollowerForItem(item={},reasons=[]){
  const values=item.values||{},codes=new Set(reasons.map(reason=>String(reason.code||'').split('-')[0])),fields=[];
  if(codes.has('sap'))fields.push('sapNpiSignature');
  if(codes.has('efm'))fields.push('efmNpiSignature');
  if(codes.has('pfa'))fields.push('pfaNpiSignature');
  if(codes.has('qm'))fields.push('qmNpiSignature');
  fields.push('sapNpiSignature','efmNpiSignature','pfaNpiSignature','qmNpiSignature');
  for(const field of [...new Set(fields)]){const signature=signaturePayload(values[field]);if(signature)return[signature.fullName,signature.employeeNumber].filter(Boolean).join(' · ')}
  return'Sin firma NPI';
}
function sapDisplayName(values={}){return values.materialDeliveryMode==='noTrail'?'WH':'SAP'}
function sectionApplies(values,section){const field=values[`applies${section.charAt(0).toUpperCase()}${section.slice(1)}`];return field===undefined?section!=='sap':field!=='0'&&field!==false}
function missingMaterialSignatures(values){
  const required=[],warehouse=values.materialDeliveryMode==='noTrail'?'WH':'SAP';
  const add=(field,label)=>required.push({field,label});
  if(sectionApplies(values,'efm')){add('efmNpiSignature','EFM: firma NPI');add('efmDeliveryEfmSignature','EFM: firma de entrega');if(values.efmReturnStatus==='returned')add('efmReturnEfmSignature','EFM: firma de devolucion');}
  if(sectionApplies(values,'sap')){add('sapNpiSignature',warehouse+': firma NPI de requisicion');if(['returned','scrap'].includes(values.sapReturnStatus))add('sapReturnSignature',warehouse+(values.materialDeliveryMode==='noTrail'?': firma NPI de Devolution':': firma NPI de devolucion/Scrap'));}
  if(sectionApplies(values,'pfa')){add('pfaNpiSignature','PFA: firma NPI');add('pfaSignature','PFA: firma de entrega');if(values.materialDeliveryMode==='noTrail'&&values.pfaReturnStatus==='returned')add('pfaReturnSignature','PFA: firma de devolucion');}
  if(sectionApplies(values,'qm')){add('qmNpiSignature','QM: firma NPI');add('qmDeliveryQmSignature','QM: firma de entrega');if(values.qmReturnStatus==='returned')add('qmReturnQmSignature','QM: firma de devolucion');}
  return required.filter(({field})=>!isSignedPayload(values[field]));
}
function reportPendingReasons(item){
  if(item?.type!=='material')return[];
  const values=item.values||{},reasons=[];
  if(sectionApplies(values,'efm')){
    if(String(values.efmReturnStatus||'').trim().toLowerCase()==='pending'||!/^\d{4}-\d{2}-\d{2}$/.test(String(values.efmReturnDate||'').trim()))reasons.push({code:'efm-return',label:'EFM: retorno pendiente'});
    if(!isSignedPayload(values.efmNpiSignature)||!isSignedPayload(values.efmDeliveryEfmSignature))reasons.push({code:'efm-signature',label:'EFM: falta firma de entrega'});
  }
  if(sectionApplies(values,'sap')){
    if(!['returned','scrap'].includes(String(values.sapReturnStatus||'').trim().toLowerCase()))reasons.push({code:'sap-return',label:'SAP: retorno pendiente'});
    if(['returned','scrap'].includes(values.sapReturnStatus)&&!isNpiSapSignature(values.sapReturnSignature))reasons.push({code:'sap-return-signature',label:'SAP: falta firma de Devolution/Scrap'});
    if(!isNpiSapSignature(values.sapNpiSignature))reasons.push({code:'sap-signature',label:'SAP: falta firma NPI'});
  }
  if(sectionApplies(values,'pfa')){
    if(values.materialDeliveryMode==='noTrail'&&values.pfaReturnStatus!=='returned')reasons.push({code:'pfa-return',label:'PFA: retorno pendiente'});
    if(values.materialDeliveryMode==='noTrail'&&values.pfaReturnStatus==='returned'){if(!hasPfaReturnEvidence(values))reasons.push({code:'pfa-return-evidence',label:'PFA: falta evidencia de devolucion'});if(!isPfaReturnSignature(values.pfaReturnSignature))reasons.push({code:'pfa-return-signature',label:'PFA: falta firma de devolucion'});}
    if(!isSignedPayload(values.pfaNpiSignature)||!isSignedPayload(values.pfaSignature))reasons.push({code:'pfa-signature',label:'PFA: falta firma'});
  }
  if(sectionApplies(values,'qm')){
    if(String(values.qmReturnStatus||'').trim().toLowerCase()==='pending'||!/^\d{4}-\d{2}-\d{2}$/.test(String(values.qmReturnDate||'').trim()))reasons.push({code:'qm-return',label:'QM: retorno pendiente'});
    if(!isSignedPayload(values.qmNpiSignature)||!isSignedPayload(values.qmDeliveryQmSignature))reasons.push({code:'qm-signature',label:'QM: falta firma'});
  }
  return reasons;
}
function documentStateForRecord(record){const rolling=String(record?.rolling||record?.orderNo||'').trim();if(!rolling)return{label:'Seleccionar',status:'none'};const matches=historyItems.filter(item=>item.type==='material'&&String(item.order||'').trim()===rolling);if(!matches.length)return{label:'Seleccionar',status:'none'};const pending=matches.some(item=>reportPendingReasons(item).length>0);return pending?{label:'Pendiente',status:'pending'}:{label:'Terminado',status:'done'}}
function renderProductionTable(rows){const head=$('#planHead'),body=$('#planBody');head.innerHTML='<tr><th>Line</th><th>Rolling</th><th>Material Code</th><th>Internal Model</th><th>Customer Model</th><th>Material Type</th><th>Destination</th><th>Plan Quantity</th><th>Documento</th><th>Schedule</th></tr>';if(!rows.length){body.innerHTML='<tr><td colspan="10"><div class="empty">No hay registros que coincidan con los filtros.</div></td></tr>';return}body.innerHTML=rows.slice(0,1000).map(record=>{const docState=documentStateForRecord(record);return`<tr><td>${escapeHtml(record.line)}</td><td><strong>${escapeHtml(record.rolling)}</strong></td><td>${escapeHtml(record.materialCode)}</td><td>${escapeHtml(record.internalModel)}</td><td>${escapeHtml(record.customerModel)}</td><td>${escapeHtml(record.materialType)}</td><td>${escapeHtml(record.destination)}</td><td>${escapeHtml(record.planQuantity)}</td><td><button class="btn btn-primary select-record document-status-${docState.status}" data-record-id="${escapeHtml(record.id)}" type="button">${docState.label}</button></td><td class="schedule-list">${record.schedules.length?record.schedules.map(schedule=>`<span class="schedule-chip">${escapeHtml(scheduleLabel(schedule))}</span>`).join(''):'-'}</td></tr>`}).join('');body.querySelectorAll('.select-record').forEach(button=>button.onclick=()=>selectProductionRecord(state.plan.find(record=>record.id===button.dataset.recordId)))}
function rememberProductionRecord(record,selectedSchedule=null){try{localStorage.setItem('npi_selected_production_record_v1',JSON.stringify({record,selectedSchedule,selectedAt:new Date().toISOString()}))}catch{}}
function selectProductionRecord(record,scheduleIndex=0){if(!record)return;state.currentProductionRecord=record;state.selectedSchedule=record.schedules[scheduleIndex]||null;rememberProductionRecord(state.currentProductionRecord,state.selectedSchedule);renderSelectedRecord();document.dispatchEvent(new CustomEvent('production-record-selected',{detail:{record:state.currentProductionRecord,selectedSchedule:state.selectedSchedule}}));toast('Registro de produccion seleccionado')}
const productionAdjustmentFields=[['line','Line'],['materialType','Material Type'],['destination','Destination'],['brand','Brand'],['peDoc','PE Doc'],['orderQty','Order Qty'],['planQuantity','Plan Quantity'],['productionDate','Production Date'],['workOrderNo','Work Order No.'],['plannedStartTime','Planned Start Time'],['plannedEndTime','Planned End Time'],['orderRemarks','Order Remarks'],['priority','Priority'],['productionStatus','Production Status'],['planningStatus','Planning Status'],['scheduleStatus','Schedule Status'],['remark','Remark']];
function adjustmentEditorMarkup(record){const field=record.selectedAdjustmentField||Object.keys(record.manualAdjustments||{})[0]||'line',label=productionAdjustmentFields.find(item=>item[0]===field)?.[1]||field,original=record.importedRaw?.[field]??'',effective=record.raw?.[field]??'',active=Object.hasOwn(record.manualAdjustments||{},field),type=field==='productionDate'?'date':(['orderQty','planQuantity'].includes(field)?'number':'text');return`<div class="production-adjustment"><div class="adjustment-title"><div><h4>Ajuste manual</h4><small>El valor importado se conserva; la página muestra el valor efectivo.</small></div>${active?'<span>Ajuste activo</span>':''}</div><div class="adjustment-values"><div><small>Importado · ${escapeHtml(label)}</small><strong id="adjustmentImportedValue">${escapeHtml(original||'—')}</strong></div><div><small>Efectivo</small><strong id="adjustmentEffectiveValue">${escapeHtml(effective||'—')}</strong></div></div><div class="adjustment-form"><label>Campo<select id="adjustmentField">${productionAdjustmentFields.map(([value,text])=>`<option value="${value}" ${value===field?'selected':''}>${escapeHtml(text)}</option>`).join('')}</select></label><label>Nuevo valor<input id="adjustmentValue" type="${type}" value="${escapeHtml(effective)}"></label><label class="adjustment-reason">Motivo<input id="adjustmentReason" placeholder="Motivo obligatorio"></label><div class="adjustment-actions"><button class="btn btn-light" id="retireProductionAdjustment" type="button" ${active?'':'disabled'}>Retirar ajuste</button><button class="btn btn-primary" id="saveProductionAdjustment" type="button">Guardar ajuste</button></div></div></div>`}
async function reloadSelectedProductionRecord(lotId){const plan=await dataService.getProductionPlanRows({force:true});if(!plan?.rows)throw new Error('No fue posible recargar Production Plan.');renderProductionDataset(plan);const record=state.plan.find(item=>item.id===lotId);if(record)selectProductionRecord(record);return record}
async function saveSelectedProductionAdjustment(){const record=state.currentProductionRecord,field=$('#adjustmentField').value,value=$('#adjustmentValue').value,reason=$('#adjustmentReason').value,button=$('#saveProductionAdjustment');button.disabled=true;try{await dataService.saveProductionPlanAdjustment(record.id,field,value,reason);await reloadSelectedProductionRecord(record.id);toast('Ajuste manual guardado y aplicado como valor efectivo')}catch(error){toast(error.message,true);button.disabled=false}}
async function retireSelectedProductionAdjustment(){const record=state.currentProductionRecord,field=$('#adjustmentField').value,button=$('#retireProductionAdjustment');button.disabled=true;try{await dataService.retireProductionPlanAdjustment(record.id,field);await reloadSelectedProductionRecord(record.id);toast('Ajuste retirado; se restauró el valor importado')}catch(error){toast(error.message,true);button.disabled=false}}
function renderSelectedRecord(){const record=state.currentProductionRecord,box=$('#selectedProductionSummary');if(!record){box.hidden=true;return}box.hidden=false;box.innerHTML=`<div class="selected-heading"><h3>Registro seleccionado</h3><span>Ready</span></div><div class="selected-grid"><div><small>Rolling / Order</small><strong>${escapeHtml(record.rolling||record.orderNo)}</strong></div><div><small>Material Code</small><strong>${escapeHtml(record.materialCode)}</strong></div><div><small>Internal Model</small><strong>${escapeHtml(record.internalModel)}</strong></div><div><small>Customer Model</small><strong>${escapeHtml(record.customerModel)}</strong></div><div><small>Destination</small><strong>${escapeHtml(record.destination)}</strong></div></div>${record.schedules.length?`<div class="schedule-picker"><label>Selected schedule</label><select id="selectedScheduleInput">${record.schedules.map((schedule,index)=>`<option value="${index}" ${schedule===state.selectedSchedule?'selected':''}>${escapeHtml(scheduleLabel(schedule))}</option>`).join('')}</select></div>`:'<div class="schedule-picker"><label>Sin programacion disponible</label></div>'}${adjustmentEditorMarkup(record)}`;const picker=$('#selectedScheduleInput');if(picker)picker.onchange=()=>selectProductionRecord(record,+picker.value);$('#adjustmentField').onchange=event=>{record.selectedAdjustmentField=event.target.value;renderSelectedRecord()};$('#saveProductionAdjustment').onclick=saveSelectedProductionAdjustment;$('#retireProductionAdjustment').onclick=retireSelectedProductionAdjustment}
function uniqueOptions(field){return[...new Set(state.plan.map(record=>String(record[field]??'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))}
function populatePlanFilters(){for(const[id,field,label]of[['lineFilter','line','Todas las lineas'],['modelFilter','internalModel','Todos los modelos'],['destinationFilter','destination','Todos los destinos']]){const select=$(`#${id}`);select.innerHTML=`<option value="">${label}</option>${uniqueOptions(field).map(value=>`<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}`;select.disabled=false}}
function applyPlanFilters(){const query=$('#planSearch').value,line=$('#lineFilter').value,model=$('#modelFilter').value,destination=$('#destinationFilter').value;let rows=filterRows(state.plan,query);if(line)rows=rows.filter(record=>String(record.line)===line);if(model)rows=rows.filter(record=>String(record.internalModel)===model);if(destination)rows=rows.filter(record=>String(record.destination)===destination);renderProductionTable(rows);$('#planMeta').textContent=`${rows.length.toLocaleString()} de ${state.plan.length.toLocaleString()} registros`}

function renderProductionDataset(database){state.plan=database.rows||[];renderTable('plan',state.plan);$('#planSearch').disabled=false;$('#planMeta').textContent=`${state.plan.length.toLocaleString()} registros · origen: ${database.source}${database.offline?' (caché offline)':''}`;$('#planCount').textContent=state.plan.length.toLocaleString();$('#planStatus').textContent=database.metadata?.fileName||'Production Plan · Neon/R2';populatePlanFilters();refreshMaterialLookup();updateDocumentDashboard()}
function importStatusLabel(status){return{uploaded:'Cargado',staging:'Preparando',invalid:'Bloqueado',ready:'Listo para aplicar',applying:'Aplicando',applied:'Aplicado',cancelled:'Cancelado',failed:'Error'}[status]||status}
async function renderProductionImportPreview(value){const preview=value?.conflicts?value:await dataService.getProductionPlanImport(value.id),box=$('#productionImportPreview'),status=$('#productionImportStatus'),apply=$('#applyProductionImport'),size=preview.source_file_versions?.size_bytes||value.sizeBytes||0;state.pendingProductionImport=preview;box.hidden=false;$('#productionImportFile').textContent=`${preview.source_file_versions?.original_name||value.fileName||'Production Plan'} · ${Number(size).toLocaleString('es-MX')} bytes · versión ${preview.source_file_versions?.version||value.sourceVersion||'-'}`;status.textContent=importStatusLabel(preview.status);status.className=`import-status ${preview.status}`;$$('[data-import-count]').forEach(node=>node.textContent=Number(preview[node.dataset.importCount]||0).toLocaleString('es-MX'));const conflicts=preview.conflicts||[],conflictBox=$('#productionImportConflicts');conflictBox.hidden=!conflicts.length;conflictBox.innerHTML=conflicts.slice(0,30).map(conflict=>`<div class="import-conflict"><span><strong>${escapeHtml(conflict.conflict_type)}</strong>${conflict.field_name?` · ${escapeHtml(conflict.field_name)}`:''}</span><span>${escapeHtml(conflict.severity)}</span></div>`).join('')+(conflicts.length>30?`<small>Y ${(conflicts.length-30).toLocaleString('es-MX')} conflictos más.</small>`:'');apply.disabled=preview.status!=='ready'||Number(preview.blocking_conflict_count)>0;return preview}
async function stageProductionPlan(file,parsed){if(!dataService.stageProductionPlanImport)return null;const auth=await dataService.getAuthState?.();if(!auth?.authenticated)return null;$('#planDriveStatus').textContent='Subiendo a Neon/R2…';const preview=await dataService.stageProductionPlanImport(file,parsed);await renderProductionImportPreview(preview);$('#planDriveStatus').textContent=preview.status==='ready'?'Pendiente de aplicar':'Importación bloqueada';return preview}
async function applyPendingProductionImport(){const preview=state.pendingProductionImport;if(!preview)return;const button=$('#applyProductionImport');button.disabled=true;button.textContent='Aplicando…';try{const result=await dataService.applyProductionPlanImport(preview.id);await renderProductionImportPreview({...preview,...result,status:'applied',conflicts:preview.conflicts||[]});if(state.pendingProductionFile){await dataService.replaceProductionPlan(state.pendingProductionFile);state.pendingProductionFile=null}if(result.plan){renderProductionDataset(result.plan);const ui=activeUi('plan');ui.name.textContent=result.plan.metadata?.fileName||'Production Plan · Neon/R2';ui.date.textContent=new Date(result.plan.metadata?.uploadedAt||Date.now()).toLocaleString('es-MX');ui.status.textContent=`Neon/R2 · activo · v${result.plan.metadata?.version||'-'}`}toast(result.alreadyApplied?'La versión ya estaba aplicada':'Production Plan aplicado correctamente')}catch(error){toast(error.message,true);await renderProductionImportPreview(preview).catch(()=>{})}finally{button.textContent='Aplicar versión'}}
async function cancelPendingProductionImport(){const preview=state.pendingProductionImport;if(!preview)return;const button=$('#cancelProductionImport');button.disabled=true;try{const cancelled=await dataService.cancelProductionPlanImport(preview.id);await renderProductionImportPreview({...preview,...cancelled,conflicts:preview.conflicts||[]});toast('Importación cancelada; el archivo queda marcado para limpieza posterior');await fetchActiveResource('plan')}catch(error){toast(error.message,true)}finally{button.disabled=false}}

async function loadFile(file,kind,persist=false){if(!file)return;try{if(persist){if(kind==='plan')await dataService.uploadProductionPlan(file);else await dataService.uploadEmployeeDatabase(file)}const result=kind==='plan'?await readProductionPlan(file):kind==='employees'?await readEmployeeDatabase(file):await readExcel(file);state[kind]=result.rows;state[`${kind}File`]=result;if(kind==='employees')state.employeePage=1;renderTable(kind,result.rows);$(`#${kind}Search`).disabled=false;if(kind==='plan'){$('#planFileName').textContent=result.fileName;$('#planLoadedAt').textContent=new Date(result.loadedAt).toLocaleString('es-MX');$('#planMeta').textContent=`${result.rows.length.toLocaleString()} registros · Hoja: ${result.sheetName} · Encabezado: fila ${result.headerRow}`;$('#planCount').textContent=result.rows.length.toLocaleString();$('#planStatus').textContent=result.fileName;populatePlanFilters();refreshMaterialLookup()}else{$('#employeeFileName').textContent=result.fileName;$('#employeeLoadedAt').textContent=new Date(result.loadedAt).toLocaleString('es-MX');$('#employeeMeta').textContent=`${result.rows.length.toLocaleString()} empleados · ${result.duplicates.toLocaleString()} duplicados eliminados · ${result.rejected||0} rechazados · Hoja: ${result.sheetName} · Encabezado: fila ${result.headerRow}`;setText('#employeeCount',result.rows.length.toLocaleString());setText('#employeeStatus',result.fileName);populateEmployeeFilters()}toast(`${file.name} cargado correctamente`);return result}catch(e){const prefix=kind==='plan'?'plan':'employee';$(`#${prefix}Meta`).textContent=e.message;$(`#${prefix}Head`).innerHTML='';$(`#${prefix}Body`).innerHTML=`<tr><td><div class="empty">${escapeHtml(e.message)}</div></td></tr>`;toast(e.message,true);throw e}}
function initImports(){$('#planInput').onchange=e=>loadFile(e.target.files[0],'plan',true);$('#employeeInput').onchange=e=>loadFile(e.target.files[0],'employees',true);$('#planSearch').oninput=applyPlanFilters;['lineFilter','modelFilter','destinationFilter'].forEach(id=>$(`#${id}`).onchange=applyPlanFilters);$('#employeeSearch').addEventListener('input',()=>applyEmployeeFilters(true));['shiftFilter','employeeLineFilter','areaFilter'].forEach(id=>$(`#${id}`).onchange=()=>applyEmployeeFilters(true));new EmployeeAutocomplete({input:$('#employeeSearch'),results:$('#employeeAutocompleteResults'),employees:()=>state.employees,placeholder:'Buscar numero, nombre, area o linea...',fieldName:'Employees search',onSelect:selectEmployee});const dz=$('#planDrop');dz.onclick=()=>$('#planInput').click();['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('drag')}));['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('drag')}));dz.addEventListener('drop',e=>replaceActiveResource('plan',e.dataTransfer.files[0]))}

function activeUi(kind){return kind==='plan'?{name:$('#planFileName'),date:$('#planLoadedAt'),status:$('#planDriveStatus'),message:'No active production plan found'}:{name:$('#employeeFileName'),date:$('#employeeLoadedAt'),status:$('#employeeDriveStatus'),message:'No active employee database found'}}
async function fetchActiveResource(kind,force=false){const ui=activeUi(kind);ui.status.textContent='Loading';try{if(kind==='plan'&&dataService.getProductionPlanRows){const database=await dataService.getProductionPlanRows({force});if(database?.rows?.length){renderProductionDataset(database);ui.name.textContent=database.metadata?.fileName||'Production Plan · Neon/R2';ui.date.textContent=database.metadata?.uploadedAt?new Date(database.metadata.uploadedAt).toLocaleString('es-MX'):'-';ui.status.textContent=database.offline?'Neon/R2 · caché offline':'Neon/R2 · activo';state.planActiveMetadata=database.metadata||{};return database}}if(kind==='employees'&&dataService.getEmployees){const database=await dataService.getEmployees({force});if(database?.rows){state.employees=database.rows;state.employeePage=1;renderTable('employees',database.rows);$('#employeesSearch').disabled=false;$('#employeeMeta').textContent=`${database.rows.length.toLocaleString()} empleados · origen: ${database.source}${database.offline?' (caché sin conexión)':''}`;setText('#employeeCount',database.rows.length.toLocaleString());setText('#employeeStatus',database.metadata?.fileName||'Supabase');populateEmployeeFilters();ui.name.textContent=database.metadata?.fileName||'Employee Database · Supabase';ui.date.textContent=database.metadata?.uploadedAt?new Date(database.metadata.uploadedAt).toLocaleString('es-MX'):'-';ui.status.textContent=database.offline?'Supabase · caché offline':'Supabase · activo';state.employeesActiveMetadata=database.metadata||{};return database}}const active=kind==='plan'?await dataService.getActiveProductionPlan():await dataService.getActiveEmployeeDatabase();if(!active){ui.name.textContent=ui.message;ui.date.textContent='-';ui.status.textContent='Not found';return null}await loadFile(active.file,kind,false);const metadata=active.metadata||{};ui.name.textContent=metadata.fileName||active.file.name;ui.date.textContent=metadata.uploadedAt?new Date(metadata.uploadedAt).toLocaleString('es-MX'):'-';ui.status.textContent=`Active · v${metadata.version||1}`;state[`${kind}ActiveMetadata`]=metadata;return active}catch(error){ui.status.textContent='Connection error';toast(`${kind==='plan'?'Production Plan':'Employees'}: ${error.message}`,true);throw error}}
async function replaceActiveResource(kind,file){if(!file)return;const ui=activeUi(kind);ui.status.textContent=navigator.onLine?`Validando ${file.size.toLocaleString('es-MX')} bytes…`:'Guardando sin conexión…';try{if(kind==='plan'){state.pendingProductionImport=null;state.pendingProductionFile=null;$('#productionImportPreview').hidden=true;$('#applyProductionImport').disabled=true;const parsed=await loadFile(file,kind,false);let preview=null;try{preview=await stageProductionPlan(file,parsed)}catch(error){ui.status.textContent=`Neon/R2 rechazó ${file.size.toLocaleString('es-MX')} bytes`;toast(error.message,true);updateSyncStatus();return}if(preview){state.pendingProductionFile=file;ui.name.textContent=file.name;ui.date.textContent=new Date().toLocaleString('es-MX');ui.status.textContent=importStatusLabel(preview.status);toast('Archivo validado. Revisa la vista previa antes de aplicar.');updateSyncStatus();return}const active=await dataService.replaceProductionPlan(file);ui.name.textContent=file.name;ui.date.textContent=new Date().toLocaleString('es-MX');ui.status.textContent=active?.metadata?.pendingSync?'Pendiente de sincronizar':'Guardado en este navegador';toast(`${file.name} guardado en el respaldo configurado`);updateSyncStatus();return}const active=await dataService.replaceEmployeeDatabase(file),parsed=await loadFile(file,kind,false);let supabaseResult=null;if(dataService.importEmployeeDatabase)supabaseResult=await dataService.importEmployeeDatabase(file,parsed);ui.name.textContent=file.name;ui.date.textContent=new Date().toLocaleString('es-MX');ui.status.textContent=active?.metadata?.pendingSync||supabaseResult?.pendingSync?'Pendiente de sincronizar':'Guardado';toast(active?.metadata?.pendingSync||supabaseResult?.pendingSync?`${file.name} guardado; se sincronizará cuando haya conexión`:`${file.name} guardado como archivo activo`);updateSyncStatus()}catch(error){ui.status.textContent='No se pudo guardar';toast(error.message,true)}}
async function refreshActiveResources(){const results=await Promise.allSettled([fetchActiveResource('plan'),fetchActiveResource('employees')]);try{const pending=await dataService.getPendingProductionPlanImport?.();if(pending)await renderProductionImportPreview(pending)}catch(error){console.warn('No fue posible restaurar la importación pendiente de Production Plan:',error)}return results}
function initProductionPlanRealtime(){
  if(productionPlanRealtimeInit)return productionPlanRealtimeInit;
  productionPlanRealtimeInit=(async()=>{
    const previous=productionPlanRealtimeSubscription;productionPlanRealtimeSubscription=null;
    if(previous)await previous.unsubscribe();
    if(!dataService.subscribeToProductionPlanChanges)return null;
    productionPlanRealtimeSubscription=await dataService.subscribeToProductionPlanChanges(()=>{
      clearTimeout(realtimePlanReloadTimer);
      realtimePlanReloadTimer=setTimeout(async()=>{try{await fetchActiveResource('plan');toast('Production Plan actualizado automáticamente desde Neon/R2')}catch(error){toast(`No fue posible actualizar el plan: ${error.message}`,true)}},400);
    });
    return productionPlanRealtimeSubscription;
  })().finally(()=>{productionPlanRealtimeInit=null});
  return productionPlanRealtimeInit;
}
function initPersistentResourceHandlers(){$('#planInput').onchange=event=>replaceActiveResource('plan',event.target.files[0]);$('#employeeInput').onchange=event=>replaceActiveResource('employees',event.target.files[0]);$('#refreshPlan').onclick=()=>fetchActiveResource('plan',true).catch(()=>{});$('#refreshEmployees').onclick=()=>fetchActiveResource('employees',true).catch(()=>{});$('#applyProductionImport').onclick=applyPendingProductionImport;$('#cancelProductionImport').onclick=cancelPendingProductionImport;$('#settingsForm').addEventListener('submit',()=>setTimeout(refreshActiveResources,0))}

async function paintCachedStartupData(){
  const [plan,employees,generated]=await Promise.allSettled([
    dataService.getCachedProductionPlanRows?.(),
    dataService.getCachedEmployees?.(),
    dataService.getCachedGeneratedFiles?.()
  ]);
  if(plan.value?.rows){
    renderProductionDataset(plan.value);
    const ui=activeUi('plan');
    ui.name.textContent=plan.value.metadata?.fileName||'Production Plan · cache';
    ui.date.textContent=plan.value.metadata?.uploadedAt?new Date(plan.value.metadata.uploadedAt).toLocaleString('es-MX'):'-';
    ui.status.textContent='Cache local · actualizando';
  }
  if(employees.value?.rows){
    state.employees=employees.value.rows;
    state.employeePage=1;
    renderTable('employees',employees.value.rows);
    $('#employeesSearch').disabled=false;
    $('#employeeMeta').textContent=`${employees.value.rows.length.toLocaleString()} empleados · cache local`;
    setText('#employeeCount',employees.value.rows.length.toLocaleString());
    setText('#employeeStatus',employees.value.metadata?.fileName||'Employee Database · cache');
    populateEmployeeFilters();
    const ui=activeUi('employees');
    ui.name.textContent=employees.value.metadata?.fileName||'Employee Database · cache';
    ui.date.textContent=employees.value.metadata?.uploadedAt?new Date(employees.value.metadata.uploadedAt).toLocaleString('es-MX'):'-';
    ui.status.textContent='Cache local · actualizando';
  }
  if(generated.value?.length){
    historyItems=generated.value;
    historyCanDelete=false;
    paintHistory();
    $('#fileCount').textContent=historyItems.length;
  }
}

function modelChangePlanValues(){const record=state.currentProductionRecord||{},schedule=state.selectedSchedule||{};return{date:schedule.date||record.productionDate||'',line:record.line||'',inputModel:record.internalModel||'',shift:schedule.shift||'',inputTime:record.plannedStartTime||'',materialType:record.materialType||'',rolling:record.rolling||record.orderNo||'',customerModel:record.customerModel||'',schedule:schedule.quantity?`${schedule.date||''} ${schedule.shift||''} · ${Number(schedule.quantity).toLocaleString('es-MX')}`:''}}
function setChangeValue(name,value,force=false){const input=$(`[data-change-field="${name}"]`);if(!input||value===undefined||value===null||value==='')return;if(!force&&input.dataset.dirty==='true')return;if(input.type==='checkbox'){input.checked=normalizeColumnName(value).includes(normalizeColumnName(input.value));return}input.value=value}
function loadModelChangeFromPlan(force=false){if(!state.currentProductionRecord){toast('Selecciona un registro en Production Plan o captura manualmente.',true);return}const values=modelChangePlanValues();['date','line','inputModel','shift','inputTime'].forEach(name=>setChangeValue(name,values[name],force));['materialTypeMckd3a','materialTypeMckd1','materialTypeCkd','materialTypeSkd'].forEach(name=>setChangeValue(name,values.materialType,force));renderModelChangePlanSummary();toast('Model Change actualizado desde Production Plan')}
function timeToMinutes(value){const match=String(value||'').match(/^(\d{1,2}):(\d{2})$/);if(!match)return null;return Number(match[1])*60+Number(match[2])}
function updateLossTime(inputSelector,finishSelector,totalSelector){const start=timeToMinutes($(inputSelector)?.value),finish=timeToMinutes($(finishSelector)?.value),total=$(totalSelector);if(start===null||finish===null||!total)return;let minutes=finish-start;if(minutes<0)minutes+=24*60;total.value=minutes}
function renderModelChangePlanSummary(){const box=$('#modelChangePlanSummary');if(!box)return;const v=modelChangePlanValues();if(!state.currentProductionRecord){box.innerHTML='<div class="notice">No hay Production Plan seleccionado. Puedes llenar el formato manualmente o abrir Production Plan para elegir un registro.</div>';return}box.innerHTML=`<div class="selected-heading"><h3>Registro usado</h3><button class="btn btn-light" type="button" data-go="plan">Abrir Production Plan</button></div><div class="selected-grid"><div><small>Line</small><strong>${escapeHtml(v.line)}</strong></div><div><small>Rolling</small><strong>${escapeHtml(v.rolling)}</strong></div><div><small>Internal Model</small><strong>${escapeHtml(v.inputModel)}</strong></div><div><small>Customer Model</small><strong>${escapeHtml(v.customerModel)}</strong></div><div><small>Schedule</small><strong>${escapeHtml(v.schedule||'-')}</strong></div><div><small>Shift</small><strong>${escapeHtml(v.shift)}</strong></div></div>`;box.querySelector('[data-go="plan"]').onclick=()=>navigate('plan')}
function sectionRowsMarkup(section){return section.rows.map(row=>`<tr><td>${escapeHtml(row.row===Number(section.titleCell.match(/\d+/)?.[0])?section.name:'')}</td><td><input data-change-field="${section.id}_${row.row}_issues" placeholder="Issues found"></td><td><input class="loss-time-input" data-change-field="${section.id}_${row.row}_time" type="number" min="0"></td><td><input data-change-field="${section.id}_${row.row}_mainIssue" placeholder="Main issue"></td><td><div class="employee-autocomplete"><input data-change-field="${section.id}_${row.row}_responsible" data-responsible-field="${section.id}_${row.row}_responsible" placeholder="Responsible" autocomplete="off"><div class="autocomplete-results" hidden></div></div></td><td><input data-change-field="${section.id}_${row.row}_responsibleTime" type="time"></td><td><input data-change-field="${section.id}_${row.row}_finishTime" type="time"></td></tr>`).join('')}
function modelChangeMarkup(){const m=MODEL_CHANGE_MAPPING;return `<div class="panel record-form model-change-form"><div class="form-hero"><div><h2>Model Change Format Rev.06 Loss Time Record</h2><p>Formulario basado en la plantilla original: ${escapeHtml(m.sheetName)}.</p></div><button class="btn btn-primary" id="loadModelChangePlan" type="button">Load from Production Plan</button></div><div id="modelChangePlanSummary" class="selected-record"></div><form class="form-body" id="modelChangeForm" novalidate><div class="fields"><label>${m.fields.date.label}<input data-change-field="date" type="date"></label><label>${m.fields.line.label}<input data-change-field="line"></label><label>${m.fields.outputModel.label}<input data-change-field="outputModel"></label><label>${m.fields.inputModel.label}<input data-change-field="inputModel"></label><label>${m.fields.shift.label}<select data-change-field="shift"><option value=""></option><option>Day</option><option>Night</option></select></label><label>${m.fields.inputTime.label}<input id="modelChangeInputTime" data-change-field="inputTime" type="time"></label><label>${m.fields.lastSerialNumber.label}<input data-change-field="lastSerialNumber"></label><label>${m.fields.firstSerialNumber.label}<input data-change-field="firstSerialNumber"></label><fieldset class="span-2"><legend>Material Type</legend><label><input data-change-field="materialTypeMckd3a" type="checkbox" value="MCKD-3A"> MCKD-3A</label><label><input data-change-field="materialTypeMckd1" type="checkbox" value="MCKD-1"> MCKD-1</label><label><input data-change-field="materialTypeCkd" type="checkbox" value="CKD"> CKD</label><label><input data-change-field="materialTypeSkd" type="checkbox" value="SKD"> SKD</label></fieldset></div><div class="loss-sections">${m.lossTimeSections.map(section=>`<section class="loss-section"><h3>${escapeHtml(section.name)}</h3><table><thead><tr><th>Area</th><th>Issues found</th><th>Time</th><th>Main issue</th><th>Responsible</th><th>Time</th><th>Finish time</th></tr></thead><tbody>${sectionRowsMarkup(section)}</tbody></table></section>`).join('')}</div><div class="fields"><label class="span-2">${m.fields.comments.label}<textarea data-change-field="comments"></textarea></label><label>${m.fields.finishChangeTime.label}<input id="modelChangeFinishTime" data-change-field="finishChangeTime" type="time"></label><label>${m.fields.totalTime.label}<input id="modelChangeTotalTime" data-change-field="totalTime" type="number" min="0"></label><label>${m.fields.pe.label}<div class="employee-autocomplete"><input data-change-field="pe" data-responsible-field="pe" autocomplete="off"><div class="autocomplete-results" hidden></div></div></label><label>${m.fields.efmModule.label}<div class="employee-autocomplete"><input data-change-field="efmModule" data-responsible-field="efmModule" autocomplete="off"><div class="autocomplete-results" hidden></div></div></label><label>${m.fields.efmFinal.label}<div class="employee-autocomplete"><input data-change-field="efmFinal" data-responsible-field="efmFinal" autocomplete="off"><div class="autocomplete-results" hidden></div></div></label><label>${m.fields.pfaSv.label}<div class="employee-autocomplete"><input data-change-field="pfaSv" data-responsible-field="pfaSv" autocomplete="off"><div class="autocomplete-results" hidden></div></div></label></div><div class="form-actions"><button class="btn btn-light" type="reset" style="border:1px solid var(--line)">Limpiar</button><button class="btn btn-primary" type="button" disabled title="Pendiente: generacion final del Excel">Generar archivo Excel</button></div></form></div>`}
function initModelChangeForm(){}
function npiRollings(record){return String(record?.peDoc||'').split(/[,;\n]+/).map(value=>value.trim()).filter(value=>/^NPI/i.test(value)&&!/\bMP\b/i.test(value))}
function selectedValues(){const r=state.currentProductionRecord||{};return{rolling:r.rolling||r.orderNo||'',order:r.orderNo||'',material:r.materialCode||'',internalModel:r.internalModel||'',customerModel:r.customerModel||'',quantity:state.selectedSchedule?.quantity||r.planQuantity||'',line:r.line||'',materialType:r.materialType||''}}
function localTime(){const date=new Date();return`${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`}
const materialInput=(name,type='text',value='')=>/SerialNumber$/.test(name)?`<div class="serial-input"><input name="${name}" type="${type}" value="${escapeHtml(value)}" autocomplete="off"><button class="serial-scan" type="button" data-scan-target="${name}" aria-label="Escanear número de serie Code 128"><span>▣</span> Escanear</button></div>`:`<input name="${name}" type="${type}" value="${escapeHtml(value)}">`;
const quantityControl=name=>`<div class="quantity-control"><button type="button" data-qty-action="decrease" aria-label="Disminuir cantidad">−</button><input name="${name}" type="number" min="0" step="1" value="0" inputmode="numeric"><button type="button" data-qty-action="increase" aria-label="Aumentar cantidad">+</button></div>`;
const dateControl=(name,value)=>`<div class="date-control"><input name="${name}" type="date" value="${escapeHtml(value)}"><button type="button" class="date-calendar" aria-label="Abrir calendario">▣</button><button type="button" class="date-today">Hoy</button></div>`;
const dateTimeControl=(dateName,timeName,value='',timeValue=localTime())=>`<div class="date-time-control">${dateControl(dateName,value)}<input name="${timeName}" type="time" value="${escapeHtml(timeValue)}" aria-label="Hora"></div>`;
const returnControl=prefix=>`<div class="efm-return-control"><select name="${prefix}ReturnStatus"><option value="pending">Pendiente</option><option value="returned">${['sap','pfa'].includes(prefix)?'Devolucion':'Devuelto'}</option>${prefix==='sap'?'<option value="scrap">Scrap</option>':''}</select><div class="date-time-control"><div class="date-control"><input name="${prefix}ReturnDate" type="date" value="" disabled><button type="button" class="date-calendar" aria-label="Abrir calendario" disabled>▣</button><button type="button" class="date-today" disabled>Hoy</button></div><input name="${prefix}ReturnTime" type="time" aria-label="Hora de retorno" disabled></div><small>Si el retorno aun no ocurre, deja el estado en Pendiente.</small></div>`;
const efmReturnControl=()=>returnControl('efm');
const qmReturnControl=()=>returnControl('qm');
function syncReturnControl(form,prefix,storedValue){
  const status=form?.elements?.[`${prefix}ReturnStatus`],date=form?.elements?.[`${prefix}ReturnDate`],time=form?.elements?.[`${prefix}ReturnTime`];
  if(!status||!date)return;
  const rawValue=String(storedValue??'').trim();
  const returned=/^\d{4}-\d{2}-\d{2}$/.test(rawValue);
  status.value=prefix==='sap'&&status.value==='scrap'?'scrap':status.value==='returned'||returned?'returned':'pending';
  date.value=returned?rawValue:'';
  if(time&&!returned)time.value='';
  refreshReturnState(form,prefix);
}
function refreshReturnState(form,prefix){
  const status=form?.elements?.[`${prefix}ReturnStatus`],date=form?.elements?.[`${prefix}ReturnDate`],time=form?.elements?.[`${prefix}ReturnTime`];
  if(!status||!date)return;
  const enabled=status.value==='returned'||(prefix==='sap'&&status.value==='scrap');
  date.disabled=!enabled;
  if(time)time.disabled=!enabled;
  if(enabled&&!date.value)date.value=localToday();
  if(enabled&&time&&!time.value)time.value=localTime();
  if(!enabled)date.value='';
  if(!enabled&&time)time.value='';
  if(prefix==='efm'){
    const condition=form.elements.efmReturnCondition;
    condition.closest('label').hidden=!enabled;
    condition.disabled=!enabled;
    const defect=form.querySelector('[data-efm-defect-photo]');
    defect.hidden=!enabled || condition.value!=='NG';
    form.elements.efmDefectEvidence.disabled=defect.hidden;
  }
  if(prefix==='sap')form.querySelectorAll('[data-sap-return-transfer]').forEach(control=>control.hidden=!enabled);
  if(prefix==='pfa')form.querySelectorAll('[data-pfa-return-transfer]').forEach(control=>{const active=enabled&&materialMode(form)==='noTrail';control.hidden=!active;control.querySelectorAll('input,button').forEach(input=>input.disabled=!active)});
  const control=status.closest('.efm-return-control');
  control?.querySelectorAll('button').forEach(button=>button.disabled=!enabled);
}
function bindReturnControl(form,prefix,storedValue){
  const status=form?.elements?.[`${prefix}ReturnStatus`];
  if(!status)return;
  syncReturnControl(form,prefix,storedValue);
  status.onchange=()=>refreshReturnState(form,prefix);
  if(prefix==='efm')form.elements.efmReturnCondition.onchange=status.onchange;
}
function signatureDepartment(name){if(/npi/i.test(name))return'NPI';if(/sap/i.test(name))return'NPI';if(/efm/i.test(name))return'EFM';if(/pfa/i.test(name))return'PFA';if(/wh/i.test(name))return'WH';if(/qm/i.test(name))return'QM';if(/pe/i.test(name))return'PE';return'Responsable'}
function signatureControl(name,label='Firmar'){return`<div class="signature-control" data-signature-field="${name}" data-department="${signatureDepartment(name)}"><input name="${name}" type="hidden"><button class="signature-trigger" type="button">${label}</button><img class="signature-preview" alt="Vista previa de firma" hidden><small>Sin firma</small></div>`}
function prepareSignatureCanvas(canvas){const context=canvas.getContext('2d');context.lineWidth=2.2;context.lineCap='round';context.strokeStyle='#102f46';let drawing=false,dirty=false;const point=event=>{const rect=canvas.getBoundingClientRect(),source=event.touches?.[0]||event;return{x:(source.clientX-rect.left)*canvas.width/rect.width,y:(source.clientY-rect.top)*canvas.height/rect.height}};const start=event=>{event.preventDefault();drawing=true;dirty=true;const p=point(event);context.beginPath();context.moveTo(p.x,p.y)};const move=event=>{if(!drawing)return;event.preventDefault();const p=point(event);context.lineTo(p.x,p.y);context.stroke()};const stop=()=>drawing=false;canvas.addEventListener('pointerdown',start);canvas.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);return{clear(){context.clearRect(0,0,canvas.width,canvas.height);dirty=false},isEmpty:()=>!dirty,dataUrl:()=>canvas.toDataURL('image/png')}}
function sapNpiEmployees(){const employees=[...state.npiEmployees,...state.employees.filter(employee=>[employee.department,employee.area].some(value=>normalizeColumnName(value).split(/[^a-z0-9]+/).includes('npi')))];return[...new Map(employees.map(employee=>[normalizeColumnName(employee.employeeNumber||employee.fullName),employee])).values()]}
function isNpiSapSignature(raw){const signature=signaturePayload(raw);if(!signature||signature.manual||String(signature.method||'').startsWith('manual'))return false;return sapNpiEmployees().some(employee=>signature.employeeNumber?normalizeColumnName(employee.employeeNumber)===normalizeColumnName(signature.employeeNumber):normalizeColumnName(employee.fullName)===normalizeColumnName(signature.fullName))}
function pfaReturnEmployees(){return state.employees.filter(employee=>employee.isActive!==false&&employee.is_active!==false&&[employee.department,employee.area,employee.line,employee.lineArea].some(value=>normalizeColumnName(value).split(/[^a-z0-9]+/).includes('pfa')))}
function isPfaReturnSignature(raw){const signature=signaturePayload(raw);return Boolean(signature&&String(signature.employeeNumber||'').trim()&&!signature.manual&&!String(signature.method||'').startsWith('manual')&&pfaReturnEmployees().some(employee=>normalizeColumnName(employee.employeeNumber)===normalizeColumnName(signature.employeeNumber)))}
function hasEfmPhoto(raw){
  try{
    const photo=JSON.parse(raw);
    return photo?.kind==='evidence' && Boolean(photo.dataUrl || photo.fileId || photo.photoFileId);
  }catch{return false}
}
function efmReturnCaptureError(values){
  if(!sectionApplies(values,'efm') || values.efmReturnStatus!=='returned')return '';
  if(!['OK','NG'].includes(values.efmReturnCondition))return 'Selecciona OK o NG para el retorno de EFM.';
  if(!hasEfmPhoto(values.efmReturnEvidence))return 'Agrega la foto del retorno de EFM antes de guardar.';
  if(values.efmReturnCondition==='NG' && !hasEfmPhoto(values.efmDefectEvidence)){
    return 'Agrega una foto del defecto para guardar el retorno NG de EFM.';
  }
  return '';
}
function hasPfaReturnEvidence(values){if(values.pfaReturnEvidence===undefined)return values.pfaReturnEvidenceCaptured==='1';try{const evidence=JSON.parse(values.pfaReturnEvidence);return evidence?.kind==='evidence'&&Boolean(evidence.dataUrl||evidence.fileId||evidence.photoFileId)}catch{return false}}
function pfaReturnCaptureError(values){if(values.materialDeliveryMode!=='noTrail'||!sectionApplies(values,'pfa')||values.pfaReturnStatus!=='returned')return'';if(!hasPfaReturnEvidence(values))return'Agrega la evidencia de devolucion de PFA antes de guardar.';if(!isPfaReturnSignature(values.pfaReturnSignature))return'La devolucion requiere la firma de personal registrado de PFA.';return''}
function signatureEmployeeSource(department){if($('#signatureDialog')?.control?.dataset.signatureField==='pfaReturnSignature')return pfaReturnEmployees();if($('#signatureDialog')?.control?.dataset.signatureField?.startsWith('sap'))return sapNpiEmployees();const key=normalizeColumnName(department),extra=key==='npi'?state.npiEmployees:key==='efm'?EFM_EMPLOYEES:[],base=[...extra,...state.employees];return[...new Map(base.map(employee=>[normalizeColumnName(employee.employeeNumber||employee.fullName),employee])).values()]}
function matchingSignatureEmployees(value,department=$('#signatureDialog')?.control?.dataset.department||''){const terms=normalizeColumnName(value).split(/\s+/).filter(Boolean);if(!terms.length)return[];return signatureEmployeeSource(department).filter(employee=>{const searchable=normalizeColumnName([employee.employeeNumber,employee.fullName].filter(Boolean).join(' '));return terms.every(term=>searchable.includes(term))})}
function employeeByQuery(value,department){const key=normalizeColumnName(value),matches=matchingSignatureEmployees(value,department);return matches.find(employee=>normalizeColumnName(employee.employeeNumber)===key||normalizeColumnName(employee.fullName)===key)||(matches.length===1?matches[0]:null)}
function employeeByNumber(value,department){return employeeByQuery(value,department)}
function manualSignatureEmployee(value,department){if($('#signatureDialog')?.control?.dataset.signatureField?.startsWith('sap')||$('#signatureDialog')?.control?.dataset.signatureField==='pfaReturnSignature')return null;const fullName=String(value||'').trim();if(!fullName)return null;const normalizedDepartment=String(department||'Responsable').trim();return{employeeNumber:'',fullName:fullName.toUpperCase(),shift:'',position:'Captura manual',department:normalizedDepartment,area:normalizedDepartment,manual:true}}
function ensureManualEmployeeNumber(employee){if(!employee?.manual||employee.employeeNumber)return employee;const number=prompt(`Numero de empleado para ${employee.fullName} (opcional):`);employee.employeeNumber=String(number||'').trim();return employee}
function signatureEmployeeDetails(employee){return[employee.employeeNumber,employee.area||employee.department,employee.position].filter(Boolean).join(' · ')}
function bindSignatureAutocomplete(){const input=$('#signatureEmployeeNumber');if(!input||$('#signatureEmployeeSuggestions'))return;const results=document.createElement('div');results.id='signatureEmployeeSuggestions';results.className='signature-employee-suggestions';results.hidden=true;input.parentElement.appendChild(results);const close=()=>{results.hidden=true;results.innerHTML=''};const render=()=>{const department=$('#signatureDialog')?.control?.dataset.department,matches=matchingSignatureEmployees(input.value,department).slice(0,10);if(!normalizeColumnName(input.value)){close();return}if(!matches.length){results.innerHTML='<div class="signature-suggestion-empty">Sin coincidencias. Puedes guardar el nombre escrito.</div>';results.hidden=false;return}results.innerHTML=matches.map((employee,index)=>`<button type="button" class="signature-suggestion" data-index="${index}"><strong>${escapeHtml([employee.employeeNumber,employee.fullName].filter(Boolean).join(' · '))}</strong><small>${escapeHtml([employee.area||employee.department,employee.shift,employee.position].filter(Boolean).join(' · '))}</small></button>`).join('');results.hidden=false;results.querySelectorAll('.signature-suggestion').forEach(button=>button.onclick=()=>{const employee=matches[Number(button.dataset.index)];input.value=employee.employeeNumber||employee.fullName;close();input.dispatchEvent(new Event('change',{bubbles:true}))})};input.addEventListener('input',render);input.addEventListener('focus',render);input.addEventListener('keydown',event=>{if(event.key==='Escape')close()});document.addEventListener('click',event=>{if(event.target!==input&&!results.contains(event.target))close()})}
document.addEventListener('click',event=>{if(event.target.closest?.('.signature-trigger')){bindSignatureAutocomplete();$('#signatureEmployeeInfo').innerHTML='<div class="empty compact">Escribe un número, nombre o apellido.</div>'}})
function signedPayload(employee,department,dataUrl,method='in-person'){return{kind:'signature',employeeNumber:employee.employeeNumber,fullName:employee.fullName,department,area:employee.area||employee.department||'',position:employee.position||'',signedAt:new Date().toISOString(),method,dataUrl}}
function paintSignaturePreview(control,payload){const preview=control?.querySelector('.signature-preview');if(!preview)return;preview.src=payload?.dataUrl||'';preview.hidden=!payload?.dataUrl}
function applySignature(control,payload){if(control.dataset.signatureField==='pfaReturnSignature'&&!isPfaReturnSignature(payload)){toast('Solo personal registrado y activo de PFA puede firmar esta devolucion.',true);return false;}control.querySelector('input').value=JSON.stringify(payload);control.classList.add('signed');control.querySelector('small').textContent=[payload.employeeNumber,payload.fullName].filter(Boolean).join(' · ');control.querySelector('button').textContent='Cambiar firma';paintSignaturePreview(control,payload);return true;}
function ensureSignatureDialog(){let dialog=$('#signatureDialog');if(dialog)return dialog;dialog=document.createElement('div');dialog.id='signatureDialog';dialog.className='signature-modal';dialog.hidden=true;dialog.innerHTML=`<div class="signature-dialog"><button class="signature-close" type="button" aria-label="Cerrar">×</button><h2>Firma digital</h2><p id="signatureDepartmentLabel"></p><label>Número, nombre o apellido<input id="signatureEmployeeNumber" autocomplete="off" placeholder="Escribe para buscar…"></label><button class="btn btn-light" id="signatureFindEmployee" type="button">Buscar empleado</button><div id="signatureEmployeeInfo" class="signature-employee empty compact">Escribe un número, nombre o apellido.</div><label>Firma en pantalla<canvas id="signatureCanvas" width="700" height="220"></canvas></label><div class="signature-actions"><button class="btn btn-light" id="signatureClear" type="button">Limpiar</button><button class="btn btn-light" id="signatureTypedName" type="button">Firmar con nombre</button><button class="btn btn-light" id="signatureCreateLink" type="button">Crear enlace</button><button class="btn btn-primary" id="signatureSaveNow" type="button">Guardar firma</button></div><div id="signatureLinkBox" class="signature-link" hidden></div></div>`;document.body.appendChild(dialog);dialog.pad=prepareSignatureCanvas($('#signatureCanvas'));dialog.querySelector('.signature-close').onclick=()=>dialog.hidden=true;$('#signatureClear').onclick=()=>dialog.pad.clear();return dialog}
function bindSignatureControls(){const dialog=ensureSignatureDialog(),form=$('.generator-form[data-type="material"]');form?.addEventListener('submit',event=>{const pending=[...form.querySelectorAll('.signature-control input')].some(input=>{try{return JSON.parse(input.value).kind==='signature-request'}catch{return false}});if(pending){event.preventDefault();event.stopImmediatePropagation();toast('Aún existen firmas remotas pendientes',true)}},true);$$('.signature-trigger').forEach(button=>button.onclick=()=>{const control=button.closest('.signature-control');dialog.control=control;dialog.employee=null;dialog.pad.clear();$('#signatureDepartmentLabel').textContent=`Responsable: ${control.dataset.department}`;$('#signatureEmployeeNumber').value='';$('#signatureEmployeeInfo').textContent=control.dataset.signatureField==='pfaReturnSignature'?'Selecciona personal registrado de PFA.':control.dataset.signatureField.startsWith('sap')?'Selecciona personal registrado de NPI.':'Escribe numero, nombre o apellido. Si no existe, se guardara como captura manual.';$('#signatureLinkBox').hidden=true;dialog.hidden=false});const find=()=>{const value=$('#signatureEmployeeNumber').value,department=dialog.control?.dataset.department||'',employee=employeeByNumber(value,department),manual=employee?null:manualSignatureEmployee(value,department),selected=employee||manual;dialog.employee=selected||null;$('#signatureEmployeeInfo').innerHTML=employee?`<strong>${escapeHtml(employee.fullName)}</strong><span>${escapeHtml(signatureEmployeeDetails(employee))}</span>`:manual?`<strong>${escapeHtml(manual.fullName)}</strong><span>Captura manual · ${escapeHtml(manual.department)}</span>`:'<div class="empty compact">Escribe un numero, nombre o apellido.</div>';return selected};const requireEmployee=()=>{const employee=ensureManualEmployeeNumber(dialog.employee||find());if(!employee)toast('Escribe o selecciona un empleado para firmar',true);return employee};$('#signatureFindEmployee').onclick=find;$('#signatureEmployeeNumber').onchange=find;$('#signatureSaveNow').onclick=()=>{const employee=requireEmployee();if(!employee)return;if(dialog.pad.isEmpty())return toast('La firma está vacía',true);if(!applySignature(dialog.control,signedPayload(employee,dialog.control.dataset.department,dialog.pad.dataUrl(),employee.manual?'manual-in-person':'in-person')))return;dialog.hidden=true;toast('Firma guardada en el documento')};$('#signatureTypedName').onclick=()=>{const employee=requireEmployee();if(!employee)return;if(!applySignature(dialog.control,signedPayload(employee,dialog.control.dataset.department,'','typed-name')))return;dialog.hidden=true;toast('Firma con nombre guardada en el documento')};$('#signatureCreateLink').onclick=async()=>{const employee=requireEmployee();if(!employee)return;if(location.protocol==='file:')return toast('Publica o abre la aplicación por HTTP para generar enlaces',true);try{const request=await dataService.createSignatureRequest({field:dialog.control.dataset.signatureField,department:dialog.control.dataset.department,employee}),api=preferences.get().apiUrl,link=`${location.origin}${location.pathname}?sign=${encodeURIComponent(request.token)}&api=${encodeURIComponent(api)}`;dialog.control.dataset.signatureToken=request.token;const box=$('#signatureLinkBox');box.hidden=false;box.innerHTML=`<strong>Enlace listo</strong><input readonly value="${escapeHtml(link)}"><button class="btn btn-primary" type="button">Copiar</button>`;box.querySelector('button').onclick=()=>navigator.clipboard.writeText(link).then(()=>toast('Enlace copiado'));dialog.control.querySelector('small').textContent='Esperando firma remota';pollRemoteSignature(dialog.control)}catch(error){toast(error.message,true)}}}
function pollRemoteSignature(control){const token=control.dataset.signatureToken;if(!token)return;control.querySelector('input').value=JSON.stringify({kind:'signature-request',token});const timer=setInterval(async()=>{try{const request=await dataService.getSignatureRequest(token);if(request.status==='signed'){clearInterval(timer);const accepted=applySignature(control,{kind:'signature',employeeNumber:request.employeeNumber,fullName:request.fullName,department:request.department,area:request.area||'',position:request.position||'',signedAt:request.signedAt,method:'remote-link',dataUrl:request.dataUrl});if(accepted)toast('Firma remota recibida')}else if(request.status==='expired'){clearInterval(timer);control.querySelector('small').textContent='Enlace vencido'}}catch{}},10000)}
function materialTableRows(section,columns){return MATERIAL_ROWS[section].map(([key,label])=>`<tr><td><strong>${label}</strong></td>${columns.map(([field,type])=>{const name=`${section}_${key}_${field}`;return`<td>${type==='signature'?signatureControl(name):materialInput(name,type)}</td>`}).join('')}</tr>`).join('')}
function sapExtraRowMarkup(index){return `<tr data-sap-extra-row><td><input name="sap_row_${index}_material" placeholder="Material"></td><td><input name="sap_row_${index}_partNumber" placeholder="Part Number"></td><td>${quantityControl(`sap_row_${index}_qty`)}<button type="button" class="btn btn-light" data-remove-sap-row aria-label="Eliminar material">Eliminar</button></td></tr>`}
function restoreSapRows(form,values={}){
  form.querySelectorAll('[data-sap-extra-row]').forEach(row=>row.remove());
  const body=form.querySelector('[data-section="sap"] tbody');
  if(!body)return;
  const indices=[...new Set(Object.keys(values).map(key=>key.match(/^sap_row_(\d+)_/)).filter(Boolean).map(match=>Number(match[1])))].sort((a,b)=>a-b);
  indices.forEach(index=>body.insertAdjacentHTML('beforeend',sapExtraRowMarkup(index)));
  bindFriendlyControls();
}
function bindSapRows(){
  const form=$('.generator-form[data-type="material"]'),button=form?.querySelector('[data-add-sap-row]');
  if(!button)return;
  form.querySelector('[data-section="sap"] tbody').onclick=event=>{
    const removeButton=event.target.closest('[data-remove-sap-row]');
    if(!removeButton)return;
    removeButton.closest('[data-sap-extra-row]')?.remove();
    form.dispatchEvent(new Event('input',{bubbles:true}));
  };
  button.onclick=()=>{
    const indices=[...form.querySelectorAll('[data-sap-extra-row] input[name$="_material"]')].map(input=>Number(input.name.match(/^sap_row_(\d+)_/)[1]));
    form.querySelector('[data-section="sap"] tbody').insertAdjacentHTML('beforeend',sapExtraRowMarkup(Math.max(0,...indices)+1));
    bindFriendlyControls();
  };
}
document.addEventListener('reset',event=>{if(event.target.matches?.('.generator-form[data-type="material"]'))event.target.querySelectorAll('[data-sap-extra-row]').forEach(row=>row.remove())});

function efmCombinedRows(prefix='efm'){return MATERIAL_ROWS.efm.filter(([key])=>prefix!=='sap'||key==='coverGroup').map(([key,label])=>`<tr><td>${prefix==='sap'?`<input name="sap_${key}_material" placeholder="Material">`:`<strong>${label}</strong>`}</td><td><input name="${prefix}_${key}_partNumber" placeholder="Part Number"></td><td>${quantityControl(`${prefix}_${key}_qty`)}</td></tr>`).join('')}
function pfaCombinedRows(){return MATERIAL_ROWS.pfa.map(([key,label])=>`<tr data-pfa-material="${key}"><td><strong>${label}</strong></td><td>${quantityControl(`pfa_${key}_qty`)}</td></tr>`).join('')}
const EVIDENCE_DRAFT_DB='npi_evidence_drafts_v1',EVIDENCE_DRAFT_STORE='drafts';
function openEvidenceDraftDb(){return new Promise((resolve,reject)=>{const request=indexedDB.open(EVIDENCE_DRAFT_DB,1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(EVIDENCE_DRAFT_STORE))db.createObjectStore(EVIDENCE_DRAFT_STORE,{keyPath:'name'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function withEvidenceDraftStore(mode,callback){const db=await openEvidenceDraftDb();return new Promise((resolve,reject)=>{const tx=db.transaction(EVIDENCE_DRAFT_STORE,mode),store=tx.objectStore(EVIDENCE_DRAFT_STORE),result=callback(store);tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error)})}
async function saveEvidenceDraft(name,payload){if(!name||!payload?.dataUrl)return;await withEvidenceDraftStore('readwrite',store=>store.put({name,payload,savedAt:new Date().toISOString()}))}
async function getEvidenceDraft(name){if(!name)return null;let request;await withEvidenceDraftStore('readonly',store=>{request=store.get(name)});return request.result?.payload||null}
async function deleteEvidenceDraft(name){if(!name)return;await withEvidenceDraftStore('readwrite',store=>store.delete(name))}
function clearEvidenceDrafts(form){form?.querySelectorAll('[data-evidence-control] input[type=hidden]').forEach(input=>deleteEvidenceDraft(input.name).catch(()=>{}))}
function evidenceControl(name){return`<div class="evidence-control" data-evidence-control="${name}"><input name="${name}" type="hidden"><div class="evidence-actions"><label class="evidence-picker"><input data-evidence-input="${name}" data-evidence-source="camera" type="file" accept="image/*" capture="environment"><span>Cámara</span></label><label class="evidence-picker"><input data-evidence-input="${name}" data-evidence-source="gallery" type="file" accept="image/*"><span>Galería</span></label></div><img alt="Vista previa de evidencia" hidden><button class="btn btn-light evidence-clear" type="button" hidden>Quitar foto</button><small data-evidence-status>La imagen se comprime y se guarda como borrador local al seleccionarla.</small></div>`}
function requisitionEvidenceSection(){return`<section class="loss-section"><h3>Foto de requisición</h3><div class="fields compact-fields"><label>¿Aplica?<select name="requisitionApplies" aria-controls="requisitionEvidenceFields"><option value="0">No aplica</option><option value="1">Aplica</option></select></label></div><p data-requisition-help>Selecciona Aplica para agregar la foto de requisición.</p><fieldset id="requisitionEvidenceFields" data-requisition-evidence disabled hidden><legend>Evidencia de requisición</legend>${evidenceControl('requisitionEvidence')}</fieldset></section>`}
function syncRequisitionEvidence(form){
  const select=form?.elements.requisitionApplies,fields=form?.querySelector('[data-requisition-evidence]');
  if(!select||!fields)return;
  const applies=select.value==='1';
  if(!applies)select.value='0';
  fields.disabled=!applies;
  fields.hidden=!applies;
  const help=form.querySelector('[data-requisition-help]');
  if(help)help.textContent=applies?'Agrega la foto desde Cámara o Galería.':'Selecciona Aplica para agregar la foto de requisición.';
}
function bindRequisitionEvidence(){
  const form=$('.generator-form[data-type="material"]'),select=form?.elements.requisitionApplies;
  if(select)select.onchange=()=>syncRequisitionEvidence(form);
  syncRequisitionEvidence(form);
}
function loadEvidenceImage(source){return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('No fue posible leer esta imagen.'));image.src=source})}
async function prepareEvidence(file){if(!file?.size)throw new Error('Selecciona una fotografía válida.');if(file.size>20*1024*1024)throw new Error('La fotografía no puede superar 20 MB.');const source=URL.createObjectURL(file);try{const image=await loadEvidenceImage(source),scale=Math.min(1,1280/image.naturalWidth,960/image.naturalHeight),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return{kind:'evidence',name:file.name,mimeType:'image/jpeg',width:canvas.width,height:canvas.height,dataUrl:canvas.toDataURL('image/jpeg',.76)}}finally{URL.revokeObjectURL(source)}}
function paintEvidence(control,payload){const preview=control.querySelector('img'),clear=control.querySelector('.evidence-clear');preview.src=payload?.dataUrl||'';preview.hidden=!payload?.dataUrl;clear.hidden=!payload?.dataUrl}
function evidenceTimeTarget(name){return{efmEvidence:{date:'efmDeliveryDate',time:'efmDeliveryTime'},efmReturnEvidence:{date:'efmReturnDate',time:'efmReturnTime',prefix:'efm'},pfaEvidence:{date:'pfaDeliveryDate',time:'pfaDeliveryTime'},qmEvidence:{date:'qmDeliveryDate',time:'qmDeliveryTime'},qmReturnEvidence:{date:'qmReturnDate',time:'qmReturnTime',prefix:'qm'}}[name]||null}
function stampEvidenceTime(control){const form=control.closest('form'),name=control.querySelector('input[type=hidden]')?.name,target=evidenceTimeTarget(name);if(!form||!target)return;if(target.prefix){const status=form.elements[`${target.prefix}ReturnStatus`];if(status)status.value='returned';refreshReturnState(form,target.prefix)}const date=form.elements[target.date],time=form.elements[target.time];if(date)date.value=localToday();if(time)time.value=localTime()}
async function restoreEvidenceDraft(control){const valueInput=control.querySelector('input[type=hidden]'),status=control.querySelector('[data-evidence-status]');if(!valueInput||valueInput.value)return;try{const payload=await getEvidenceDraft(valueInput.name);if(payload?.kind!=='evidence')return;valueInput.value=JSON.stringify(payload);paintEvidence(control,payload);if(status)status.textContent='Borrador local restaurado. Puedes generar el documento cuando tengas conexión.'}catch(error){console.warn('No se pudo restaurar la evidencia local:',error)}}
function bindEvidenceControls(){bindRequisitionEvidence();$$('[data-evidence-control]').forEach(control=>{const fileInputs=[...control.querySelectorAll('[data-evidence-input]')],valueInput=control.querySelector('input[type=hidden]'),status=control.querySelector('[data-evidence-status]');const setBusy=busy=>{control.dataset.evidenceProcessing=String(busy);fileInputs.forEach(input=>input.disabled=busy)};const processFile=async fileInput=>{if(!fileInput.files[0])return;setBusy(true);if(status)status.textContent='Procesando foto…';try{const payload=await prepareEvidence(fileInput.files[0]);valueInput.value=JSON.stringify(payload);paintEvidence(control,payload);stampEvidenceTime(control);try{await saveEvidenceDraft(valueInput.name,payload);if(status)status.textContent='Foto guardada como borrador local.'}catch(error){console.warn('No se pudo guardar borrador de evidencia:',error);if(status)status.textContent='Foto lista, pero no se pudo guardar el borrador local.'}toast('Evidencia preparada y guardada localmente')}catch(error){fileInput.value='';toast(error.message,true);if(status)status.textContent='No se pudo preparar la foto.'}finally{setBusy(false)}};fileInputs.forEach(fileInput=>fileInput.onchange=()=>processFile(fileInput));control.querySelector('.evidence-clear').onclick=()=>{fileInputs.forEach(input=>input.value='');valueInput.value='';paintEvidence(control,null);deleteEvidenceDraft(valueInput.name).catch(()=>{});if(status)status.textContent='La imagen se comprime y se guarda como borrador local al seleccionarla.'};restoreEvidenceDraft(control)})}
let barcodeStream=null,barcodeFrame=null,barcodeDetecting=false,barcodeControls=null;
function ensureBarcodeDialog(){let dialog=$('#barcodeDialog');if(dialog)return dialog;dialog=document.createElement('div');dialog.id='barcodeDialog';dialog.className='barcode-modal';dialog.hidden=true;dialog.innerHTML=`<div class="barcode-dialog"><button class="barcode-close" type="button" aria-label="Cerrar escáner">×</button><h2>Escanear número de serie</h2><p>Apunta la cámara al código Code 128 y mantenlo dentro del recuadro.</p><div class="barcode-camera"><video id="barcodeVideo" playsinline muted></video><div class="barcode-guide"><span></span></div></div><div id="barcodeStatus" class="barcode-status">Preparando cámara…</div><button class="btn btn-light barcode-cancel" type="button">Cancelar</button></div>`;document.body.appendChild(dialog);const close=()=>stopBarcodeScanner();dialog.querySelector('.barcode-close').onclick=close;dialog.querySelector('.barcode-cancel').onclick=close;dialog.onclick=event=>{if(event.target===dialog)close()};return dialog}
function stopBarcodeScanner(){if(barcodeFrame)cancelAnimationFrame(barcodeFrame);barcodeFrame=null;barcodeDetecting=false;if(barcodeControls){const controls=barcodeControls;barcodeControls=null;try{controls.stop()}catch{}}if(barcodeStream)barcodeStream.getTracks().forEach(track=>track.stop());barcodeStream=null;const dialog=$('#barcodeDialog'),video=$('#barcodeVideo');if(video){video.pause();video.srcObject=null}if(dialog)dialog.hidden=true}
function completeBarcodeScan(target,value){const serial=String(value||'').trim(),form=target.closest('form');if(!serial)return;const update=input=>{input.value=serial;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))};const serialFields=form?[...form.querySelectorAll('input[name$="SerialNumber"]')]:[target];serialFields.forEach(update);stopBarcodeScanner();target.focus();toast(`Número de serie completado: ${serial}`)}
async function startNativeBarcodeScanner(target,dialog,video,status){barcodeStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});video.srcObject=barcodeStream;await video.play();const detector=new BarcodeDetector({formats:['code_128']});status.textContent='Buscando código Code 128…';const scan=async()=>{if(dialog.hidden)return;if(!barcodeDetecting&&video.readyState>=2){barcodeDetecting=true;try{const codes=await detector.detect(video),code=codes.find(item=>item.format==='code_128'&&String(item.rawValue||'').trim());if(code){completeBarcodeScan(target,code.rawValue);return}}catch(error){console.warn('No fue posible leer el código:',error)}finally{barcodeDetecting=false}}barcodeFrame=requestAnimationFrame(scan)};barcodeFrame=requestAnimationFrame(scan)}
async function startCompatibleBarcodeScanner(target,video,status){const zxing=globalThis.ZXingBrowser;if(!zxing?.BrowserMultiFormatOneDReader)return false;status.textContent='Activando lector compatible…';const reader=new zxing.BrowserMultiFormatOneDReader(undefined,{delayBetweenScanAttempts:120,delayBetweenScanSuccess:400});barcodeControls=await reader.decodeFromConstraints({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}},video,(result,error,controls)=>{if(!result)return;const format=result.getBarcodeFormat?.();if(format!==zxing.BarcodeFormat.CODE_128){status.textContent='Código detectado, pero no es Code 128. Sigue apuntando…';return}controls?.stop?.();barcodeControls=null;completeBarcodeScan(target,result.getText?.()||result.text)});status.textContent='Buscando código Code 128…';return true}
async function startBarcodeScanner(target){const dialog=ensureBarcodeDialog(),video=$('#barcodeVideo'),status=$('#barcodeStatus');dialog.hidden=false;status.textContent='Preparando cámara…';if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){status.textContent='La cámara necesita una conexión segura. Puedes escribir el número manualmente.';return}try{let formats=[];if(typeof BarcodeDetector==='function'&&typeof BarcodeDetector.getSupportedFormats==='function'){try{formats=await BarcodeDetector.getSupportedFormats()}catch(error){console.warn('Detector nativo no disponible:',error)}}if(formats.includes('code_128')){await startNativeBarcodeScanner(target,dialog,video,status);return}if(await startCompatibleBarcodeScanner(target,video,status))return;status.textContent='Este navegador no permite abrir un lector Code 128. Puedes escribir el número manualmente.'}catch(error){if(barcodeControls){try{barcodeControls.stop()}catch{}barcodeControls=null}if(barcodeStream){barcodeStream.getTracks().forEach(track=>track.stop());barcodeStream=null}video.pause();video.srcObject=null;status.textContent=error.name==='NotAllowedError'?'Permiso de cámara rechazado. Actívalo en la configuración del navegador.':'No fue posible abrir la cámara. Puedes escribir el número manualmente.'}}
document.addEventListener('click',event=>{const button=event.target.closest?.('[data-scan-target]');if(!button)return;const form=button.closest('form'),target=form?.elements[button.dataset.scanTarget];if(target)startBarcodeScanner(target)})
window.addEventListener('pagehide',stopBarcodeScanner);
function serialToRolling(serial){const value=String(serial||'').trim().toUpperCase();return value.length>=9?value.slice(2,9):''}
function materialMode(form){return form?.elements?.materialDeliveryMode?.value||'trail'}
function materialInternalModelOptions(){const unique=new Map();state.plan.forEach(record=>{const model=String(record.internalModel||'').trim();if(model&&!unique.has(normalizeColumnName(model)))unique.set(normalizeColumnName(model),record)});return[...unique.values()]}
function refreshMaterialMode(form){
  if(!form)return;
  const mode=materialMode(form),isTrail=mode==='trail',help=$('#materialRollingHelp'),serialLabel=$('#materialTvSerialLabel'),lineLabel=$('#materialLineLabel'),dateLabel=$('#materialDateLabel');
  form.dataset.materialMode=mode;
  const warehouseName=isTrail?'SAP':'WH',warehouseHeading=form.querySelector('[data-section="sap"] .collapsible-toggle'),warehouseChoice=form.querySelector('.applies-toggle[data-applies="sap"]')?.closest('label');
  if(warehouseHeading)warehouseHeading.firstChild.textContent=warehouseName;
  if(warehouseChoice)warehouseChoice.firstChild.textContent=warehouseName;
  const warehouseEvidence=form.querySelector('[data-sap-return-evidence-title]'),warehouseSignature=form.querySelector('[data-sap-return-signature-title]');
  if(warehouseEvidence)warehouseEvidence.textContent=isTrail?'Devolution/Scrap transfer evidence':'Devolution transfer evidence';
  if(warehouseSignature)warehouseSignature.textContent=isTrail?'Signature Devolution/Scrap NPI (obligatoria)':'Signature Devolution NPI (obligatoria)';
  const adjustment=form.querySelector('[data-pfa-material="adjustmentValidation"]');
  if(adjustment){adjustment.hidden=!isTrail;adjustment.querySelectorAll('input,button').forEach(control=>control.disabled=!isTrail);}
  const pfaDate=form.querySelector('[data-pfa-delivery-date]'),pfaReturn=form.querySelector('[data-pfa-no-trial]');
  if(pfaDate)pfaDate.firstChild.textContent=isTrail?'Delivery Date':'Requisition date';
  if(pfaReturn){pfaReturn.hidden=isTrail;const status=form.elements.pfaReturnStatus;if(status)status.disabled=isTrail;refreshReturnState(form,'pfa');if(isTrail)pfaReturn.querySelectorAll('input,select,button').forEach(input=>input.disabled=true);}
  if(serialLabel)serialLabel.hidden=isTrail;
  if(lineLabel)lineLabel.firstChild.textContent=isTrail?'Trial Run Line':'Line';
  if(dateLabel)dateLabel.firstChild.textContent=isTrail?'Date Trial':'Date';
  if(help)help.textContent=isTrail?'Escribe para buscar en Production Plan':'No trial: escribe o escanea la serie; el rolling se calcula desde la serie.';
}
function fillRollingFromSerial(form){
  if(!form||materialMode(form)!=='noTrail')return;
  const serial=[form.elements.tvSerialNumber?.value,form.elements.qmSerialNumber?.value,form.elements.pfaSerialNumber?.value].find(value=>String(value||'').trim());
  const rolling=serialToRolling(serial);
  if(rolling&&form.elements.rolling){
    form.elements.rolling.value=rolling;
  }
}
function materialFormFields(v,today){
  return `<div class="material-sections">
    <section class="loss-section"><div class="material-mode-bar"><span>Tipo de entrega</span><div class="material-mode-options"><label><input type="radio" name="materialDeliveryMode" value="trail" ${(v.materialDeliveryMode||'trail')!=='noTrail'?'checked':''}> Trail</label><label><input type="radio" name="materialDeliveryMode" value="noTrail" ${v.materialDeliveryMode==='noTrail'?'checked':''}> No trial</label></div></div><h3>Trial Information</h3><div class="fields material-general"><label>Internal Model<input name="internalModel" list="materialModelOptions" autocomplete="off" value="${escapeHtml(v.internalModel)}"><datalist id="materialModelOptions"></datalist></label><label>Client Model${materialInput('customerModel','text',v.customerModel)}</label><label>Rolling<input name="rolling" list="materialRollingOptions" autocomplete="off" value="${escapeHtml(v.rolling)}"><datalist id="materialRollingOptions"></datalist><small id="materialRollingHelp">Escribe para buscar en Production Plan</small></label><label id="materialTvSerialLabel">Serie TV${materialInput('tvSerialNumber','text',v.tvSerialNumber||'')}</label><label id="materialLineLabel">Trial Run Line${materialInput('line','text',v.line)}</label><label id="materialDateLabel">Date Trial${materialInput('date','date',today)}</label><label>Type${materialInput('materialType','text',v.materialType)}</label><fieldset class="span-2"><legend>Aplica en este trial</legend><label class="check-field">EFM<input type="checkbox" class="applies-toggle" data-applies="efm"><input type="hidden" name="appliesEfm" value="0"></label><label class="check-field">SAP<input type="checkbox" class="applies-toggle" data-applies="sap"><input type="hidden" name="appliesSap" value="0"></label><label class="check-field">PFA<input type="checkbox" class="applies-toggle" data-applies="pfa"><input type="hidden" name="appliesPfa" value="0"></label><label class="check-field">QM<input type="checkbox" class="applies-toggle" data-applies="qm"><input type="hidden" name="appliesQm" value="0"></label></fieldset></div></section>
    <section class="loss-section collapsible" data-section="efm"><h3 class="collapsible-toggle">EFM<span class="not-applicable-badge">No aplica</span><span class="toggle-icon">▸</span></h3><div class="loss-section-body"><div class="simple-section-grid"><div><div class="table-wrap material-form-table"><table><thead><tr><th>Material</th><th>Part Number</th><th>QTY</th></tr></thead><tbody>${efmCombinedRows()}</tbody></table></div><div class="fields compact-fields"><label>Delivery date${dateTimeControl('efmDeliveryDate','efmDeliveryTime',today)}</label><label>Return status${efmReturnControl()}</label><label hidden>Estado del retorno<select name="efmReturnCondition" disabled><option value="">Selecciona el estado</option><option>OK</option><option>NG</option></select></label></div></div><div><h4>Delivery evidence</h4>${evidenceControl('efmEvidence')}<h4>Foto del retorno (obligatoria al devolver)</h4>${evidenceControl('efmReturnEvidence')}<div data-efm-defect-photo hidden><h4>Foto del defecto (obligatoria)</h4>${evidenceControl('efmDefectEvidence')}</div></div></div><div class="efm-general-signatures"><label>Signature NPI${signatureControl('efmNpiSignature')}</label><label>Signature delivery EFM${signatureControl('efmDeliveryEfmSignature')}</label><label>Signature return EFM${signatureControl('efmReturnEfmSignature')}</label></div><div class="fields compact-fields"><label class="span-full">Comments<textarea name="efmComments" rows="2" placeholder="Se llena con la hora de entrega o retorno"></textarea></label></div></div></section>
    <section class="loss-section collapsible" data-section="sap"><h3 class="collapsible-toggle">SAP<span class="not-applicable-badge">No aplica</span><span class="toggle-icon">▸</span></h3><div class="loss-section-body"><div class="fields compact-fields"><label>De Locacion:<input name="sapFromLocation" type="text" placeholder="De Locacion"></label><label>A Locacion:<input name="sapToLocation" type="text" placeholder="A Locacion"></label></div><div class="simple-section-grid"><div><div class="table-wrap material-form-table"><table><thead><tr><th>Material</th><th>Part Number</th><th>QTY</th></tr></thead><tbody>${efmCombinedRows('sap')}</tbody></table></div><button type="button" class="btn btn-primary" data-add-sap-row>Agregar material</button><div class="fields compact-fields"><label>Requisition date${dateTimeControl('sapDeliveryDate','sapDeliveryTime',today)}</label><label>Material status${returnControl('sap')}</label></div></div><div><h4>Material transfer evidence</h4>${evidenceControl('sapEvidence')}<div data-sap-return-transfer hidden><h4 data-sap-return-evidence-title>Devolution/Scrap transfer evidence</h4>${evidenceControl('sapReturnEvidence')}</div></div></div><div class="efm-general-signatures"><label>Signature NPI${signatureControl('sapNpiSignature')}</label><label data-sap-return-transfer hidden><span data-sap-return-signature-title>Signature Devolution/Scrap NPI (obligatoria)</span>${signatureControl('sapReturnSignature')}</label></div><div class="fields compact-fields"><label class="span-full">Comments<textarea name="sapComments" rows="2" placeholder="Se llena con la hora de entrega o retorno"></textarea></label></div></div></section>
    <section class="loss-section collapsible" data-section="pfa"><h3 class="collapsible-toggle">PFA<span class="not-applicable-badge">No aplica</span><span class="toggle-icon">▸</span></h3><div class="loss-section-body"><div class="simple-section-grid"><div class="table-wrap material-form-table"><table><thead><tr><th>Material</th><th>QTY</th></tr></thead><tbody>${pfaCombinedRows()}</tbody></table></div><div><h4>Evidence</h4>${evidenceControl('pfaEvidence')}<div data-pfa-return-transfer hidden><h4>Return evidence</h4>${evidenceControl('pfaReturnEvidence')}</div></div></div><div class="fields compact-fields"><label data-pfa-delivery-date>Delivery Date${dateTimeControl('pfaDeliveryDate','pfaDeliveryTime',today)}</label><label data-pfa-no-trial hidden>Return status${returnControl('pfa')}</label><label>Serial number${materialInput('pfaSerialNumber')}</label><label>Orden de producción${materialInput('pfaProductionOrder')}</label></div><div class="efm-general-signatures"><label>Signature NPI${signatureControl('pfaNpiSignature')}</label><label>Signature PFA${signatureControl('pfaSignature')}</label><label data-pfa-return-transfer hidden>Signature return PFA (obligatoria)${signatureControl('pfaReturnSignature')}</label></div><div class="fields compact-fields"><label class="span-full">Comments<textarea name="pfaComments" rows="2" placeholder="Se llena con la hora de entrega"></textarea></label></div></div></section>
    <section class="loss-section collapsible" data-section="qm"><h3 class="collapsible-toggle">QM<span class="not-applicable-badge">No aplica</span><span class="toggle-icon">▸</span></h3><div class="loss-section-body"><div class="simple-section-grid"><div><div class="table-wrap material-form-table"><table><thead><tr><th>Material</th><th>QTY</th></tr></thead><tbody><tr><td><strong>TV Set Complete Evaluation</strong></td><td>${quantityControl('qmQty')}</td></tr></tbody></table></div><div class="fields compact-fields"><label>Serial number${materialInput('qmSerialNumber')}</label><label>Delivery Date${dateTimeControl('qmDeliveryDate','qmDeliveryTime',today)}</label><label>Return status${qmReturnControl()}</label></div></div><div><h4>Delivery evidence</h4>${evidenceControl('qmEvidence')}<h4>Return evidence</h4>${evidenceControl('qmReturnEvidence')}</div></div><div class="efm-general-signatures"><label>Signature NPI${signatureControl('qmNpiSignature')}</label><label>Signature delivery QM${signatureControl('qmDeliveryQmSignature')}</label><label>Signature return QM${signatureControl('qmReturnQmSignature')}</label></div><div class="fields compact-fields"><label class="span-full">Comments<textarea name="qmComments" rows="2" placeholder="Se llena con la hora de entrega o retorno"></textarea></label></div></div></section>
    ${requisitionEvidenceSection()}
  </div>`
}
function initMaterialPlanAutofill(){document.addEventListener('production-record-selected',()=>{const form=$('.generator-form[data-type="material"]'),values=selectedValues();if(!form)return;if(form.elements.materialDeliveryMode)form.elements.materialDeliveryMode.value='trail';for(const name of['internalModel','customerModel','rolling','line','materialType'])if(form.elements[name])form.elements[name].value=values[name]||'';refreshMaterialMode(form);toast('Datos generales del plan cargados en Material Delivery')})}
function refreshMaterialLookup(){const rollingList=$('#materialRollingOptions'),modelList=$('#materialModelOptions');if(modelList)modelList.innerHTML=materialInternalModelOptions().map(record=>`<option value="${escapeHtml(record.internalModel||'')}" label="${escapeHtml([record.customerModel,record.rolling||record.orderNo].filter(Boolean).join(' | '))}"></option>`).join('');if(!rollingList)return;const unique=new Map();state.plan.filter(record=>npiRollings(record).length).forEach(record=>{const rolling=String(record.rolling||record.orderNo||'').trim();if(rolling&&!unique.has(rolling))unique.set(rolling,record)});rollingList.innerHTML=[...unique].map(([rolling,record])=>`<option value="${escapeHtml(rolling)}" label="${escapeHtml(record.internalModel||record.customerModel||'')}"></option>`).join('');const form=$('.generator-form[data-type="material"]'),help=$('#materialRollingHelp');if(help&&materialMode(form)==='trail')help.textContent=unique.size?`${unique.size.toLocaleString()} Rolling con PE DOC. NPI`:'No se encontraron Rolling asociados a PE DOC. NPI'}
function bindMaterialLookup(){const form=$('.generator-form[data-type="material"]');if(!form)return;const rolling=form.elements.rolling,model=form.elements.internalModel,help=$('#materialRollingHelp');const fillFromModel=()=>{const match=materialInternalModelOptions().find(record=>normalizeColumnName(record.internalModel)===normalizeColumnName(model.value));if(!match)return;if(!form.elements.customerModel.value)form.elements.customerModel.value=match.customerModel||'';if(!form.elements.materialType.value)form.elements.materialType.value=match.materialType||''};const apply=()=>{if(materialMode(form)==='noTrail'){fillRollingFromSerial(form);fillFromModel();if(help)help.textContent='No trial: rolling calculado desde la serie. Puedes completar modelo y linea manualmente.';return}const query=normalizeColumnName(rolling.value),matches=state.plan.filter(record=>npiRollings(record).length&&normalizeColumnName(record.rolling||record.orderNo)===query);$('#materialModelOptions').innerHTML=[...new Map(matches.map(record=>[record.internalModel,record])).keys()].filter(Boolean).map(value=>`<option value="${escapeHtml(value)}"></option>`).join('');const selected=matches.find(record=>!model.value||normalizeColumnName(record.internalModel)===normalizeColumnName(model.value))||matches[0];if(!selected){if(help)help.textContent=state.plan.length?'Rolling no encontrado entre los registros PE DOC. NPI':'Production Plan no disponible';return}model.value=selected.internalModel||'';form.elements.customerModel.value=selected.customerModel||'';form.elements.line.value=selected.line||'';form.elements.materialType.value=selected.materialType||'';state.currentProductionRecord=selected;state.selectedSchedule=selected.schedules?.[0]||null;rememberProductionRecord(state.currentProductionRecord,state.selectedSchedule);if(help)help.textContent=`Rolling encontrado · PE DOC.: ${npiRollings(selected).join(', ')}`};form.querySelectorAll('[name="materialDeliveryMode"]').forEach(input=>input.addEventListener('change',()=>{if(materialMode(form)==='noTrail'){state.currentProductionRecord=null;state.selectedSchedule=null}refreshMaterialLookup();refreshMaterialMode(form);apply()}));['tvSerialNumber','pfaSerialNumber','qmSerialNumber'].forEach(name=>form.elements[name]?.addEventListener('input',()=>fillRollingFromSerial(form)));rolling.addEventListener('input',apply);rolling.addEventListener('change',apply);model.addEventListener('input',()=>{if(materialMode(form)==='noTrail')fillFromModel()});model.addEventListener('change',apply);refreshMaterialLookup();refreshMaterialMode(form);apply()}
function monthKey(dateValue){const date=new Date(dateValue);return Number.isNaN(date.getTime())?null:`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`}
function monthLabel(key){const[year,month]=key.split('-').map(Number);const label=new Intl.DateTimeFormat('es-MX',{month:'long',year:'numeric'}).format(new Date(year,month-1,1));return label.charAt(0).toUpperCase()+label.slice(1)}
function monthlyDocumentBreakdown(materialItems,months=6){
  const now=new Date(),keys=[];
  for(let i=0;i<months;i++){const d=new Date(now.getFullYear(),now.getMonth()-i,1);keys.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)}
  const buckets=new Map(keys.map(key=>[key,{completed:0,pending:0}]));
  materialItems.forEach(item=>{const key=monthKey(item.date);if(!key||!buckets.has(key))return;const bucket=buckets.get(key);reportPendingReasons(item).length?bucket.pending++:bucket.completed++});
  return keys.map(key=>({key,label:monthLabel(key),...buckets.get(key)}));
}
function renderMonthlyBreakdown(materialItems){
  const box=$('#monthlyDocumentList');
  if(!box)return;
  const months=monthlyDocumentBreakdown(materialItems);
  const maxTotal=Math.max(1,...months.map(m=>m.completed+m.pending));
  box.innerHTML=months.map(m=>{
    const total=m.completed+m.pending,widthPct=total?Math.max(6,Math.round(total/maxTotal*100)):0;
    const completedPct=total?Math.round(m.completed/total*100):0,pendingPct=100-completedPct;
    const fill=total?`<div class="month-bar-fill" style="width:${widthPct}%"><span class="month-bar-segment done" style="width:${completedPct}%"></span>${m.pending?`<span class="month-bar-segment pending" style="width:${pendingPct}%"></span>`:''}</div>`:'';
    return `<div class="month-row"><span class="month-row-label">${escapeHtml(m.label)}</span><div class="month-bar-track">${fill}</div><div class="month-row-total"><span class="row-count"><i class="legend-dot done"></i>${m.completed}</span><span class="row-count"><i class="legend-dot pending"></i>${m.pending}</span></div></div>`;
  }).join('');
}
function earliestPlanDate(records){
  const candidates=[];
  for(const record of records){
    if(record.productionDate)candidates.push(record.productionDate);
    for(const schedule of record.schedules||[])if(schedule.date)candidates.push(schedule.date);
  }
  const valid=candidates.map(value=>new Date(value)).filter(date=>!Number.isNaN(date.getTime()));
  return valid.length?new Date(Math.min(...valid.map(date=>date.getTime()))):null;
}
function startOrContinueDocument(record){
  const rolling=String(record?.rolling||record?.orderNo||'').trim();
  const matches=historyItems.filter(item=>item.type==='material'&&String(item.order||'').trim()===rolling);
  if(matches.length){const latest=matches.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0];loadMaterialReportForEditing(latest);return}
  selectProductionRecord(record);
  navigate('material');
}
function updateDocumentDashboard(){
  const list=$('#planDocumentList');
  const pendingList=$('#pendingReturnList');
  if(!list){return;}
  const materialItems=historyItems.filter(item=>item.type==='material');
  const planDocumentRows=state.plan.filter(record=>npiRollings(record).length&&String(record.rolling||record.orderNo||'').trim());
  const rollingGroups=new Map();
  planDocumentRows.forEach(record=>{const rolling=String(record.rolling||record.orderNo||'').trim();if(!rolling)return;if(!rollingGroups.has(rolling))rollingGroups.set(rolling,{representative:record,records:[]});rollingGroups.get(rolling).records.push(record)});
  materialItems.forEach(item=>{const rolling=String(item.order||'').trim();if(!rolling||rollingGroups.has(rolling))return;const values=materialValuesForItem(item);rollingGroups.set(rolling,{representative:{id:`doc:${rolling}`,rolling,orderNo:rolling,internalModel:values.internalModel||'',customerModel:values.customerModel||''},records:[]})});
  const allRows=[...rollingGroups.values()].map(group=>({...group.representative,_earliestDate:earliestPlanDate(group.records)})).sort((a,b)=>{if(a._earliestDate&&b._earliestDate)return a._earliestDate-b._earliestDate;if(a._earliestDate)return-1;if(b._earliestDate)return 1;return 0});
  const rows=allRows.slice(0,40);
  renderMonthlyBreakdown(materialItems);
  const completed=materialItems.filter(item=>reportPendingReasons(item).length===0).length;
  const pendingDocs=materialItems.filter(item=>reportPendingReasons(item).length>0).length;
  const pendingReturns=materialItems.filter(item=>reportPendingReasons(item).some(reason=>reason.code==='efm-return')).length;
  const pendingQmReturns=materialItems.filter(item=>reportPendingReasons(item).some(reason=>reason.code==='qm-return')).length;
  const pendingSap=materialItems.filter(item=>reportPendingReasons(item).some(reason=>reason.code.startsWith('sap-'))).length;
  const sapCounter=$('#pendingSapCount');if(sapCounter)sapCounter.textContent=String(pendingSap);
  $('#completedDocumentCount').textContent=String(completed);
  $('#pendingReturnCount').textContent=String(Math.max(0,pendingReturns));
  $('#pendingQmReturnCount').textContent=String(Math.max(0,pendingQmReturns));
  if(!rows.length){list.innerHTML='<div class="empty compact">No hay registros disponibles.</div>';$('#documentPlanMeta').textContent='Carga el plan para ver documentos terminados, pendientes y sin iniciar.';}else{list.innerHTML=rows.map(record=>{const docState=documentStateForRecord(record),statusClass=docState.status==='done'?'done':docState.status==='pending'?'pending':'neutral',label=docState.status==='done'?'Terminado':docState.status==='pending'?'Pendiente':'Sin iniciar',actionLabel=docState.status==='done'?'Ver':docState.status==='pending'?'Continuar':'Iniciar',dateLabel=record._earliestDate?record._earliestDate.toLocaleDateString('es-MX'):'';return `<div class="document-plan-item"><div><strong>${escapeHtml(record.rolling||record.orderNo||'-')}</strong><small>${escapeHtml([record.internalModel,record.customerModel].filter(Boolean).join(' · ')||'-')}${dateLabel?` · ${escapeHtml(dateLabel)}`:''}</small></div><div class="document-plan-actions"><span class="document-status ${statusClass}">${label}</span><button class="btn btn-light" type="button" data-start-record="${escapeHtml(record.id)}">${actionLabel}</button></div></div>`}).join('');list.querySelectorAll('[data-start-record]').forEach(button=>button.onclick=()=>{const record=allRows.find(item=>item.id===button.dataset.startRecord);if(record)startOrContinueDocument(record)});$('#documentPlanMeta').textContent=`${allRows.length.toLocaleString()} Rolling con PE DOC. NPI · ${completed.toLocaleString()} terminados · ${pendingDocs.toLocaleString()} pendientes${allRows.length>rows.length?` · mostrando ${rows.length.toLocaleString()}`:''}`;}
  if(pendingList){
    const pendingItems=materialItems.map(item=>({item,reasons:reportPendingReasons(item)})).filter(entry=>entry.reasons.length).sort((a,b)=>{const aUrgent=a.reasons.some(r=>r.code==='efm-return')?0:1,bUrgent=b.reasons.some(r=>r.code==='efm-return')?0:1;return aUrgent-bUrgent});
    pendingList.innerHTML=pendingItems.length?pendingItems.slice(0,8).map(({item,reasons})=>{const identity=materialIdentityForItem(item),follower=npiFollowerForItem(item,reasons),note=pendingCommentForItem(item,reasons),tags=reasons.map(reason=>`<span class="pending-tag${reason.code==='efm-return'?' urgent':''}">${escapeHtml(reason.label)}</span>`).join('');return `<div class="document-plan-item"><div><strong>${escapeHtml(identity)}</strong><small>Seguimiento NPI: ${escapeHtml(follower)}</small>${note?`<small class="pending-note">${escapeHtml(note)}</small>`:''}<div class="pending-tags">${tags}</div></div><button class="btn btn-light" type="button" data-edit-pending-return="${escapeHtml(item.id)}">Editar</button></div>`}).join(''):'<div class="empty compact">No hay pendientes en EFM, SAP / WH, PFA o QM.</div>';
    pendingList.querySelectorAll('[data-edit-pending-return]').forEach(button=>button.onclick=()=>{const item=historyItems.find(entry=>entry.id===button.dataset.editPendingReturn);if(item)loadMaterialReportForEditing(item)});
  }
}
function localToday(){const date=new Date();date.setMinutes(date.getMinutes()-date.getTimezoneOffset());return date.toISOString().slice(0,10)}
async function loadNpiEmployees(){try{const response=await fetch('data/npi-employees.xlsx?v=13',{cache:'no-store'});if(!response.ok)throw new Error(`HTTP ${response.status}`);const file=new File([await response.blob()],'Lista de PE-NPI.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),parsed=await readEmployeeDatabase(file);state.npiEmployees=parsed.rows;console.info(`[NPI] ${state.npiEmployees.length} integrantes cargados desde Excel`);toast(`Base NPI lista · ${state.npiEmployees.length} integrantes`)}catch(error){console.warn('Se usa el catálogo NPI integrado porque no se pudo leer el Excel:',error);toast(`Base NPI lista · ${state.npiEmployees.length} integrantes`)}}
function bindCollapsibleSections(form){(form||document).querySelectorAll('.loss-section.collapsible>.collapsible-toggle').forEach(toggle=>toggle.onclick=()=>toggle.closest('.loss-section').classList.toggle('expanded'))}
function appliesFieldName(section){return`applies${section.charAt(0).toUpperCase()}${section.slice(1)}`}
function syncSectionApplicability(form,section){const checkbox=form?.querySelector(`.applies-toggle[data-applies="${section}"]`),hidden=form?.elements?.[appliesFieldName(section)];if(!checkbox||!hidden)return;const applies=hidden.value!=='0';checkbox.checked=applies;form.querySelector(`.loss-section[data-section="${section}"]`)?.classList.toggle('not-applicable',!applies)}
function bindSectionApplicability(form){if(!form)return;['efm','sap','pfa','qm'].forEach(section=>{const checkbox=form.querySelector(`.applies-toggle[data-applies="${section}"]`),hidden=form.elements[appliesFieldName(section)];if(!checkbox||!hidden)return;checkbox.onchange=()=>{hidden.value=checkbox.checked?'1':'0';syncSectionApplicability(form,section)};syncSectionApplicability(form,section)})}
function bindFriendlyControls(){$$('.quantity-control').forEach(control=>control.querySelectorAll('button').forEach(button=>button.onclick=()=>{const input=control.querySelector('input');button.dataset.qtyAction==='increase'?input.stepUp():input.stepDown();if(Number(input.value)<0)input.value=0;input.dispatchEvent(new Event('input',{bubbles:true}))}));$$('.date-control').forEach(control=>{const input=control.querySelector('input');control.querySelector('.date-calendar').onclick=()=>{if(typeof input.showPicker==='function')input.showPicker();else{input.focus();input.click()}};control.querySelector('.date-today').onclick=()=>{input.value=localToday();input.dispatchEvent(new Event('change',{bubbles:true}))}})}
function fillDefaultMaterialTimes(form){
  if(!form)return;
  ['sapDeliveryTime','efmDeliveryTime','pfaDeliveryTime','qmDeliveryTime'].forEach(name=>{if(form.elements[name]&&!form.elements[name].value)form.elements[name].value=localTime()});
}
function formMarkup(type){
  const isMaterial=type==='material',v=selectedValues(),today=localToday();
  const fields=isMaterial
    ?materialFormFields(v,today)
    :`<label>Rolling<input name="rolling" value="${escapeHtml(v.rolling)}"></label><label>Order No.<input name="order" value="${escapeHtml(v.order)}"></label><label>Material Code<input name="material" value="${escapeHtml(v.material)}"></label><label>Internal Model<input name="internalModel" value="${escapeHtml(v.internalModel)}"></label><label>Customer Model<input name="customerModel" value="${escapeHtml(v.customerModel)}"></label><label>Date<input name="date" type="date" value="${today}"></label><label>Shift<select name="shift"><option>1st</option><option>2nd</option><option>3rd</option></select></label><label>Loss Time (min)<input name="lossTime" type="number" min="0"></label><label>Reason<input name="reason"></label><label>Employee<select name="employee"><option value="">Seleccionar empleado</option>${state.employees.slice(0,1000).map(e=>{const text=[e.employeeNumber,e.fullName,e.area].filter(Boolean).join(' · ');return`<option value="${escapeHtml(text)}">${escapeHtml(text)}</option>`}).join('')}</select></label><label class="span-2">Notes<textarea name="notes"></textarea></label>`;
  return `<div class="panel record-form"><div class="form-hero"><div><h2>${getFormConfig(type).name}</h2><p>Los datos del plan seleccionado se completan automaticamente.</p></div><label class="btn btn-light" style="border:1px solid var(--line)">Usar otra plantilla<input class="template-input" data-type="${type}" type="file" accept=".xlsx,.xlsm" hidden></label></div><form class="form-body generator-form" data-type="${type}"><div class="notice">${state.currentProductionRecord?'Orden del plan vinculada. Revisa los datos antes de generar el archivo.':'No hay una orden seleccionada. Puedes capturar los campos manualmente o elegir un registro en Production Plan.'}</div>${isMaterial?fields:`<div class="fields">${fields}</div>`}<div class="form-actions"><button class="btn btn-light" type="reset" style="border:1px solid var(--line)">Limpiar</button><button class="btn btn-primary" type="submit">Generar archivo Excel</button></div></form></div>`
}
function legacyRenderForms(){$('#materialView').innerHTML=formMarkup('material');bindMaterialLookup();bindSignatureControls();bindFriendlyControls();bindSapRows();bindEvidenceControls();bindCollapsibleSections();bindReturnControl($('.generator-form[data-type="material"]'),'sap');bindReturnControl($('.generator-form[data-type="material"]'),'efm');bindReturnControl($('.generator-form[data-type="material"]'),'qm');bindSectionApplicability($('.generator-form[data-type="material"]'));initModelChangeForm();$$('.template-input').forEach(input=>input.onchange=async e=>{const file=e.target.files[0];try{await dataService.uploadTemplate(file,input.dataset.type);state.templates[input.dataset.type]=await file.arrayBuffer();toast('Plantilla personalizada lista')}catch(err){toast(err.message||'No fue posible leer la plantilla',true)}});$$('.generator-form').forEach(form=>form.onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(form));values.prefix=preferences.get().prefix;try{const file=await generateExcel(form.dataset.type,values,state.templates[form.dataset.type]),reportId=form.dataset.reportId||'';await dataService.saveGeneratedFile(file,{type:form.dataset.type,order:values.order||values.rolling||'',values,reportId,changeSummary:reportId?'ActualizaciÃ³n desde el historial':''});await updateStats();if(reportId){delete form.dataset.reportId;form.querySelector('.notice').textContent='Nueva versiÃ³n guardada. Puedes continuar capturando un reporte nuevo.';form.querySelector('[type=submit]').textContent='Generar archivo Excel'}toast(reportId?'Nueva versiÃ³n guardada en Supabase':'Archivo Excel guardado y generado correctamente')}catch(err){toast(err.message,true)}})}

async function loadMaterialReportForEditing(item){
  if(!item)return;
  try{if(item.summaryOnly)item=await dataService.getGeneratedReportDetails(item)}
  catch(error){toast(`No fue posible abrir el reporte: ${error.message}`,true);return}

  const form=$('.generator-form[data-type="material"]');
  if(!form)return;
  restoreSapRows(form,item.values||{});
  form.elements.requisitionApplies.value=item.values?.requisitionApplies||'0';
  form.elements.requisitionEvidence.value=item.values?.requisitionEvidence||'';
  syncRequisitionEvidence(form);
  for(const[name,value]of Object.entries(item.values||{})){
    const input=form.elements[name];
    if(!input)continue;
    if(input.type==='checkbox')input.checked=value!==undefined&&value!==null&&value!==''&&value!==false;
    else input.value=value??'';
    if(input.type==='hidden'&&input.closest('.signature-control')){
      const control=input.closest('.signature-control'),signature=signaturePayload(input.value);
      if(signature)applySignature(control,signature);
    }
  }
  refreshMaterialMode(form);
  bindReturnControl(form,'sap',item.values?.sapReturnDate);
  if(!Object.hasOwn(item.values||{},'appliesSap'))form.elements.appliesSap.value='0';
  bindReturnControl(form,'efm',item.values?.efmReturnDate);
  bindReturnControl(form,'qm',item.values?.qmReturnDate);
  bindReturnControl(form,'pfa',item.values?.pfaReturnDate);
  refreshMaterialMode(form);
  bindSectionApplicability(form);
  form.dataset.reportId=item.id;
  const identity=materialIdentityForItem(item),reference=item.reportNumber?` · Ref. ${escapeHtml(displayMaterialReportNumber(item.reportNumber))}`:'';
  form.querySelector('.notice').innerHTML=`Editando <strong>${escapeHtml(identity)}</strong>${reference} · versión ${escapeHtml(item.version)}. Al guardar se creará una nueva versión.`;
  form.querySelector('[type=submit]').textContent='Guardar nueva versión';
  form.querySelectorAll('.loss-section.collapsible').forEach(section=>section.classList.add('expanded'));
  navigate('material');
  setTimeout(()=>restoreEvidencePreviews(form),0);
  form.scrollIntoView({behavior:'smooth',block:'start'});
  toast(`${identity} abierto para edición`);
}
document.addEventListener('reset',event=>{const form=event.target;if(!form.matches?.('.generator-form[data-type="material"]'))return;delete form.dataset.reportId;setTimeout(()=>{form.querySelector('.notice').textContent='Formulario limpio. El siguiente guardado crearÃ¡ un reporte nuevo.';form.querySelector('[type=submit]').textContent='Generar archivo Excel';form.querySelectorAll('.signature-control').forEach(control=>{control.classList.remove('signed');control.querySelector('small').textContent='Sin firma';control.querySelector('button').textContent='Firmar';paintSignaturePreview(control,null)});form.querySelectorAll('.loss-section.collapsible').forEach(section=>section.classList.remove('expanded'));syncReturnControl(form,'sap','');syncReturnControl(form,'efm','');syncReturnControl(form,'qm','');setTimeout(()=>bindSectionApplicability(form))})})

window.hubOpenFormatosAction=(action,value)=>{
  if(action==='view'){navigate(value||'dashboard');return true}
  if(action==='edit'){
    const item=historyItems.find(entry=>entry.id===value);
    if(item){loadMaterialReportForEditing(item);return true}
    return false;
  }
  if(action==='start'){
    const record=state.plan.find(entry=>entry.id===value);
    if(record){startOrContinueDocument(record);return true}
    return false;
  }
  if(action==='material'){navigate('material');return true}
  if(action==='plan'){navigate('plan');return true}
  if(action==='generated'){renderHistory();navigate('generated');return true}
  return false;
};

function resetMaterialFormVisuals(form){
  syncRequisitionEvidence(form);
  form.querySelectorAll('[data-sap-extra-row]').forEach(row=>row.remove());
  form.querySelectorAll('.signature-control').forEach(control=>{control.classList.remove('signed');control.querySelector('small').textContent='Sin firma';control.querySelector('button').textContent='Firmar';paintSignaturePreview(control,null)});
  form.querySelectorAll('[data-evidence-control]').forEach(control=>{control.querySelector('input[type=hidden]').value='';control.querySelectorAll('[data-evidence-input]').forEach(input=>input.value='');const status=control.querySelector('[data-evidence-status]');if(status)status.textContent='La imagen se comprime y se guarda como borrador local al seleccionarla.';paintEvidence(control,null)});
  form.querySelectorAll('.loss-section.collapsible').forEach(section=>section.classList.remove('expanded'));
  syncReturnControl(form,'sap','');syncReturnControl(form,'efm','');
  syncReturnControl(form,'qm','');
  syncReturnControl(form,'pfa','');
  bindSectionApplicability(form);
}
function clearMaterialFormForNextReport(form,message,success=false){
  delete form.dataset.reportId;
  form.querySelectorAll('input,select,textarea').forEach(input=>{
    if(input.classList.contains('applies-toggle'))input.checked=false;
    else if(input.type==='checkbox'||input.type==='radio')input.checked=false;
    else input.value='';
  });
  const trailMode=form.querySelector('[name="materialDeliveryMode"][value="trail"]');
  if(trailMode)trailMode.checked=true;
  ['efm','sap','pfa','qm'].forEach(section=>{const hidden=form.elements[appliesFieldName(section)];if(hidden)hidden.value='0'});
  resetMaterialFormVisuals(form);
  clearEvidenceDrafts(form);
  fillDefaultMaterialTimes(form);
  refreshMaterialMode(form);
  const submit=form.querySelector('[type=submit]'),notice=form.querySelector('.notice');
  submit.disabled=false;
  submit.textContent='Generar archivo Excel';
  notice.className=success?'notice notice-success-large':'notice';
  notice.innerHTML=success?`<strong>${escapeHtml(message)}</strong><span>El formulario se limpio para evitar duplicados. Puedes capturar un reporte nuevo.</span>`:escapeHtml(message);
  if(success)notice.scrollIntoView({behavior:'smooth',block:'center'});
}
function timeComment(prefix,values){
  const returnStatus=String(values[`${prefix}ReturnStatus`]||'').toLowerCase();
  const returnTime=String(values[`${prefix}ReturnTime`]||'').trim();
  const deliveryTime=String(values[`${prefix}DeliveryTime`]||'').trim();
  if(returnStatus==='returned'&&returnTime)return`Se retorno a las ${returnTime}`;
  if(deliveryTime)return`Se entrego a las ${deliveryTime}`;
  return'';
}
function materialSectionHasCapture(prefix,values){
  if(values[appliesFieldName(prefix)]==='0')return false;
  if(String(values[`${prefix}ReturnStatus`]||'').toLowerCase()==='returned')return true;
  return Object.entries(values).some(([key,value])=>{
    if(!key.startsWith(prefix))return false;
    if(new Set([`${prefix}DeliveryDate`,`${prefix}DeliveryTime`,`${prefix}ReturnDate`,`${prefix}ReturnTime`,`${prefix}ReturnStatus`,`${prefix}Comments`]).has(key))return false;
    const text=String(value??'').trim();
    if(!text)return false;
    if(/_qty$|Qty$/i.test(key))return Number(text)>0;
    return true;
  });
}
function applyMaterialTimeComments(values){
  ['efm','sap','pfa','qm'].forEach(prefix=>{
    if(!materialSectionHasCapture(prefix,values))return;
    if(prefix==='sap'&&String(values.sapComments||'').trim())return;
    const comment=timeComment(prefix,values);
    if(comment)values[`${prefix}Comments`]=comment;
  });
  return values;
}
function ensureGenerationProgress(){
  let overlay=$('#generationProgress');
  if(overlay)return overlay;
  overlay=document.createElement('div');
  overlay.id='generationProgress';
  overlay.className='generation-progress';
  overlay.hidden=true;
  overlay.innerHTML='<div class="generation-progress-card"><div class="generation-progress-ring" style="--progress:0%"><strong>0%</strong></div><div><h3>Generando archivo</h3><p>Preparando datos...</p></div></div>';
  document.body.appendChild(overlay);
  return overlay;
}
function setGenerationProgress(percent,message){
  const overlay=ensureGenerationProgress(),value=Math.max(0,Math.min(100,Math.round(percent)));
  overlay.hidden=false;
  overlay.querySelector('.generation-progress-ring').style.setProperty('--progress',`${value}%`);
  overlay.querySelector('.generation-progress-ring strong').textContent=`${value}%`;
  overlay.querySelector('p').textContent=message;
}
function closeGenerationProgress(delay=350){setTimeout(()=>{const overlay=$('#generationProgress');if(overlay)overlay.hidden=true},delay)}
function renderForms(){
  $('#materialView').innerHTML=formMarkup('material');
  bindMaterialLookup();
  bindSignatureControls();
  bindFriendlyControls();
  bindSapRows();
  bindEvidenceControls();
  bindCollapsibleSections();
  bindReturnControl($('.generator-form[data-type="material"]'),'sap');bindReturnControl($('.generator-form[data-type="material"]'),'efm');
  bindReturnControl($('.generator-form[data-type="material"]'),'qm');
  bindReturnControl($('.generator-form[data-type="material"]'),'pfa');
  refreshMaterialMode($('.generator-form[data-type="material"]'));
  bindSectionApplicability($('.generator-form[data-type="material"]'));
  fillDefaultMaterialTimes($('.generator-form[data-type="material"]'));
  initModelChangeForm();
  $$('.template-input').forEach(input=>input.onchange=async e=>{const file=e.target.files[0];try{await dataService.uploadTemplate(file,input.dataset.type);state.templates[input.dataset.type]=await file.arrayBuffer();toast('Plantilla personalizada lista')}catch(err){toast(err.message||'No fue posible leer la plantilla',true)}});
  $$('.generator-form').forEach(form=>form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    if(form.querySelector('[data-evidence-processing="true"]')){toast('Espera a que termine de procesarse la evidencia antes de generar el Excel.',true);return;}
    if(form.dataset.type==='material')fillRollingFromSerial(form);
    const originalText=submit.textContent,isMaterial=form.dataset.type==='material',values=Object.fromEntries(new FormData(form));
    if(isMaterial){const error=efmReturnCaptureError(values);if(error){toast(error,true);return;}}
    if(isMaterial){const missing=missingMaterialSignatures(values);if(missing.length){toast('No se puede guardar. Faltan firmas: '+missing.map(item=>item.label).join('; '),true);return;}}
    if(isMaterial&&sectionApplies(values,'sap')&&['returned','scrap'].includes(values.sapReturnStatus)&&!isNpiSapSignature(values.sapReturnSignature)){toast(values.materialDeliveryMode==='noTrail'?'Firma Devolution NPI obligatoria.':'Firma Devolution/Scrap NPI obligatoria para registrar Devolucion o Scrap.',true);return;}
    if(isMaterial&&sectionApplies(values,'sap')&&['sapNpiSignature','sapReturnSignature'].some(field=>values[field]&&!isNpiSapSignature(values[field]))){toast('Las firmas de '+sapDisplayName(values)+' deben pertenecer a personal registrado de NPI. Vuelve a firmar con un integrante de NPI.',true);return;}
    if(isMaterial){values.pfaReturnEvidenceCaptured=hasPfaReturnEvidence(values)?'1':'0';const pfaError=pfaReturnCaptureError(values);if(pfaError){toast(pfaError,true);return;}}
    if(isMaterial)applyMaterialTimeComments(values);
    values.prefix=preferences.get().prefix;
    submit.disabled=true;
    submit.textContent='Generando...';
    try{
      setGenerationProgress(10,'Validando captura...');
      const file=await generateExcel(form.dataset.type,values,state.templates[form.dataset.type]),reportId=form.dataset.reportId||'';
      setGenerationProgress(55,'Archivo Excel generado...');
      setGenerationProgress(72,'Subiendo archivo...');
      await dataService.saveGeneratedFile(file,{type:form.dataset.type,order:values.order||values.rolling||'',values,reportId,changeSummary:reportId?'Actualizacion desde el historial':''});
      setGenerationProgress(88,'Actualizando historial...');
      await updateStats();
      setGenerationProgress(100,'Listo');
      if(isMaterial)clearMaterialFormForNextReport(form,reportId?'Nueva version guardada correctamente':'Archivo Excel guardado y generado correctamente',true);
      else if(reportId){delete form.dataset.reportId;form.querySelector('.notice').textContent='Nueva version guardada. Puedes continuar capturando un reporte nuevo.';submit.textContent='Generar archivo Excel';submit.disabled=false}
      else{submit.disabled=false;submit.textContent=originalText}
      closeGenerationProgress();
      toast(reportId?'Nueva version guardada en Supabase':'Archivo Excel guardado y generado correctamente');
    }catch(err){
      closeGenerationProgress(0);
      submit.disabled=false;
      submit.textContent=originalText;
      toast(err.message,true);
    }
  });
}
document.addEventListener('reset',event=>{const form=event.target;if(!form.matches?.('.generator-form[data-type="material"]'))return;setTimeout(()=>clearMaterialFormForNextReport(form,'Formulario limpio. El siguiente guardado creara un reporte nuevo.'),0)})

function searchableMaterialIdentity(item={}){return materialIdentityForItem(item)}
function searchableMaterialParts(item={}){return Object.entries(item.values||{}).filter(([key])=>/^efm_.*_partNumber$/i.test(key)).map(([,value])=>String(value??'')).join(' ')}
function filteredHistoryItems(){const query=normalizeColumnName($('#historySearch')?.value||'');if(!query)return historyItems;return historyItems.filter(item=>[item.order,item.reportNumber,item.name,item.internalModel,item.customerModel,item.line,searchableMaterialIdentity(item),searchableMaterialParts(item)].some(value=>normalizeColumnName(value).includes(query)))}
function historyItemRow(item){
  const isMaterial=item.type==='material',identity=isMaterial?materialIdentityForItem(item):(item.name||item.reportNumber),reasons=isMaterial?reportPendingReasons(item):[];
  const reference=isMaterial&&item.reportNumber?` · Ref. ${escapeHtml(displayMaterialReportNumber(item.reportNumber))}`:'';
  const follower=isMaterial?` · Seguimiento NPI: ${escapeHtml(npiFollowerForItem(item,reasons))}`:'';
  return`<div class="history-item"><span class="file-icon">X</span><div><strong>${escapeHtml(identity)}</strong><small>${new Date(item.date).toLocaleString('es-MX')} · ${isMaterial?'Material Delivery':'Model Change'}${item.order?' · Rolling '+escapeHtml(item.order):''}${item.version?' · v'+escapeHtml(item.version):''}${reference}${follower}</small></div><div class="history-actions">${isMaterial?`<button class="btn btn-light history-edit" data-id="${item.id}">Editar</button>`:''}<button class="btn btn-primary history-download" data-id="${item.id}">Descargar</button>${historyCanDelete?`<button class="btn history-delete" data-id="${item.id}">Eliminar</button>`:''}</div></div>`;
}
function historyItemIsPending(item){return item.type==='material'&&reportPendingReasons(item).length>0}
function paintHistory(){
  const items=filteredHistoryItems(),box=$('#historyList'),query=$('#historySearch')?.value.trim()||'';
  $('#historyMeta').textContent=query?`${items.length.toLocaleString('es-MX')} de ${historyItems.length.toLocaleString('es-MX')} archivos encontrados`:`${historyItems.length.toLocaleString('es-MX')} archivos disponibles`;
  if(!items.length){
    box.innerHTML=`<div class="empty">${query?'No hay archivos que coincidan con la búsqueda.':'Aún no hay archivos generados.'}</div>`;
  }else{
    const pending=items.filter(historyItemIsPending),completed=items.filter(item=>!historyItemIsPending(item));
    box.innerHTML=`<div class="history-group"><h3>Pendientes<span class="history-group-count">${pending.length}</span></h3>${pending.length?pending.map(historyItemRow).join(''):'<div class="empty compact">No hay documentos pendientes.</div>'}</div><div class="history-group"><h3>Terminados<span class="history-group-count">${completed.length}</span></h3>${completed.length?completed.map(historyItemRow).join(''):'<div class="empty compact">No hay documentos terminados.</div>'}</div>`;
  }
  box.querySelectorAll('.history-edit').forEach(button=>button.onclick=()=>loadMaterialReportForEditing(historyItems.find(item=>item.id===button.dataset.id)));
  box.querySelectorAll('.history-download').forEach(button=>button.onclick=async()=>{
    const item=historyItems.find(entry=>entry.id===button.dataset.id);
    try{
      if(item.storagePath&&dataService.downloadGeneratedReport)downloadFile(await dataService.downloadGeneratedReport(item));
      else if(item.file)downloadFile(item.file);
      else if(item.downloadUrl)window.open(item.downloadUrl,'_blank','noopener');
      else if(item.values){const detail=item.summaryOnly?await dataService.getGeneratedReportDetails(item):item;downloadFile(await generateExcel(detail.type,detail.values,state.templates[detail.type]))}
      else throw new Error('El archivo no tiene una URL de descarga.');
      toast('Descarga iniciada');
    }catch(error){toast(error.message,true)}
  });
  box.querySelectorAll('.history-delete').forEach(button=>button.onclick=async()=>{
    const item=historyItems.find(entry=>entry.id===button.dataset.id);
    if(!item||!confirm(`¿Eliminar definitivamente ${item.reportNumber||item.name}${item.order?` · Rolling ${item.order}`:''}?\n\nEsta acción no se puede deshacer.`)||!await confirmDeletePassword())return;
    button.disabled=true;button.textContent='Eliminando…';
    try{await dataService.deleteGeneratedFile(item);historyItems=historyItems.filter(record=>record.id!==item.id);paintHistory();$('#fileCount').textContent=historyItems.length;updateDocumentDashboard();toast('Archivo eliminado definitivamente')}
    catch(error){button.disabled=false;button.textContent='Eliminar';toast(error.message,true)}
  });
}
async function renderHistory(reload=true){if(reload){historyItems=await dataService.getGeneratedFiles();const auth=await dataService.getAuthState?.();historyCanDelete=auth?auth.role==='admin':true}paintHistory();updateDocumentDashboard();return historyItems}
async function updateStats(){const items=await renderHistory();$('#fileCount').textContent=items.length}
async function loadTemplates(){const templates=await dataService.getTemplates();for(const item of templates){if(item.file)state.templates[item.type]=await item.file.arrayBuffer()}}
function setConnection(message,type='neutral'){const status=$('#connectionStatus'),dot=$('#connectionDot');status.textContent=message;dot.className=`status-dot ${type}`}
async function updateSyncStatus(detail){const badge=$('#syncBadge');if(!badge)return;const storedPending=await dataService.getPendingCount?.();const pending=detail?.pending??storedPending??0;badge.className='sync-badge';if(!navigator.onLine){badge.textContent=pending?`Sin conexión · ${pending} pendiente${pending===1?'':'s'}`:'Sin conexión';badge.classList.add('offline')}else if(pending){badge.textContent=`${pending} pendiente${pending===1?'':'s'}`;badge.classList.add('pending')}else{badge.textContent='Sincronizado'}}
async function synchronizeNow(){if(!navigator.onLine){updateSyncStatus();return}const badge=$('#syncBadge');if(badge){badge.textContent='Sincronizando…';badge.className='sync-badge syncing'}try{const result=await dataService.syncPending?.();await updateSyncStatus(result);if(result?.synced)toast(`${result.synced} cambio${result.synced===1?'':'s'} sincronizado${result.synced===1?'':'s'}`)}catch(error){if(badge){badge.textContent='Error de sincronización';badge.className='sync-badge error'}console.error(error)}}
function openAppDatabase(){return new Promise((resolve,reject)=>{const request=indexedDB.open('npi_digital_forms_v1',1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('records'))db.createObjectStore('records',{keyPath:'id'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function clearValidatedCacheEntries(){if(!globalThis.indexedDB)return 0;const db=await openAppDatabase();return new Promise((resolve,reject)=>{let count=0;const tx=db.transaction('records','readwrite'),store=tx.objectStore('records'),request=store.openCursor();request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;if(String(cursor.key).startsWith(VALIDATED_CACHE_PREFIX)){cursor.delete();count++}cursor.continue()};request.onerror=()=>reject(request.error);tx.oncomplete=()=>resolve(count);tx.onerror=()=>reject(tx.error)})}
function updateGeneralSettingsStatus(){const version=$('#appVersionLabel'),environment=$('#appEnvironmentLabel'),online=$('#appOnlineLabel'),cache=$('#appCacheLabel');if(version)version.textContent=APP_VERSION;if(environment)environment.textContent=location.hostname.includes('localhost')||location.hostname==='127.0.0.1'?'Local':'Producción';if(online)online.textContent=navigator.onLine?'En línea':'Sin conexión';if(cache&&!cache.textContent.trim())cache.textContent='Activo'}
async function refreshGeneralData(){if(typeof refreshLiveData==='function')await refreshLiveData('manual');else{await refreshActiveResources();await updateStats();updateDocumentDashboard();toast('Datos actualizados')}}
async function refreshLiveData(reason='interval'){if(liveRefreshInFlight)return liveRefreshInFlight;if(!navigator.onLine)return;liveRefreshInFlight=(async()=>{try{await initProductionPlanRealtime();await refreshActiveResources();await updateStats();updateDocumentDashboard();lastLiveRefreshAt=Date.now();if(reason!=='interval')toast('Datos actualizados')}catch(error){console.warn('No fue posible refrescar la sesion:',error);if(reason!=='interval')toast(`No fue posible actualizar: ${error.message}`,true)}})().finally(()=>{liveRefreshInFlight=null});return liveRefreshInFlight}
function initLongSessionRefresh(){if(longSessionRefreshInit)return;longSessionRefreshInit=true;const refreshIfStale=reason=>{if(Date.now()-lastLiveRefreshAt>=LIVE_REFRESH_STALE_MS)refreshLiveData(reason)};document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshIfStale('visible')});window.addEventListener('focus',()=>refreshIfStale('focus'));window.addEventListener('pageshow',event=>{if(event.persisted)refreshLiveData('pageshow')});setInterval(()=>{if(!document.hidden&&navigator.onLine&&Date.now()-lastLiveRefreshAt>=LIVE_REFRESH_INTERVAL_MS)refreshLiveData('interval')},LIVE_REFRESH_INTERVAL_MS)}
function initOfflineSupport(){document.addEventListener('offline-sync-change',event=>updateSyncStatus(event.detail));window.addEventListener('offline',()=>{updateSyncStatus();setConnection('Sin conexión','error')});window.addEventListener('online',()=>{setConnection('Internet disponible','ok');synchronizeNow();refreshLiveData('online')});if('serviceWorker'in navigator)navigator.serviceWorker.register('./service-worker.js').catch(error=>console.warn('No se pudo instalar el modo offline:',error));updateSyncStatus();if(navigator.onLine)synchronizeNow();setInterval(async()=>{if(navigator.onLine&&(await dataService.getPendingCount?.()))synchronizeNow()},30000)}
async function renderRemoteSignature(token,apiUrl){document.body.innerHTML=`<main class="remote-sign-page"><section class="signature-dialog remote-sign-card"><div class="brand"><span class="brand-mark">NPI</span><div><strong>NPI DIGITAL</strong><small>Firma de documento</small></div></div><div id="remoteSignatureContent"><div class="empty">Consultando solicitud…</div></div></section></main>`;const box=$('#remoteSignatureContent');if(!apiUrl){box.innerHTML='<div class="notice error">El enlace no contiene la configuración del servicio.</div>';return}const service=createDataService({serviceMode:'google',apiUrl});try{const request=await service.getSignatureRequest(token);if(request.status!=='pending'){box.innerHTML=`<div class="notice">Esta solicitud está ${request.status==='signed'?'firmada':'vencida'}.</div>`;return}box.innerHTML=`<span class="eyebrow">${escapeHtml(request.department)}</span><h2>Firma requerida</h2><p>Verifica tus datos y firma dentro del recuadro.</p><div class="signature-employee"><strong>${escapeHtml(request.fullName)}</strong><span>${escapeHtml([request.employeeNumber,request.area||'',request.position||''].filter(Boolean).join(' · '))}</span></div><canvas id="remoteSignatureCanvas" width="700" height="240"></canvas><div class="signature-actions"><button class="btn btn-light" id="remoteClear" type="button">Limpiar</button><button class="btn btn-primary" id="remoteSubmit" type="button">Confirmar firma</button></div><div id="remoteStatus"></div>`;const pad=prepareSignatureCanvas($('#remoteSignatureCanvas'));$('#remoteClear').onclick=()=>pad.clear();$('#remoteSubmit').onclick=async()=>{if(pad.isEmpty())return $('#remoteStatus').textContent='Dibuja tu firma antes de continuar.';$('#remoteSubmit').disabled=true;$('#remoteStatus').textContent='Guardando firma…';try{await service.submitSignature(token,pad.dataUrl());box.innerHTML='<div class="signature-success"><strong>Firma recibida</strong><p>Ya puedes cerrar esta página.</p></div>'}catch(error){$('#remoteSubmit').disabled=false;$('#remoteStatus').textContent=error.message}}}catch(error){box.innerHTML=`<div class="notice error">${escapeHtml(error.message)}</div>`}}
function initSettings(){
  const form=$('#settingsForm'),s=preferences.get();
  updateGeneralSettingsStatus();
  Object.entries(s).forEach(([k,v])=>{if(form.elements[k])form.elements[k].value=v});
  $('#serviceModeLabel').textContent=s.serviceMode==='google'?'Google Drive / Sheets':'Almacenamiento temporal';
  setConnection(s.apiUrl?'Not tested':'Not configured');
  form.onsubmit=async e=>{e.preventDefault();const value=Object.fromEntries(new FormData(form));preferences.save(value);dataService=createDataService(value);$('#serviceModeLabel').textContent=value.serviceMode==='google'?'Google Drive / Sheets':'Almacenamiento temporal';setConnection(value.apiUrl?'Not tested':'Not configured');toast('Configuracion guardada. Servicio actualizado.')};
  $('#testConnection').onclick=async()=>{const value=Object.fromEntries(new FormData(form)),service=createDataService(value);setConnection('Testing...');try{const result=await service.testConnection();setConnection(result.message||'Connected','ok')}catch(e){setConnection('Connection failed','error');toast(e.message,true)}};
  $('#refreshLiveData')?.addEventListener('click',async()=>{try{await refreshGeneralData()}catch(error){toast(error.message,true)}});
  $('#clearValidatedCache')?.addEventListener('click',async()=>{try{const count=await clearValidatedCacheEntries(),label=$('#appCacheLabel');if(label)label.textContent=count?`${count} entrada${count===1?'':'s'} limpiada${count===1?'':'s'}`:'Sin caché pendiente';toast(count?'Caché validado limpiado':'No había caché validado para limpiar')}catch(error){toast(error.message,true)}});
  window.addEventListener('online',updateGeneralSettingsStatus);
  window.addEventListener('offline',updateGeneralSettingsStatus);
  $('#historySearch').oninput=()=>renderHistory(false);
  $('#refreshHistory').onclick=async()=>{try{await updateStats();toast('Historial actualizado')}catch(e){toast(e.message,true)}};
}
const SUPABASE_ACTIVATION_KEY='npi_supabase_activation_test_v1';
function activationControls(){let button=$('#supabaseActivationTest'),result=$('#supabaseActivationResult');if(!button){button=document.createElement('button');button.className='btn btn-primary';button.id='supabaseActivationTest';button.type='button';button.textContent='Probar activación';$('#supabaseSignOut').parentElement.appendChild(button);result=document.createElement('div');result.id='supabaseActivationResult';result.className='notice';button.parentElement.after(result)}return{button,result}}
function showActivationResult(value,error=false){const{result}=activationControls();result.hidden=false;result.className=`notice${error?' error':''}`;result.textContent=typeof value==='string'?value:JSON.stringify(value,null,2)}
function testEmployeeFilters(rows){const sample=rows.find(employee=>employee.employeeNumber&&employee.shift&&employee.line)||rows[0],search=$('#employeeSearch'),shift=$('#shiftFilter'),line=$('#employeeLineFilter');search.value=String(sample.employeeNumber).slice(0,Math.max(2,String(sample.employeeNumber).length-1));search.dispatchEvent(new Event('input',{bubbles:true}));const searchMatches=state.employeeFiltered.some(employee=>employee.id===sample.id);search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));if(sample.shift&&[...shift.options].some(option=>option.value===String(sample.shift))){shift.value=String(sample.shift);shift.dispatchEvent(new Event('change',{bubbles:true}))}const shiftMatches=state.employeeFiltered.length>0;shift.value='';shift.dispatchEvent(new Event('change',{bubbles:true}));if(sample.line&&[...line.options].some(option=>option.value===String(sample.line))){line.value=String(sample.line);line.dispatchEvent(new Event('change',{bubbles:true}))}const lineMatches=state.employeeFiltered.length>0;line.value='';line.dispatchEvent(new Event('change',{bubbles:true}));return{searchMatches,shiftMatches,lineMatches}}
async function startSupabaseActivationTest(){const{button}=activationControls();button.disabled=true;showActivationResult('Creando y editando empleado temporal con la sesión autenticada…');try{const auth=await dataService.getAuthState();if(!auth.authenticated||auth.plantCode!=='MAIN'||auth.role!=='admin')throw new Error('La sesión no está reconocida como administrador de MAIN.');const employees=await dataService.getEmployees();if(employees?.source!=='supabase'||employees.rows.length!==646)throw new Error(`Se esperaban 646 empleados desde Supabase; se obtuvieron ${employees?.rows?.length??0} desde ${employees?.source||'ningún origen'}.`);const employeeNumber=`ACTIVATION-${Date.now()}`,created=await dataService.createEmployee({employeeNumber,fullName:'SUPABASE ACTIVATION TEMP',shift:'TEST',line:'TEST',area:'TEST',sourceData:{activationTest:true}},{queueOnFailure:false}),edited=await dataService.updateEmployee(created.id,{fullName:'SUPABASE ACTIVATION TEMP EDITED',position:'TEMPORAL'},{queueOnFailure:false});localStorage.setItem(SUPABASE_ACTIVATION_KEY,JSON.stringify({phase:'edited',id:edited.id,employeeNumber,startedAt:new Date().toISOString(),auth,initialEmployees:employees.rows.length}));showActivationResult('Creación y edición correctas. La página se recargará para comprobar persistencia.');setTimeout(()=>location.reload(),800)}catch(error){showActivationResult(error.message,true);button.disabled=false}}
async function resumeSupabaseActivationTest(){const saved=JSON.parse(localStorage.getItem(SUPABASE_ACTIVATION_KEY)||'null');if(!saved||saved.phase!=='edited')return;const{button}=activationControls();button.disabled=true;showActivationResult('Comprobando persistencia, filtros, desactivación y carga del archivo fuente…');try{const auth=await dataService.getAuthState(),employees=await dataService.getEmployees(),persisted=employees?.rows.find(employee=>employee.id===saved.id&&employee.fullName==='SUPABASE ACTIVATION TEMP EDITED');if(!persisted)throw new Error('El empleado temporal no persistió después de recargar.');const filters=testEmployeeFilters(employees.rows);if(!Object.values(filters).every(Boolean))throw new Error('Falló una prueba de búsqueda o filtros.');await dataService.updateEmployee(saved.id,{isActive:false},{queueOnFailure:false});const afterDeactivate=await dataService.getEmployees();if(afterDeactivate.rows.some(employee=>employee.id===saved.id))throw new Error('El empleado temporal continúa activo.');const response=await fetch('data/employees.xlsx',{cache:'no-store'});if(!response.ok)throw new Error(`No se pudo leer employees.xlsx: HTTP ${response.status}`);const file=new File([await response.blob()],'employees.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),parsed=await readEmployeeDatabase(file),upload=await dataService.importEmployeeDatabase(file,parsed);if(!upload?.ok)throw new Error(upload?.error||'La carga del archivo fuente quedó pendiente.');const completed={phase:'complete',completedAt:new Date().toISOString(),authenticated:auth.authenticated,email:auth.email,plant:auth.plantCode,role:auth.role,employeesFromSupabase:saved.initialEmployees,created:true,edited:true,persistedAfterReload:true,deactivated:true,filters,sourceFileUploaded:true,sourceVersion:upload.version,imported:upload.imported,skills:upload.skills,tempEmployeeId:saved.id,tempEmployeeNumber:saved.employeeNumber};localStorage.setItem(SUPABASE_ACTIVATION_KEY,JSON.stringify(completed));showActivationResult(completed);toast('Pruebas de activación Supabase completadas')}catch(error){showActivationResult(error.message,true)}finally{button.disabled=false}}
async function initSupabaseAuth(){
  const status=$('#supabaseStatus'),dot=$('#supabaseDot'),signIn=$('#supabaseSignIn'),signOut=$('#supabaseSignOut'),email=$('#supabaseEmail'),password=$('#supabasePassword');
  if(!status)return;
  const{button}=activationControls();
  const paint=async()=>{
    const auth=await dataService.getAuthState?.()||{configured:false,authenticated:false},activation=JSON.parse(localStorage.getItem(SUPABASE_ACTIVATION_KEY)||'null');
    status.textContent=!auth.configured?'No configurado':auth.authenticated?`Sesión permanente activa · ${auth.email} · ${auth.plantCode||'sin planta'} · ${auth.role||'sin rol'}`:'Configurado · inicia sesión una sola vez';
    dot.className=`status-dot ${auth.authenticated?'ok':'neutral'}`;
    email.closest('label').hidden=auth.authenticated;
    password.closest('label').hidden=auth.authenticated;
    signIn.hidden=auth.authenticated;
    signOut.hidden=!auth.authenticated;
    signIn.disabled=!auth.configured;
    signOut.disabled=!auth.authenticated;
    button.disabled=!auth.authenticated||activation?.phase==='complete';
  };
  signIn.onclick=async()=>{signIn.disabled=true;try{await dataService.signIn(email.value,password.value);password.value='';await paint();await fetchActiveResource('employees');toast('Sesión permanente de Supabase iniciada')}catch(error){toast(error.message,true)}finally{signIn.disabled=false}};
  signOut.onclick=async()=>{try{await dataService.signOut();await paint();await fetchActiveResource('employees');toast('Sesión de Supabase cerrada; se usa el respaldo configurado')}catch(error){toast(error.message,true)}};
  button.onclick=startSupabaseActivationTest;
  const previous=JSON.parse(localStorage.getItem(SUPABASE_ACTIVATION_KEY)||'null');
  if(previous?.phase==='complete')showActivationResult(previous);
  const subscription=dataService.onAuthStateChange?.(()=>setTimeout(async()=>{try{await paint();await initProductionPlanRealtime()}catch(error){toast(error.message,true)}},0));
  if(subscription)window.addEventListener('pagehide',()=>subscription.unsubscribe(),{once:true});
  const autoEmail=globalThis.__APP_ENV__?.AUTOLOGIN_EMAIL,autoPassword=globalThis.__APP_ENV__?.AUTOLOGIN_PASSWORD;
  if(autoEmail&&autoPassword){
    const auth=await dataService.getAuthState?.();
    if(auth?.configured&&!auth.authenticated){
      try{await dataService.signIn(autoEmail,autoPassword)}catch(error){console.warn('Inicio de sesión automático falló:',error)}
    }
  }
  await paint();
}

function restoreEvidencePreviews(form){form?.querySelectorAll('.evidence-control').forEach(control=>{const input=control.querySelector('input[type=hidden]'),status=control.querySelector('[data-evidence-status]');try{const evidence=JSON.parse(input.value);paintEvidence(control,evidence?.kind==='evidence'?evidence:null);if(status)status.textContent=evidence?.kind==='evidence'?'Foto cargada en el reporte. Puedes cambiarla desde cámara o galería.':'La imagen se comprime y se guarda como borrador local al seleccionarla.'}catch{paintEvidence(control,null);if(status)status.textContent='La imagen se comprime y se guarda como borrador local al seleccionarla.'}})}
document.addEventListener('click',event=>{if(event.target.closest?.('.history-edit'))setTimeout(()=>restoreEvidencePreviews($('.generator-form[data-type="material"]')))})
document.addEventListener('reset',event=>{if(!event.target.matches?.('.generator-form[data-type="material"]'))return;setTimeout(()=>restoreEvidencePreviews(event.target))})

function ensureEmployeeDialog(){let dialog=$('#employeeDialog');if(dialog)return dialog;dialog=document.createElement('div');dialog.id='employeeDialog';dialog.className='employee-modal';dialog.hidden=true;dialog.innerHTML=`<div class="employee-dialog"><button class="employee-dialog-close" type="button" aria-label="Cerrar">×</button><h2>Agregar empleado</h2><p>El empleado quedará disponible en todos los dispositivos y en las firmas de su departamento.</p><form id="employeeCreateForm"><div class="employee-form-grid"><label>Número de empleado<input name="employeeNumber" required autocomplete="off"></label><label>Nombre completo<input name="fullName" required autocomplete="off"></label><label>Departamento<select name="department" required><option value="">Seleccionar…</option><option>QM</option><option>PFA</option><option>EFM</option><option>SAP</option><option>NPI</option><option>PE</option><option>WH</option></select></label><label>Turno<input name="shift" autocomplete="off" placeholder="Ej. 01A"></label><label>Puesto<input name="position" autocomplete="off"></label><label>Línea<input name="line" autocomplete="off"></label></div><div class="employee-form-status" hidden></div><div class="employee-form-actions"><button class="btn btn-light employee-cancel" type="button">Cancelar</button><button class="btn btn-primary" type="submit">Guardar empleado</button></div></form></div>`;document.body.appendChild(dialog);const close=()=>{dialog.hidden=true;dialog.querySelector('.employee-form-status').hidden=true};dialog.querySelector('.employee-dialog-close').onclick=close;dialog.querySelector('.employee-cancel').onclick=close;dialog.onclick=event=>{if(event.target===dialog)close()};const form=dialog.querySelector('form');form.onsubmit=async event=>{event.preventDefault();const submit=form.querySelector('[type=submit]'),status=form.querySelector('.employee-form-status'),values=Object.fromEntries(new FormData(form));submit.disabled=true;status.hidden=false;status.className='employee-form-status';status.textContent='Guardando en Supabase…';try{if(!dataService.createEmployee)throw new Error('La base de empleados de Supabase no está configurada.');const auth=await dataService.getAuthState?.();if(!auth?.authenticated)throw new Error('Inicia sesión en Supabase antes de agregar empleados.');if(!['admin','editor'].includes(auth.role))throw new Error('Tu cuenta necesita permiso de administrador o editor.');const department=String(values.department||'').trim().toUpperCase(),created=await dataService.createEmployee({...values,employeeNumber:String(values.employeeNumber||'').trim(),fullName:String(values.fullName||'').trim().toUpperCase(),department,area:department});await fetchActiveResource('employees');form.reset();dialog.hidden=true;toast(created.pendingSync?'Empleado guardado; se sincronizará al recuperar conexión':'Empleado agregado a Supabase')}catch(error){status.className='employee-form-status error';status.textContent=error.message}finally{submit.disabled=false}};return dialog}
function initEmployeeManager(){const actions=$('#employeesView .section-heading .top-actions');if(!actions||$('#addEmployee'))return;const button=document.createElement('button');button.id='addEmployee';button.className='btn btn-primary';button.type='button';button.textContent='Agregar empleado';button.onclick=()=>{const dialog=ensureEmployeeDialog();dialog.hidden=false;dialog.querySelector('[name=employeeNumber]').focus()};actions.insertBefore(button,actions.firstChild)}
document.addEventListener('DOMContentLoaded',initEmployeeManager)

document.addEventListener('DOMContentLoaded',async()=>{
  const params=new URLSearchParams(location.search),signatureToken=params.get('sign');
  if(signatureToken){await renderRemoteSignature(signatureToken,params.get('api'));return}
  injectEmployeeStyles();
  $('#today').textContent=new Intl.DateTimeFormat('es-MX',{dateStyle:'long'}).format(new Date());
  initNavigation();
  initImports();
  initPersistentResourceHandlers();
  initSettings();
  renderForms();
  initMaterialPlanAutofill();
  const authReady=initSupabaseAuth().catch(error=>toast(error.message,true));
  initOfflineSupport();
  initLongSessionRefresh();
  const cachedReady=paintCachedStartupData().catch(error=>console.warn('No se pudo pintar cache local:',error));
  await authReady;
  const startupTasks=[
    initProductionPlanRealtime(),
    loadNpiEmployees(),
    refreshActiveResources().then(()=>{lastLiveRefreshAt=Date.now()}),
    loadTemplates(),
    updateStats()
  ];
  await cachedReady;
  const results=await Promise.allSettled(startupTasks);
  results.filter(result=>result.status==='rejected').forEach(result=>toast(result.reason?.message||String(result.reason),true));
  await resumeSupabaseActivationTest();
  updateDocumentDashboard();
  if(state.plan.length)renderTable('plan',state.plan);
});
