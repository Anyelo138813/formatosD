import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { handleReports } from '../server/er-reports/index.mjs';
import { backupKey, versionEntries } from '../server/er-reports/versions.mjs';

process.env.R2_BUCKET_NAME='test-bucket';
process.env.API_ACCESS_TOKEN='test-only-token';
const id='10000000-0000-4000-8000-000000000001';
const photo='20000000-0000-4000-8000-000000000001';
function fixture(){
  let current=null,pending=null;
  const objects=new Map(),calls=[];
  const state={objects,calls,failBackup:false,failCommit:false,failMarkers:false,get current(){return current;}};
  const pool={connect:async()=>pool,release(){},async query(sql,args=[]){
    calls.push(sql);
    if(sql==='begin')pending=current;
    if(sql==='commit'){if(state.failCommit)throw Error('Commit disconnected');current=pending;}
    if(sql==='rollback')pending=current;
    if(sql.startsWith('select *'))return {rows:current?[{...current}]:[]};
    if(sql.startsWith('insert into er_reports')){
      pending={id:args[0],report_type:args[1],name:args[2],report_number:args[3],status:args[4],version:(current?.version||0)+1,internal_model:args[5],customer_model:args[6],rolling:args[7],bucket:args[8],object_key:args[9],sample_count:args[10],updated_at:new Date().toISOString()};
      return {rows:[{...pending}]};
    }
    if(sql.startsWith('update evidence_files')){state.deletedEvidence=args[1];return {rows:[]};}
    if(sql.startsWith('delete from er_reports')){const row=pending;pending=null;return {rows:row?[row]:[]};}
    return {rows:[]};
  }};
  const storage={async send(command){
    const {Key,Body,Prefix,ContinuationToken}=command.input;
    calls.push({operation:command.constructor.name,key:Key});
    switch(command.constructor.name){
      case 'PutObjectCommand':
        if(state.failBackup&&Key.startsWith('er-backups/'))throw Error('Backup unavailable');
        if(state.failMarkers&&Key.endsWith('.committed'))throw Error('Marker unavailable');
        objects.set(Key,{Body,LastModified:new Date()});return {};
      case 'GetObjectCommand':{
        if(!objects.has(Key))throw Object.assign(Error('Missing object'),{name:'NoSuchKey'});
        return {Body:{transformToString:async()=>objects.get(Key).Body}};
      }
      case 'DeleteObjectCommand':objects.delete(Key);return {};
      case 'ListObjectsV2Command':{
        if(state.noListing)throw Object.assign(Error('Listing not available'),{name:'NoSuchKey'});
        const files=[...objects].filter(([key])=>key.startsWith(Prefix)).map(([key,value])=>({Key:key,LastModified:value.LastModified}));
        const offset=Number(ContinuationToken||0),page=files.slice(offset,offset+2);
        return {Contents:page,IsTruncated:offset+2<files.length,NextContinuationToken:offset+2<files.length?String(offset+2):undefined};
      }
      default:throw Error('Unexpected storage operation');
    }
  }};
  state.call=async(method,body,query='')=>{
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{method,url:`/api/er-reports${query}`,headers:{authorization:'Bearer test-only-token'}});
    const res={setHeader(){},end(text){this.body=JSON.parse(text);}};
    await handleReports(req,res,pool,storage);
    return res.body;
  };
  state.save=async(value,expectedVersion=current?.version||0)=>state.call('POST',{id,type:'engineeringReport',name:'ER.xlsx',status:'draft',expectedVersion,values:{rollingNumber:'R1',internalModel:'M1',problems:[{problem:value,causeImages:[{photoFileId:photo}]}]}});
  state.storage=storage;
  state.seedLegacy=(available=true)=>{
    current={id,report_type:'engineeringReport',version:1,name:'Legacy.xlsx',status:'draft',bucket:'test-bucket',object_key:`er-reports/engineeringReport/${id}/legacy.json`,updated_at:new Date().toISOString()};
    if(available)objects.set(current.object_key,{Body:JSON.stringify({rollingNumber:'R1',problems:[{problem:'legacy capture'}]}),LastModified:new Date()});
  };
  return state;
}

test('each successful save keeps immutable versions and a second copy; history is paginated',async()=>{
  const f=fixture();
  await f.save('first');const originalKey=f.current.object_key;
  await f.save('second');
  assert(f.objects.has(originalKey));assert(f.objects.has(backupKey(originalKey)));
  assert(f.objects.has(f.current.object_key));assert(f.objects.has(backupKey(f.current.object_key)));
  const history=await f.call('GET',null,`?id=${id}&history=1`);
  assert.deepEqual(history.versions.map(v=>v.version),[2,1]);
  assert(history.versions.every(v=>v.backedUp));
  const previous=await f.call('GET',null,`?id=${id}&version=1`);
  assert.equal(previous.report.values.problems[0].problem,'first');
  assert.equal(previous.report.version,1);
});

test('a missing primary is read from its same-version backup without downgrading',async()=>{
  const f=fixture();await f.save('saved');f.objects.delete(f.current.object_key);
  const result=await f.call('GET',null,`?id=${id}`);
  assert.equal(result.report.recoveredFromBackup,true);
  assert.equal(result.report.values.problems[0].problem,'saved');
  assert.equal(result.report.version,1);
});

test('restoring old contents creates a new version and retains newer history and photo references',async()=>{
  const f=fixture();await f.save('first');await f.save('second');
  const restored=await f.call('POST',{action:'restore',id,version:1,expectedVersion:2});
  assert.equal(restored.report.version,3);
  const current=await f.call('GET',null,`?id=${id}`);
  assert.equal(current.report.values.problems[0].problem,'first');
  assert.equal(current.report.values.problems[0].causeImages[0].photoFileId,photo);
  const second=await f.call('GET',null,`?id=${id}&version=2`);
  assert.equal(second.report.values.problems[0].problem,'second');
  const size=f.objects.size;
  await assert.rejects(f.call('POST',{action:'restore',id,version:1,expectedVersion:2}),error=>error.statusCode===409);
  assert.equal(f.objects.size,size);
});

test('backup failure leaves the current report and all confirmed historical objects untouched',async()=>{
  const f=fixture();await f.save('first');const key=f.current.object_key;
  const entries=[...f.objects.keys()];f.failBackup=true;
  await assert.rejects(f.save('unconfirmed'),/Backup unavailable/);
  assert.equal(f.current.version,1);assert.equal(f.current.object_key,key);
  assert.deepEqual([...f.objects.keys()],entries);
});

test('unconfirmed uploads after an interrupted commit never become historical versions',async()=>{
  const f=fixture();await f.save('first');f.failCommit=true;
  await assert.rejects(f.save('unconfirmed'),/Commit disconnected/);
  f.failCommit=false;await f.save('confirmed second');await f.save('third');
  const second=await f.call('GET',null,`?id=${id}&version=2`);
  assert.equal(second.report.values.problems[0].problem,'confirmed second');
  const versions=await versionEntries(f.storage,f.current);
  assert.deepEqual(versions.map(v=>v.version),[3,2,1]);
  assert.equal(new Set(versions[1].keys).size,2);
});

test('a committed save remains readable if its marker fails, and the next save repairs history',async()=>{
  const f=fixture();f.failMarkers=true;await f.save('first');
  assert.equal(f.current.version,1);
  const history=await f.call('GET',null,`?id=${id}&history=1`);
  assert.equal(history.versions[0].version,1);
  f.failMarkers=false;await f.save('second');
  const first=await f.call('GET',null,`?id=${id}&version=1`);
  assert.equal(first.report.values.problems[0].problem,'first');
});

test('deletion explicitly removes all report versions/backups and evidence referenced by history',async()=>{
  const f=fixture();await f.save('first');await f.save('second');
  const removed=await f.call('DELETE',null,`?id=${id}`);
  assert.equal(removed.deleted,true);
  assert.equal(f.current,null);assert.equal(f.objects.size,0);
  assert(f.deletedEvidence.includes(photo));
});

test('missing current contents never silently return an older version',async()=>{
  const f=fixture();await f.save('first');await f.save('second');
  f.objects.delete(f.current.object_key);f.objects.delete(backupKey(f.current.object_key));
  await assert.rejects(f.call('GET',null,`?id=${id}`),error=>error.statusCode===404);
  const old=await f.call('GET',null,`?id=${id}&version=1`);
  assert.equal(old.report.values.problems[0].problem,'first');
});

test('an existing legacy capture is archived before its first versioned update',async()=>{
  const f=fixture();f.seedLegacy();const original=f.current.object_key;
  await f.save('new capture');
  assert(f.objects.has(original));
  const archived=await f.call('GET',null,`?id=${id}&version=1`);
  assert.equal(archived.report.values.problems[0].problem,'legacy capture');
  const history=await f.call('GET',null,`?id=${id}&history=1`);
  assert.deepEqual(history.versions.map(v=>v.version),[2,1]);
  assert(history.versions.every(v=>v.backedUp));
});

test('a missing legacy capture is not fabricated when recovered local contents are saved',async()=>{
  const f=fixture();f.seedLegacy(false);
  await f.save('recovered browser capture');
  const history=await f.call('GET',null,`?id=${id}&history=1`);
  assert.deepEqual(history.versions.map(v=>v.version),[2]);
  await assert.rejects(f.call('GET',null,`?id=${id}&version=1`),error=>error.statusCode===404);
});

test('history, restoring and deletion work through version indexes when folder listings are unavailable',async()=>{
  const f=fixture();await f.save('first');await f.save('second');f.noListing=true;
  const history=await f.call('GET',null,`?id=${id}&history=1`);
  assert.deepEqual(history.versions.map(v=>v.version),[2,1]);
  const restored=await f.call('POST',{action:'restore',id,version:1,expectedVersion:2});
  assert.equal(restored.report.version,3);
  const current=await f.call('GET',null,`?id=${id}`);
  assert.equal(current.report.values.problems[0].problem,'first');
  await f.call('DELETE',null,`?id=${id}`);
  assert.equal(f.objects.size,0);
});

test('legacy reports without indexes return empty history when folder listing is unavailable',async()=>{
  const f=fixture();f.seedLegacy(false);f.noListing=true;
  const result=await f.call('GET',null,`?id=${id}&history=1`);
  assert.deepEqual(result.versions,[]);
});
