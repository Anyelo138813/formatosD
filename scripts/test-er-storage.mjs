import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { handleReports, validateReport } from '../server/er-reports/index.mjs';

process.env.API_ACCESS_TOKEN='test-only-token';
process.env.R2_BUCKET_NAME='test-bucket';
const id='10000000-0000-4000-8000-000000000001';
const record=()=>({id,type:'annex1',name:'Annex.xlsx',status:'draft',expectedVersion:0,values:{modelName:'Model A',rollingNumber:'R1',samples:[{checklist:[{item:'Panel',hasPhoto:true,photoFileId:'photo-1'}]}]}});
function request(method,body,url='/api/er-reports',authenticated=true){
  const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
  Object.assign(req,{method,url,headers:authenticated?{authorization:'Bearer test-only-token'}:{}});
  return req;
}
function response(){return{statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},end(body){this.body=JSON.parse(body);}};}
function fixture({previous,failWrite=false,failUpload=false,failCommit=false,storedValues=record().values}={}){
  if(previous)previous={version:1,...previous};
  const calls=[],objects=new Map();
  const storage={async send(command){
    calls.push(command.constructor.name);
    const {Key,Body}=command.input;
    if(command.constructor.name==='PutObjectCommand'){
      if(failUpload)throw new Error('R2 unavailable');
      objects.set(Key,Body);
    }
    if(command.constructor.name==='DeleteObjectCommand')objects.delete(Key);
    if(command.constructor.name==='GetObjectCommand')return{Body:{transformToString:async()=>JSON.stringify(storedValues)}};
    return{};
  }};
  const pool={async connect(){return this;},release(){calls.push('release');},async query(sql,args=[]){
    calls.push(sql);
    if(sql==='commit'&&failCommit)throw new Error('Connection lost');
    if(sql.startsWith('select *'))return{rows:previous?[previous]:[]};
    if(sql.startsWith('insert')){
      if(failWrite)throw new Error('Database unavailable');
      // No form data, image bytes or Excel bytes are written to PostgreSQL.
      assert(!args.some(value=>typeof value==='string'&&(value.includes('checklist')||value.includes('photo-1'))));
      return{rows:[{id:args[0],report_type:args[1],name:args[2],report_number:args[3],status:args[4],version:(previous?.version||0)+1,internal_model:args[5],customer_model:args[6],rolling:args[7],bucket:args[8],object_key:args[9],sample_count:args[10]}]};
    }
    if(sql.startsWith('update evidence_files'))return{rows:args[1].map(fileId=>({bucket:'test',object_key:`evidence/${fileId}.jpg`}))};
    if(sql.startsWith('delete from er_reports'))return{rows:previous?[{bucket:previous.bucket,object_key:previous.object_key}]:[]};
    return{rows:[]};
  }};
  return{pool,storage,calls,objects};
}
test('stores capture in R2, summary only in PostgreSQL; reads detail on demand',async()=>{
  const f=fixture(),res=response();
  await handleReports(request('POST',record()),res,f.pool,f.storage);
  assert.equal(res.statusCode,200);assert.equal(res.body.report.version,1);assert.equal(res.body.report.sampleCount,1);
  assert.equal(res.body.report.values,undefined);
  assert.deepEqual(JSON.parse([...f.objects.values()][0]).values,record().values);
  const detail=fixture({previous:{id,report_type:'annex1',bucket:'test',object_key:'old'}}),read=response();
  await handleReports(request('GET',null,`/api/er-reports?id=${id}`),read,detail.pool,detail.storage);
  assert.deepEqual(read.body.report.values,record().values);
});
test('saves ER reports without entry password, while delete still requires authorization',async()=>{
  const publicSave=fixture(),saveRes=response();
  await handleReports(request('POST',record(),undefined,false),saveRes,publicSave.pool,publicSave.storage);
  assert.equal(saveRes.statusCode,200);
  assert(publicSave.calls.includes('commit'));

  const protectedDelete=fixture({previous:{id,report_type:'annex1',bucket:'test',object_key:'old'}}),deleteRes=response();
  await handleReports(request('DELETE',null,`/api/er-reports?id=${id}`,false),deleteRes,protectedDelete.pool,protectedDelete.storage);
  assert.equal(deleteRes.statusCode,401);
  assert.equal(protectedDelete.calls.length,0);
});
test('failed R2 upload rolls back; failed DB write cleans up only the new R2 object',async()=>{
  for(const options of [{failUpload:true},{failWrite:true}]){
    const f=fixture(options);
    await assert.rejects(handleReports(request('POST',record()),response(),f.pool,f.storage),/unavailable/);
    assert(f.calls.includes('rollback'));assert(!f.calls.includes('commit'));assert.equal(f.objects.size,0);
  }
});
test('uncertain commit outcome preserves uploaded data',async()=>{
  const f=fixture({failCommit:true});
  await assert.rejects(handleReports(request('POST',record()),response(),f.pool,f.storage),/Connection lost/);
  assert.equal(f.objects.size,2);assert(!f.calls.includes('DeleteObjectCommand'));
});
test('stale edits rejected and old capture retained after confirmed replacement',async()=>{
  const previous={id,report_type:'annex1',version:2,bucket:'test',object_key:'previous.json'};
  const stale=fixture({previous});
  await assert.rejects(handleReports(request('POST',record()),response(),stale.pool,stale.storage),error=>error.statusCode===409);
  assert(!stale.calls.includes('PutObjectCommand'));
  const f=fixture({previous}),res=response();
  await handleReports(request('POST',{...record(),expectedVersion:2}),res,f.pool,f.storage);
  assert.equal(res.body.report.version,3);
  assert(!f.calls.includes('DeleteObjectCommand'));
  assert([...f.objects.keys()].some(key=>key.includes('/versions/0000000002-')));
});
test('rejects invalid report types, captures, ids and oversized payloads',()=>{
  for(const patch of [{type:'misjudgment'},{values:[]},{values:{samples:'wrong'}},{id:'../other'},{status:'unknown'},{expectedVersion:-1}])assert.throws(()=>validateReport({...record(),...patch}));
  assert.throws(()=>validateReport({...record(),values:{samples:[],text:'x'.repeat(3*1024*1024)}}),error=>error.statusCode===413);
});
test('list reads summaries without downloading R2 objects',async()=>{
  const f=fixture({previous:{id,report_type:'annex1'}}),res=response();
  await handleReports(request('GET',null,'/api/er-reports?type=annex1'),res,f.pool,f.storage);
  assert.equal(res.body.reports.length,1);assert(!f.calls.includes('GetObjectCommand'));
});
test('delete removes report object and referenced evidence objects after commit',async()=>{
  const photoId='20000000-0000-4000-8000-000000000002';
  const previous={id,report_type:'engineeringReport',bucket:'test',object_key:'report.json'};
  const f=fixture({previous,storedValues:{problems:[{causeImages:[{photoFileId:photoId}]}]}}),res=response();
  await handleReports(request('DELETE',null,`/api/er-reports?id=${id}`),res,f.pool,f.storage);
  assert.equal(res.body.deleted,true);
  assert.equal(res.body.evidenceDeleted,1);
  assert(f.calls.indexOf('DeleteObjectCommand')>f.calls.indexOf('commit'));
  assert(f.calls.some(call=>String(call).startsWith('update evidence_files')));
});

const browserCode=await readFile(new URL('../heydi/report-storage.js',import.meta.url),'utf8');
function browser(fetch,extras={}){
  const context={fetch,structuredClone,crypto:{randomUUID},prompt:()=>{throw new Error('Unexpected login prompt');},...extras};
  vm.runInNewContext(browserCode,context);
  return context.ErReportStorage;
}
test('client moves inline photos to R2 references before saving and preserves original capture',async()=>{
  const calls=[];
  const service=browser(async(url,options={})=>{
    const body=options.body?JSON.parse(options.body):null;calls.push({url,body});
    return{ok:true,json:async()=>url==='/api/auth/status'?{ok:true,authenticated:true}:url==='/api/files/upload'?{ok:true,file:{id:'uploaded-photo'}}:{ok:true,report:{id,version:1}}};
  });
  const input=record();input.values.samples[0].checklist[0]={item:'Panel',photoData:'data:image/jpeg;base64,/9j/2Q=='};
  const saved=await service.save(input);
  assert(input.values.samples[0].checklist[0].photoData.startsWith('data:'));
  assert.equal(saved.values.samples[0].checklist[0].photoFileId,'uploaded-photo');
  const payload=calls.find(call=>call.url==='/api/er-reports').body;
  assert(!JSON.stringify(payload).includes('data:image'));
  assert.equal(payload.expectedVersion,0);
});
test('client photo upload failure prevents report save and keeps captured photo',async()=>{
  const calls=[];
  const service=browser(async url=>{calls.push(url);return{ok:url==='/api/auth/status',json:async()=>url==='/api/auth/status'?{ok:true,authenticated:true}:{ok:false,message:'Storage unavailable'}};});
  const input=record();input.values.samples[0].checklist[0].photoData='data:image/jpeg;base64,/9j/2Q==';
  await assert.rejects(service.save(input),/Storage unavailable/);
  assert(!calls.includes('/api/er-reports'));assert(input.values.samples[0].checklist[0].photoData);
});
test('all edited inline scripts remain valid JavaScript',async()=>{
  for(const name of ['index.html','1st Sample checklist Rev01.html']){
    const html=await readFile(new URL(`../heydi/${name}`,import.meta.url),'utf8');
    for(const match of html.matchAll(/<script>\s*([\s\S]*?)<\/script>/g))new vm.Script(match[1]);
  }
});

test('missing report objects return a precise error without changing the report',async()=>{
  const f=fixture({previous:{id,report_type:'engineeringReport',bucket:'test',object_key:'missing'}});
  const storage={send:async()=>{throw Object.assign(new Error('The specified key does not exist.'),{name:'NoSuchKey'});}};
  await assert.rejects(handleReports(request('GET',null,`/api/er-reports?id=${id}`),response(),f.pool,storage),error=>error.statusCode===404&&error.message.includes('archivo de contenido'));
  assert(!f.calls.some(call=>String(call).startsWith('delete')||String(call).startsWith('update')));
});

test('editing hydrates photographs through the same-origin proxy without a signed URL request',async()=>{
  const calls=[];
  const service=browser(async(url,options)=>{
    calls.push({url,options});
    return {ok:true,blob:async()=>({})};
  },{FileReader:class{readAsDataURL(){this.result='data:image/jpeg;base64,/9j/2Q==';this.onload();}}});
  const values={evidence:[{photoFileId:'photo-1'}]};
  const hydrated=await service.valuesWithImages(values);
  assert.equal(hydrated.evidence[0].dataUrl,'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(calls[0].url,'/api/files/photo-1/url?download=1');
  assert.equal(calls[0].options.credentials,'same-origin');
  assert.equal(calls.length,1);
  assert.equal(values.evidence[0].dataUrl,undefined);
});

test('photo retrieval errors retain original evidence references for recovery',async()=>{
  const service=browser(async()=>({ok:false,status:404,json:async()=>({message:'La foto no está disponible.'})}));
  const values={photoFileId:'photo-1'};
  await assert.rejects(service.valuesWithImages(values),/foto no está disponible/);
  assert.equal(values.photoFileId,'photo-1');
  assert.equal(values.dataUrl,undefined);
});

test('editing recovers a matching browser draft when remote content is missing',async()=>{
  const html=await readFile(new URL('../heydi/index.html',import.meta.url),'utf8');
  const code=html.match(/    async function fullReport\(report\)\{[\s\S]*?\n    \}/)[0];
  const capture={problems:[],rollingNumber:'R1'};
  const context={formDraftsReady:Promise.resolve(),ErReportStorage:{get:async()=>{throw Error('Missing remote file');}},formDrafts:{recover:async(type,reportId)=>type==='engineeringReport'&&reportId===id?{values:capture,editing:{id,version:2}}:null}};
  vm.runInNewContext(code,context);
  const restored=await context.fullReport({id,type:'engineeringReport',storage:'neon-r2'});
  assert.equal(restored.values,capture);
  assert.equal(restored.recoveredFromBrowser,true);
  assert.equal(restored.version,2);
  await assert.rejects(context.fullReport({id:'other',type:'engineeringReport',storage:'neon-r2'}),/Missing remote file/);
});
