const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
for(const base of ['', 'formatos/']){
  const source=fs.readFileSync(base+'js/app.js','utf8');
  const context={localToday:()=> '2026-10-28',localTime:()=> '13:25'};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function syncReturnControl('),source.indexOf('function bindReturnControl(')),context);
  const buttons=[{},{}],panels=[{},{}];
  const status={value:'pending',closest:()=>({querySelectorAll:()=>buttons})},date={value:''},time={value:''};
  const form={elements:{sapReturnStatus:status,sapReturnDate:date,sapReturnTime:time},querySelectorAll:()=>panels};
  for(const state of ['returned','scrap','pending']){
    status.value=state;context.refreshReturnState(form,'sap');
    const enabled=state!=='pending';
    assert.equal(date.disabled,!enabled);assert.equal(time.disabled,!enabled);
    assert.equal(date.value,enabled?'2026-10-28':'');assert.equal(time.value,enabled?'13:25':'');
    assert(buttons.every(button=>button.disabled===!enabled));assert(panels.every(panel=>panel.hidden===!enabled));
  }
  status.value='scrap';time.value='09:45';context.syncReturnControl(form,'sap','2026-10-27');
  assert.equal(status.value,'scrap');assert.equal(date.value,'2026-10-27');assert.equal(time.value,'09:45');
  status.value='scrap';context.syncReturnControl(form,'sap','');assert.equal(status.value,'scrap');assert.equal(date.disabled,false);
  assert(source.includes("['returned','scrap'].includes(values.sapReturnStatus)&&!isNpiSapSignature(values.sapReturnSignature)"));
  console.log(base||'root', ': return and scrap date/time controls, pending state and restored scrap passed');
}