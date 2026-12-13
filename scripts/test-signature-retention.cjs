const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
for(const base of ['', 'formatos/']){
const source=fs.readFileSync(base+'js/database.js','utf8');const start=source.indexOf('function compactSignatureMetadata('),end=source.indexOf('\n',start);const context={};vm.createContext(context);vm.runInContext(source.slice(start,end),context);
const dataUrl='data:image/png;base64,c2lnbmF0dXJl',metadata={values:{sapReturnSignature:JSON.stringify({kind:'signature',dataUrl,fullName:'NPI'}),sapNpiSignature:JSON.stringify({kind:'signature',dataUrl})}};
const restored=JSON.parse(JSON.stringify(context.compactSignatureMetadata(metadata)));
for(const field of ['sapReturnSignature','sapNpiSignature'])assert.equal(JSON.parse(restored.values[field]).dataUrl,dataUrl);
console.log(base||'root',': SAP signature images survive saving and reopening');
}
