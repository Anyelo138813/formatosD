import { readProductionPlan } from '../formatos/js/excel-reader.js';
import { createDataService } from '../formatos/js/database.js?v=44';

export async function loadErProductionPlan({service=createDataService(),fetchPlan=fetch,readPlan=readProductionPlan}={}){
  let notice='';
  let shared;
  try{
    shared=await service.getProductionPlanRows?.({force:true});
    if(shared?.rows?.length)return {rows:shared.rows,source:shared.source,metadata:shared.metadata,notice:shared.metadata?.fileName?`Plan activo: ${shared.metadata.fileName}.`:''};
  }catch(error){notice=`No se pudo consultar el plan compartido (${error.message}).`;}
  try{
    if(shared?.source==='neon-r2')throw new Error('No hay un plan compartido activo.');
    const response=await fetchPlan('/api/production-plan/rows',{credentials:'same-origin',cache:'no-store'});
    const result=await response.json().catch(()=>({ok:false,message:`HTTP ${response.status}`}));
    if(!response.ok||result.ok===false)throw new Error(result.message||`HTTP ${response.status}`);
    if(result.rows?.length)return {rows:result.rows,source:'Neon',notice:''};
    notice='No hay un plan compartido activo.';
  }catch(error){
    notice=error.message;
  }
  // Production Plan uploads can be active in this browser before publication.
  // Read that same file rather than jumping directly to the packaged workbook.
  try{
    const active=await service.getActiveProductionPlan?.();
    if(active?.file){
      const parsed=await readPlan(active.file);
      if(parsed.rows?.length){
        const bundled=String(active.metadata?.fileId||'').startsWith('development-productionPlan-');
        return {rows:parsed.rows,source:bundled?'respaldo':'archivo-activo',metadata:active.metadata,notice:bundled?`${notice} Se muestra el archivo de respaldo incluido.`:`Plan actualizado de este navegador: ${active.metadata?.fileName||active.file.name}.`};
      }
    }
  }catch(error){notice+=` No se pudo leer el archivo activo (${error.message}).`;}
  const response=await fetchPlan(new URL('../formatos/data/production-plan.xlsx',import.meta.url),{cache:'no-store'});
  if(!response.ok)throw new Error(`${notice} No se pudo cargar el respaldo: HTTP ${response.status}.`);
  const file=new File([await response.blob()],'production-plan.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const parsed=await readPlan(file);
  return {rows:parsed.rows||[],source:'respaldo',notice:`${notice} Se muestra el archivo de respaldo incluido.`};
}

export function watchErProductionPlan(refresh){
  let timer,lastCheck=0;
  const schedule=(force=false)=>{
    if(!force&&Date.now()-lastCheck<30000)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{lastCheck=Date.now();Promise.resolve(refresh()).catch(()=>{});},200);
  };
  window.addEventListener('storage',event=>{if(event.key==='npi_production_plan_updated_v1')schedule(true);});
  document.addEventListener('production-plan-updated',()=>schedule(true));
  window.addEventListener('focus',()=>schedule());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});
}
