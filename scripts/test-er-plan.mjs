import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadErProductionPlan } from '../heydi/production-plan.js';

const emptyApi=async()=>new Response(JSON.stringify({ok:true,rows:[]}),{headers:{'Content-Type':'application/json'}});

test('ER reads the updated active browser workbook before the packaged 372-row backup',async()=>{
  const file=new File(['updated workbook'],'Plan actualizado.xlsx');
  const rows=[{rolling:'NEW1'},{rolling:'NEW2'}];
  let parsed;
  const result=await loadErProductionPlan({
    service:{getProductionPlanRows:async()=>({rows:[],source:'neon-r2'}),getActiveProductionPlan:async()=>({file,metadata:{fileId:'uploaded-file',fileName:file.name,version:4}})},
    readPlan:async input=>{parsed=input;return {rows};},
    fetchPlan:async()=>{throw Error('Packaged fallback must not replace the updated plan');}
  });
  assert.equal(parsed,file);assert.equal(result.rows,rows);assert.equal(result.source,'archivo-activo');
  assert(result.notice.includes('Plan actualizado.xlsx'));assert.equal(result.metadata.version,4);
});

test('ER uses the same shared provider as Production Plan and forces a fresh read',async()=>{
  let options;
  const rows=[{rolling:'SHARED1'}];
  const result=await loadErProductionPlan({
    service:{getProductionPlanRows:async input=>{options=input;return {rows,source:'supabase',metadata:{fileName:'Shared.xlsx'}};},getActiveProductionPlan:()=>{throw Error('Do not load old local data');}},
    fetchPlan:()=>{throw Error('Do not switch providers when the shared plan is available');}
  });
  assert.deepEqual(options,{force:true});assert.equal(result.rows,rows);assert.equal(result.source,'supabase');
});

test('Neon remains available when the configured shared provider has no session',async()=>{
  const result=await loadErProductionPlan({service:{getProductionPlanRows:async()=>null},fetchPlan:async()=>new Response(JSON.stringify({ok:true,rows:[{rolling:'NEON1'}]}))});
  assert.equal(result.source,'Neon');assert.equal(result.rows[0].rolling,'NEON1');
});

test('the original bundled workbook is explicitly identified as a backup',async()=>{
  const result=await loadErProductionPlan({
    service:{getProductionPlanRows:async()=>({rows:[],source:'neon-r2'}),getActiveProductionPlan:async()=>({file:new File(['old'],'production-plan.xlsx'),metadata:{fileId:'development-productionPlan-v1'}})},
    fetchPlan:emptyApi,readPlan:async()=>({rows:[{rolling:'OLD'}]})
  });
  assert.equal(result.source,'respaldo');assert(result.notice.includes('respaldo incluido'));
});

test('an unavailable shared plan does not hide an uploaded browser plan',async()=>{
  const result=await loadErProductionPlan({
    service:{getProductionPlanRows:async()=>{throw Error('Session expired');},getActiveProductionPlan:async()=>({file:new File(['new'],'New.xlsx'),metadata:{fileId:'uploaded'}})},
    fetchPlan:emptyApi,readPlan:async()=>({rows:[{rolling:'UPDATED'}]})
  });
  assert.equal(result.rows[0].rolling,'UPDATED');assert.equal(result.source,'archivo-activo');
});
