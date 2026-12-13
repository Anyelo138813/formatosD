import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validatedRead,readAllPages,materialSummaryValues} from '../js/validated-cache.js';

function fixture(){
  const store=new Map();let loads=0,stamp=[{id:'one',updated_at:'1'}],clock=0;
  const options={key:'project:user:plant:plan',revision:async()=>stamp,load:async()=>({rows:[{version:++loads}]}),read:async key=>store.get(key),write:async(key,value)=>store.set(key,structuredClone(value)),now:()=>clock,maxAge:100};
  return{options,store,get loads(){return loads},set stamp(value){stamp=value},set clock(value){clock=value}};
}
test('repeated reads validate but do not download full datasets',async()=>{
  const f=fixture();const first=await validatedRead(f.options);
  assert.deepEqual(await validatedRead(f.options),first);assert.equal(f.loads,1);
});
test('edits, deletions, forced refresh, and expiry fetch fresh data',async()=>{
  const f=fixture();await validatedRead(f.options);
  f.stamp=[{id:'one',updated_at:'2'}];await validatedRead(f.options);assert.equal(f.loads,2);
  f.stamp=[];await validatedRead(f.options);assert.equal(f.loads,3);
  await validatedRead({...f.options,force:true});assert.equal(f.loads,4);
  f.clock=101;await validatedRead(f.options);assert.equal(f.loads,5);
});
test('cache keys isolate users and plants',async()=>{
  const f=fixture();await validatedRead(f.options);
  await validatedRead({...f.options,key:'project:other-user:plant:plan'});
  await validatedRead({...f.options,key:'project:user:other-plant:plan'});
  assert.equal(f.loads,3);
});
test('storage failures never prevent a successful online load',async()=>{
  const f=fixture();const fail=async()=>{throw Error('Quota exceeded')};
  assert.ok((await validatedRead({...f.options,read:fail,write:fail})).rows);
});
test('validation errors fall back to the original loader; offline results are not validated',async()=>{
  const f=fixture();await validatedRead({...f.options,revision:async()=>{throw Error('Offline')}});
  assert.equal(f.loads,1);assert.equal(f.store.size,0);
  await validatedRead({...f.options,load:async()=>({rows:[],offline:true})});assert.equal(f.store.size,0);
});
test('pagination includes records beyond the first API page and propagates failures',async()=>{
  const rows=Array.from({length:1201},(_,id)=>({id}));
  assert.deepEqual(await readAllPages(()=>({range:async(start,end)=>({data:rows.slice(start,end+1)})})),rows);
  await assert.rejects(readAllPages(()=>({range:async()=>({error:Error('Denied')})})),/Denied/);
});
test('summaries preserve pending-return flags, signatures, and comments without evidence',()=>{
  const signature=JSON.stringify({kind:'signature',fullName:'Test'});
  const values=materialSummaryValues({summary_appliesEfm:'0',summary_appliesQm:false,summary_efmNpiSignature:signature,summary_qmReturnStatus:'pending',summary_efmComments:'Return required',summary_pfaComments:null,form_data:{photo:'large-image'}});
  assert.deepEqual(values,{appliesEfm:'0',appliesQm:false,efmNpiSignature:signature,qmReturnStatus:'pending',efmComments:'Return required'});
});
