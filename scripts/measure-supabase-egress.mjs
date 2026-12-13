// Read-only sample of decoded REST payload sizes; does not measure billing.
// Uses local credentials without printing tokens or business records.
import {loadEnvLocal} from '../lib/load-env-local.mjs';
loadEnvLocal();
const {MATERIAL_SUMMARY_SELECT,materialSummaryValues}=await import('../js/validated-cache.js');
let materialBaseline;
const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key,AUTOLOGIN_EMAIL:email,AUTOLOGIN_PASSWORD:password}=process.env;
if(!url||!key||!email||!password)throw new Error('Missing local Supabase configuration');
const auth=await fetch(`${url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
if(!auth.ok)throw new Error(`Authentication failed (${auth.status})`);
const session=await auth.json();
async function query(table,params){
  const response=await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`,{headers:{apikey:key,Authorization:`Bearer ${session.access_token}`}});
  if(!response.ok)throw new Error(`${table}: HTTP ${response.status}`);
  const body=await response.text();return{rows:JSON.parse(body),bytes:Buffer.byteLength(body)};
}
const profile=await query('profiles',{select:'default_plant_id',id:`eq.${session.user.id}`});
const plant=profile.rows[0]?.default_plant_id;
if(!plant)throw new Error('No default plant');
for(const [table,select,filter] of [
  ['production_plan_effective','*',{is_active:'eq.true'}],
  ['employees','*,employee_skills(*)',{is_active:'eq.true'}],
  ['material_delivery_reports','*',{}],
  ['material_delivery_reports',MATERIAL_SUMMARY_SELECT,{}],
  ...['source_file_versions','production_orders','production_plan_lots','production_plan_manual_adjustments','employee_skills','material_delivery_files'].map(table=>[table,'id,updated_at',{}])
]){
  try{
    const data=await query(table,{select,plant_id:`eq.${plant}`,limit:'500',...filter});
    console.log(JSON.stringify({table,selection:select===MATERIAL_SUMMARY_SELECT?'summary':select,rows:data.rows.length,bytes:data.bytes,sampleLimit:500}));
    if(table==='material_delivery_reports'&&select==='*')materialBaseline=data.rows;
    if(select===MATERIAL_SUMMARY_SELECT){
      for(const row of data.rows){
        const full=materialBaseline.find(item=>item.id===row.id);
        for(const [field,value] of Object.entries(materialSummaryValues(row))){
          if(JSON.stringify(value)!==JSON.stringify(full.form_data[field]))throw new Error('Summary field mismatch');
        }
      }
      console.log('Material summary fields match stored form values');
    }
  }catch(error){console.log(error.message)}
}
