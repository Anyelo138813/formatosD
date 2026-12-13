const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
(async()=>{const {normalizeColumnName}=await import('../js/excel-reader.js');
for(const base of ['', 'formatos/']){
const source=fs.readFileSync(base+'js/app.js','utf8'),dialog={control:{dataset:{signatureField:'sapNpiSignature',department:'NPI'}}};
const context={normalizeColumnName,state:{npiEmployees:[{employeeNumber:'001',fullName:'CATALOG NPI'}],employees:[{employeeNumber:'002',fullName:'OTHER',department:'SAP'},{employeeNumber:'003',fullName:'REGISTERED NPI',department:'NPI'},{employeeNumber:'004',fullName:'EFM',department:'EFM'}]},EFM_EMPLOYEES:[],$:()=>dialog};vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function signaturePayload('),source.indexOf(String.fromCharCode(10),source.indexOf('function signaturePayload('))),context);
vm.runInContext(source.slice(source.indexOf('function signatureDepartment('),source.indexOf('function signatureControl(')),context);
vm.runInContext(source.slice(source.indexOf('function sapNpiEmployees('),source.indexOf('function bindSignatureAutocomplete(')),context);
for(const field of ['sapNpiSignature','sapReturnSignature']){
dialog.control.dataset.signatureField=field;
assert.equal(context.signatureDepartment(field),'NPI');
assert.deepEqual(Array.from(context.signatureEmployeeSource('NPI'),employee=>employee.employeeNumber),['001','003']);
assert.equal(context.employeeByQuery('OTHER','NPI'),null);
assert.equal(context.employeeByQuery('001','NPI').fullName,'CATALOG NPI');
if(context.manualSignatureEmployee)assert.equal(context.manualSignatureEmployee('UNREGISTERED','NPI'),null);
}
const signed=employeeNumber=>JSON.stringify({kind:'signature',employeeNumber,department:'NPI'});
assert(context.isNpiSapSignature(signed('001')));assert(context.isNpiSapSignature(signed('003')));
assert.equal(context.isNpiSapSignature(signed('002')),false);assert.equal(context.isNpiSapSignature(signed('999')),false);
assert.equal(context.isNpiSapSignature(JSON.stringify({kind:'signature',employeeNumber:'001',manual:true})),false);
dialog.control.dataset.signatureField='efmDeliveryEfmSignature';assert(context.signatureEmployeeSource('EFM').some(employee=>employee.employeeNumber==='004'));
console.log(base||'root',': SAP signatures accept registered NPI, reject other departments and manual entries');
}})().catch(error=>{console.error(error);process.exit(1)});
