const titles={
  dashboard:['Dashboard','Vista general unificada de Formatos Digitales y AOI Misjusdment'],
  formatos:['Formatos Digitales','Modulo original de formatos, plan, empleados e historial'],
  misjusdment:['AOI Misjusdment','Modulo original de reportes AOI, checklist e historiales'],
  er:['ER','New Model Sample VS Production sample Check List Evaluation'],
  grabado:['Grabado de serie automático','Recepción TCP, lecturas y estado de las estaciones']
};

const $=selector=>document.querySelector(selector);
const $$=selector=>[...document.querySelectorAll(selector)];
const pendingActions={formatos:null,misjusdment:null,er:null};
const MENU_COLLAPSED_KEY='hub_menu_collapsed_v1';
const FORMATOS_SECTIONS=new Set(['material','generated','plan','employees','settings']);
const AOI_SECTIONS=new Set(['dashboard','aoiCodes','aoiTemplates','templateCoverage','productionSchedule','visualReportGenerator','misjudgmentEntry','okChecklist','refreshChange','templateRecord','machineIssues','checklistReports','changeReports','templateReports','machineIssueReports']);
const ER_SECTIONS=new Set(['Engineering Report','engineeringReports','annex1Capture','Annex2 Comparison Similar Model','Trial Sets Control','annex1Generated']);
const HUB_LOAD_ID=Date.now().toString(36);
let applyingRoute=false;

function frameSrc(src){
  const url=new URL(src,location.href);
  url.searchParams.set('_hubv',HUB_LOAD_ID);
  return `${url.pathname}${url.search}${url.hash}`;
}

function mountFormatosFrame(target='app'){
  const frame=$('#formatosFrame'),host=$(target==='dashboard'?'#formatosDashboardHost':'#formatosAppHost');
  if(frame&&host&&frame.parentElement!==host)host.appendChild(frame);
  return frame;
}

function updateRoute(view,section='',replace=false){
  if(applyingRoute)return;
  const url=new URL(location.href);
  if(view==='dashboard'){
    url.searchParams.set('view','dashboard');
    url.searchParams.delete('section');
  }else{
    url.searchParams.set('view',view==='misjusdment'?'aoi':view);
    if(section)url.searchParams.set('section',section);
    else url.searchParams.delete('section');
  }
  history[replace?'replaceState':'pushState']({},'',`${url.pathname}${url.search}${url.hash}`);
}

function routeFromUrl(){
  const params=new URLSearchParams(location.search);
  const rawView=(params.get('view')||'dashboard').toLowerCase();
  const section=params.get('section')||'';
  if(rawView==='formatos')return{view:'formatos',section:FORMATOS_SECTIONS.has(section)?section:'material'};
  if(rawView==='aoi'||rawView==='misjusdment'||rawView==='misjudgment')return{view:'misjusdment',section:AOI_SECTIONS.has(section)?section:'aoiCodes'};
  if(rawView==='er')return{view:'er',section:ER_SECTIONS.has(section)?section:'Engineering Report'};
  if(rawView==='grabado'||rawView==='grabado-serie')return{view:'grabado',section:''};
  return{view:'dashboard',section:''};
}

function applyRoute(replace=false){
  const route=routeFromUrl();
  applyingRoute=true;
  try{
    if(route.view==='formatos')openFormatos(route.section);
    else if(route.view==='misjusdment')openAoi(route.section);
    else if(route.view==='er')openEr(route.section);
    else navigate('dashboard');
  }finally{
    applyingRoute=false;
  }
  updateRoute(route.view,route.section,replace);
}

function loadFrame(view){
  const frame=view==='formatos'?mountFormatosFrame('app'):$(`#${view}Frame`);
  if(!frame)return;
  setFramePreparing(frame);
  if(frame.src==='about:blank'){
    frame.src=view==='grabado'?frame.dataset.src:frameSrc(frame.dataset.src);
  }
}

function navigate(view){
  if(view==='formatos'||view==='misjusdment'||view==='er'||view==='grabado')loadFrame(view);
  $$('.hub-view').forEach(section=>section.classList.toggle('active',section.id===`${view}View`));
  $$('.hub-nav').forEach(button=>button.classList.toggle('active',button.dataset.view===view));
  $$('.hub-nav-parent').forEach(button=>button.classList.toggle('open',button.dataset.view===view));
  $$('.hub-submenu').forEach(menu=>menu.classList.toggle('open',menu.id===$(`[data-view="${view}"]`)?.dataset.toggleGroup));
  $$('.hub-nav-parent').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.view===view)));
  $('#viewPicker').value=view;
  $('#viewTitle').textContent=titles[view][0];
  $('#viewSubtitle').textContent=titles[view][1];
  document.body.classList.toggle('on-dashboard',view==='dashboard');
  $('#hubMenu').classList.remove('open');
  if(view==='dashboard')refreshUnifiedDashboard();
  if(view==='dashboard')updateRoute('dashboard');
  if(view==='er')updateRoute('er');
  if(view==='grabado')updateRoute('grabado');
}

function setActiveSubmenu(selector,value){
  $$('.hub-submenu button').forEach(button=>button.classList.remove('active'));
  const button=$(`${selector}="${value}"]`);
  if(button)button.classList.add('active');
}

function toggleSubmenu(parent){
  const menu=$(`#${parent.dataset.toggleGroup}`);
  if(!menu)return;
  const isOpen=menu.classList.toggle('open');
  parent.classList.toggle('open',isOpen);
  parent.setAttribute('aria-expanded',String(isOpen));
}

function toggleParentMenu(parent){
  const menu=$(`#${parent.dataset.toggleGroup}`);
  if(!menu)return;
  $$('.hub-nav-parent').forEach(button=>{
    if(button!==parent){
      button.classList.remove('open');
      button.setAttribute('aria-expanded','false');
    }
  });
  $$('.hub-submenu').forEach(submenu=>{
    if(submenu!==menu)submenu.classList.remove('open');
  });
  toggleSubmenu(parent);
}

function injectFrameStyles(frame,kind){
  const doc=frame.contentDocument;
  if(!doc)return false;
  doc.getElementById('hubDashboardEmbedStyles')?.remove();
  if(!doc.getElementById('hubEmbedStyles')){
    const style=doc.createElement('style');
    style.id='hubEmbedStyles';
    style.textContent=kind==='formatos'
      ? '.sidebar{display:none!important}.main{margin-left:0!important;width:100%!important}.menu-toggle{display:none!important}.topbar{left:0!important}.content{max-width:none!important}'
      : kind==='misjusdment'
        ? '.workspace-sidebar,.workspace-overlay,.menu-toggle{display:none!important}.main.app-shell{max-width:none!important}.main{max-width:none!important}.app-content{width:100%!important}header{position:sticky!important;top:0!important}'
        : 'body{background:#f3f6f8!important}.er-shell{width:100%!important;max-width:none!important;padding:0!important}';
    doc.head.appendChild(style);
  }
  if(kind==='formatos'){
    doc.querySelectorAll('.sidebar,.topbar,.menu-toggle').forEach(element=>element.style.setProperty('display','none','important'));
    const main=doc.querySelector('.main');
    if(main){
      main.style.setProperty('margin-left','0','important');
      main.style.setProperty('width','100%','important');
    }
    const content=doc.querySelector('.content');
    if(content){
      content.style.setProperty('max-width','none','important');
      content.style.setProperty('padding','18px','important');
    }
  }else if(kind==='misjusdment'){
    doc.querySelectorAll('.workspace-sidebar,.workspace-overlay,.menu-toggle,header').forEach(element=>element.style.setProperty('display','none','important'));
    doc.querySelectorAll('.main,.main.app-shell').forEach(element=>{
      element.style.setProperty('max-width','none','important');
      element.style.setProperty('width','100%','important');
      element.style.setProperty('padding','18px','important');
    });
    doc.querySelectorAll('.app-content').forEach(element=>element.style.setProperty('width','100%','important'));
  }
  doc.body.classList.add('hub-embedded');
  setFramePreparing(frame,false);
  return true;
}

function setFramePreparing(frame,preparing=true){
  frame?.closest('.app-frame-view')?.classList.toggle('preparing',preparing);
  if(frame)frame.style.visibility=preparing?'hidden':'visible';
}

window.addEventListener('message',event=>{
  const erFrame=document.getElementById('erFrame');
  if(event.source!==erFrame?.contentWindow)return;
  if(event.data?.type!=='er:height')return;
  const view=document.getElementById('erView');
  const minHeight=Math.max(720,window.innerHeight-88);
  const height=Math.max(minHeight,Number(event.data.height)||0);
  if(view)view.style.height=`${height}px`;
  erFrame.style.height=`${height}px`;
});

function setDashboardFramePreparing(frame,preparing=true){
  frame?.closest('.live-dashboard-frame')?.classList.toggle('preparing',preparing);
  if(frame)frame.style.visibility=preparing?'hidden':'visible';
}

function injectDashboardFrameStyles(frame,kind){
  const doc=frame.contentDocument;
  if(!doc)return false;
  doc.getElementById('hubEmbedStyles')?.remove();
  if(!doc.getElementById('hubDashboardEmbedStyles')){
    const style=doc.createElement('style');
    style.id='hubDashboardEmbedStyles';
    style.textContent=kind==='formatos'
      ? 'body{background:#fff!important}.sidebar,.topbar{display:none!important}.main{margin-left:0!important;width:100%!important}.content{max-width:none!important;padding:18px!important}.view{display:none!important}#dashboardView{display:block!important}.panel{box-shadow:none!important}.stats{margin-top:0!important}.document-control-card{display:block!important}'
      : 'body{background:#fff!important}.workspace-sidebar,.workspace-overlay,.menu-toggle{display:none!important}header{display:none!important}.main,.main.app-shell{max-width:none!important;padding:18px!important}.app-content{width:100%!important}.card{box-shadow:none!important}.kpi-grid{margin-top:0!important}';
    doc.head.appendChild(style);
  }
  setDashboardFramePreparing(frame,false);
  return true;
}

function withFrame(kind,callback){
  const frame=$(`#${kind}Frame`);
  pendingActions[kind]=callback;
  loadFrame(kind);
  navigate(kind);
  if(frame?.contentDocument?.readyState==='complete')runPendingFrameAction(kind);
  setTimeout(()=>runPendingFrameAction(kind),300);
  setTimeout(()=>runPendingFrameAction(kind),1000);
  setTimeout(()=>runPendingFrameAction(kind),2500);
}

function runPendingFrameAction(kind){
  const frame=$(`#${kind}Frame`);
  if(!frame?.contentWindow||!pendingActions[kind])return;
  const doc=frame.contentDocument;
  if(!doc||doc.location.href==='about:blank')return;
  try{
    if(!injectFrameStyles(frame,kind))return;
    pendingActions[kind](frame.contentWindow,frame.contentDocument);
    pendingActions[kind]=null;
  }catch(error){
    console.warn(`No se pudo controlar ${kind}:`,error);
  }
}

function formatosViewIsActive(doc,view){
  return doc.querySelector(`#${view}View`)?.classList.contains('active')||false;
}

function openFormatos(view){
  setActiveSubmenu('[data-formatos-view',view);
  updateRoute('formatos',view);
  withFrame('formatos',(win,doc)=>{
    let attempts=0;
    const run=()=>{
      attempts+=1;
      doc.getElementById('hubDashboardEmbedStyles')?.remove();
      if(win.hubOpenFormatosView?.(view)||win.hubOpenFormatosAction?.('view',view)||win.hubOpenFormatosAction?.(view)){}
      else doc.querySelector(`.nav-item[data-view="${view}"]`)?.click();
      if(!formatosViewIsActive(doc,view)&&attempts<10)setTimeout(run,250);
    };
    run();
  });
}

function openFormatosAction(action,value){
  const viewMap={material:'material',plan:'plan',generated:'generated',edit:'material',start:'material'};
  setActiveSubmenu('[data-formatos-view',viewMap[action]||'material');
  updateRoute('formatos',viewMap[action]||'material');
  withFrame('formatos',(win,doc)=>{
    let attempts=0;
    const run=()=>{
      attempts+=1;
      if(win.hubOpenFormatosAction?.(action,value))return;
      if(attempts<8)setTimeout(run,250);
      else if(action==='material'||action==='plan'||action==='generated'){
        doc.querySelector(`.nav-item[data-view="${action}"]`)?.click();
      }
    };
    run();
  });
}

function bindFormatosDashboardActions(frame){
  const doc=frame.contentDocument;
  if(!doc||doc.__hubDashboardActionsBound)return;
  doc.__hubDashboardActionsBound=true;
  doc.addEventListener('click',event=>{
    const edit=event.target.closest?.('[data-edit-pending-return]');
    const start=event.target.closest?.('[data-start-record]');
    const go=event.target.closest?.('[data-go]');
    if(!edit&&!start&&!go)return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if(edit)openFormatosAction('edit',edit.dataset.editPendingReturn);
    else if(start)openFormatosAction('start',start.dataset.startRecord);
    else openFormatosAction(go.dataset.go);
  },true);
}

function openAoi(action){
  setActiveSubmenu('[data-aoi-action',action);
  updateRoute('misjusdment',action);
  withFrame('misjusdment',(win,doc)=>{
    const fakeButton=doc.createElement('button');
    const actions={
      dashboard:()=>win.openWorkspaceSection?.('dashboardPage',null,fakeButton),
      reportsDashboard:()=>win.openWorkspaceSection?.('reportesPage','reportesDashboard',fakeButton),
      aoiCodes:()=>{win.openWorkspaceSection?.('toolsPage',null,fakeButton);win.showToolsTab?.('aoiCodesTool')},
      aoiTemplates:()=>{win.openWorkspaceSection?.('toolsPage',null,fakeButton);win.showToolsTab?.('aoiTemplatesTool')},
      templateCoverage:()=>{win.openWorkspaceSection?.('toolsPage',null,fakeButton);win.showToolsTab?.('templateCoverageTool')},
      productionSchedule:()=>{win.openWorkspaceSection?.('toolsPage',null,fakeButton);win.showToolsTab?.('productionScheduleTool')},
      visualReportGenerator:()=>{win.openWorkspaceSection?.('toolsPage',null,fakeButton);win.showToolsTab?.('visualReportGeneratorTool')},
      misjudgmentEntry:()=>win.openMisjudgmentEntrySection?.(fakeButton),
      okChecklist:()=>win.openWorkspaceSection?.('reportesPage','checklistReport',fakeButton),
      refreshChange:()=>win.openWorkspaceSection?.('reportesPage','cambiosReport',fakeButton),
      templateRecord:()=>win.openWorkspaceSection?.('reportesPage','templatesReport',fakeButton),
      machineIssues:()=>win.openWorkspaceSection?.('reportesPage','machineIssueReport',fakeButton),
      checklistReports:()=>win.openWorkspaceSection?.('reportesPage','checklistReports',fakeButton),
      changeReports:()=>win.openWorkspaceSection?.('reportesPage','changeReports',fakeButton),
      templateReports:()=>win.openReportCenterType?.('templates',fakeButton),
      machineIssueReports:()=>win.openWorkspaceSection?.('reportesPage','machineIssueReports',fakeButton)
    };
    actions[action]?.();
    win.toggleWorkspaceMenu?.(false);
  });
}

function openEr(action='Engineering Report'){
  setActiveSubmenu('[data-er-action',action);
  updateRoute('er',action);
  withFrame('er',(win)=>{
    win.hubOpenErSection?.(action);
    win.scrollTo?.(0,0);
  });
}

function setMenuCollapsed(collapsed){
  document.body.classList.toggle('menu-collapsed',collapsed);
  localStorage.setItem(MENU_COLLAPSED_KEY,collapsed?'1':'0');
  $('#collapseMenu').setAttribute('aria-label',collapsed?'Expandir menu':'Minimizar menu');
  $('#collapseMenu').title=collapsed?'Expandir menu':'Minimizar menu';
}

function valueFrom(doc,id,fallback='--'){
  return doc.getElementById(id)?.textContent?.trim()||fallback;
}

function refreshFormatosSummary(){
  const frame=mountFormatosFrame('dashboard');
  if(frame.src==='about:blank'){setDashboardFramePreparing(frame);frame.src=frameSrc(frame.dataset.src);}
  const paint=()=>{
    const doc=frame.contentDocument;
    if(!$('#dashboardView')?.classList.contains('active')||frame.parentElement!==$('#formatosDashboardHost'))return false;
    if(!doc||doc.location.href==='about:blank')return false;
    injectDashboardFrameStyles(frame,'formatos');
    bindFormatosDashboardActions(frame);
    $('#formatosDashboardMeta').textContent='';
    return true;
  };
  if(!paint())$('#formatosDashboardMeta').textContent='';
  setTimeout(paint,1200);
  setTimeout(paint,3200);
}

function refreshUnifiedDashboard(){
  $('#viewSubtitle').textContent=`Vista general unificada de Formatos Digitales y AOI Misjusdment · Actualizado ${new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short'}).format(new Date())}`;
  loadAoiDashboardGraph();
  loadAoiReportsDashboard();
  refreshFormatosSummary();
  refreshAoiSummary();
}

function loadAoiDashboardGraph(){
  const frame=$('#dashboardAoiFrame');
  if(frame.src==='about:blank'){setDashboardFramePreparing(frame);frame.src=frameSrc(frame.dataset.src);}
  const paint=()=>{
    const doc=frame.contentDocument,win=frame.contentWindow;
    if(!doc||doc.location.href==='about:blank')return false;
    injectDashboardFrameStyles(frame,'misjusdment');
    try{
      const fakeButton=doc.createElement('button');
      win.openWorkspaceSection?.('dashboardPage',null,fakeButton);
      win.toggleWorkspaceMenu?.(false);
    }catch(error){
      console.warn('No se pudo preparar la grafica AOI:',error);
    }
    return true;
  };
  setTimeout(paint,500);
  setTimeout(paint,1800);
}

function loadAoiReportsDashboard(){
  const frame=$('#dashboardAoiReportsFrame');
  if(frame.src==='about:blank'){setDashboardFramePreparing(frame);frame.src=frameSrc(frame.dataset.src);}
  const paint=()=>{
    const doc=frame.contentDocument,win=frame.contentWindow;
    if(!doc||doc.location.href==='about:blank')return false;
    injectDashboardFrameStyles(frame,'misjusdment');
    try{
      const fakeButton=doc.createElement('button');
      win.openWorkspaceSection?.('reportesPage','reportesDashboard',fakeButton);
      win.toggleWorkspaceMenu?.(false);
      $('#aoiReportsDashboardMeta').textContent='';
    }catch(error){
      $('#aoiReportsDashboardMeta').textContent='';
      console.warn('No se pudo preparar el dashboard de reportes AOI:',error);
    }
    return true;
  };
  setTimeout(paint,500);
  setTimeout(paint,1800);
}

async function refreshAoiSummary(){
  const meta=$('#aoiDashboardMeta');
  try{
    const response=await fetch('/api/misjudgments/dashboard?period_type=daily',{cache:'no-store',headers:{Accept:'application/json'}});
    const result=await response.json();
    if(!response.ok||!result.ok)throw new Error(result.message||'AOI no disponible');
    const all=result.lines?.ALL;
    meta.textContent='';
  }catch(error){
    meta.textContent='Configura las variables de Misjusdment en este proyecto para activar el dashboard.';
  }
}

document.addEventListener('DOMContentLoaded',()=>{
  document.body.classList.add('on-dashboard');
  setMenuCollapsed(localStorage.getItem(MENU_COLLAPSED_KEY)==='1');
  $('.hub-nav[data-view="dashboard"]').addEventListener('click',()=>navigate('dashboard'));
  $('.hub-nav[data-view="grabado"]').addEventListener('click',()=>navigate('grabado'));
  $('.hub-nav[data-view="formatos"]').addEventListener('click',event=>{event.preventDefault();toggleParentMenu(event.currentTarget)});
  $('.hub-nav[data-view="misjusdment"]').addEventListener('click',event=>{event.preventDefault();toggleParentMenu(event.currentTarget)});
  $('.hub-nav[data-view="er"]').addEventListener('click',event=>{event.preventDefault();toggleParentMenu(event.currentTarget)});
  $$('.hub-nav-parent b').forEach(arrow=>arrow.addEventListener('click',event=>{
    event.preventDefault();
    event.stopPropagation();
    toggleSubmenu(arrow.closest('.hub-nav-parent'));
  }));
  $$('[data-formatos-view]').forEach(control=>control.addEventListener('click',event=>{event.stopPropagation();openFormatos(control.dataset.formatosView)}));
  $$('[data-aoi-action]').forEach(control=>control.addEventListener('click',event=>{event.stopPropagation();openAoi(control.dataset.aoiAction)}));
  $$('[data-er-action]').forEach(control=>control.addEventListener('click',event=>{event.stopPropagation();openEr(control.dataset.erAction)}));
  ['formatos','misjusdment','er'].forEach(kind=>{
    const frame=$(`#${kind}Frame`);
    frame.addEventListener('load',()=>{
      if(kind==='formatos'&&$('#dashboardView').classList.contains('active')){
        injectDashboardFrameStyles(frame,'formatos');
        bindFormatosDashboardActions(frame);
        setDashboardFramePreparing(frame,false);
        return;
      }
      injectFrameStyles(frame,kind);
      runPendingFrameAction(kind);
    });
  });
  $('#grabadoFrame').addEventListener('load',()=>setFramePreparing($('#grabadoFrame'),false));
  $('#dashboardAoiFrame').addEventListener('load',loadAoiDashboardGraph);
  $('#dashboardAoiReportsFrame').addEventListener('load',loadAoiReportsDashboard);
  $('#viewPicker').addEventListener('change',event=>{
    if(event.target.value==='formatos')openFormatos('material');
    else if(event.target.value==='misjusdment')openAoi('aoiCodes');
    else if(event.target.value==='er')openEr();
    else if(event.target.value==='grabado')navigate('grabado');
    else navigate('dashboard');
  });
  $('#menuToggle').addEventListener('click',()=>$('#hubMenu').classList.toggle('open'));
  $('#collapseMenu').addEventListener('click',()=>setMenuCollapsed(!document.body.classList.contains('menu-collapsed')));
  $('#refreshDashboard').addEventListener('click',refreshUnifiedDashboard);
  $$('[data-scroll-target]').forEach(button=>button.addEventListener('click',()=>{
    document.getElementById(button.dataset.scrollTarget)?.scrollIntoView({behavior:'smooth',block:'start'});
  }));
  window.addEventListener('popstate',()=>applyRoute(true));
  applyRoute(true);
});
