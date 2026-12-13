const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const XlsxPopulate=require('xlsx-populate');
const JSZip=require('jszip');
const root=path.resolve(__dirname,'..');
const context=globalThis;
context.JSZip=JSZip;
vm.runInThisContext(fs.readFileSync(path.join(root,'heydi/excel-photos.js'),'utf8'));
const api=context.NpiExcelPhotos;

(async()=>{
  const source='data:image/jpeg;base64,/9j/2Q==';
  const samples=[{modelName:'Modelo A',trialSampleSn:'SN-1',checklist:[
    {group:'Panel',item:'Patrones & colores',hasPhoto:true,photoData:source},
    {item:'HDMI',hdmiImages:[{port:'HDMI 1',hasPhoto:true,photoData:source},{port:'HDMI 2',hasPhoto:false}]}
  ]},{modelName:'Modelo B',image:source,checklist:[]}];
  const entries=api.collect(samples);
  assert.equal(entries.length,3);
  assert.match(entries[1].label,/HDMI 1/);
  assert.match(entries[2].label,/Modelo B/);
  await assert.rejects(api.prepare({label:'Foto antigua',evidence:{photoName:'missing.jpg'}}),/vuelve a adjuntar/);
  const draws=[];
  context.Image=class {naturalWidth=2400;naturalHeight=1200;set src(value){queueMicrotask(()=>this.onload());}};
  context.document={createElement:()=>({width:0,height:0,getContext:()=>({fillRect(){},drawImage(...args){draws.push(args);}}),toDataURL:()=>source})};
  const photo=await api.prepare(entries[0]);
  assert.equal(photo.width,760);assert.equal(photo.height,380);
  assert.equal(draws[0][3],1600);assert.equal(draws[0][4],800);

  const template=path.join(root,'heydi/PE-1168-R01 New Model 1st Sample Validation Check List - Heidy digitalizado.xlsx');
  const workbook=await XlsxPopulate.fromFileAsync(template);
  const originalTitle=workbook.sheet(0).cell('B2').value();
  const sheets=[workbook.sheet(0),workbook.cloneSheet(workbook.sheet(0),'Muestra 2')];
  sheets[0].range('X10:X11').merged(true);
  sheets[0].column('X').width(52);
  sheets[0].row(10).height(38);
  sheets[0].row(11).height(47);
  sheets[0].cell('X9').style({fill:'FFAACC',bold:false});
  sheets[0].definedName('_xlnm.Print_Area',sheets[0].range('B2:X129'));
  const before=await JSZip.loadAsync(await workbook.outputAsync({type:'uint8array'}));
  const rowMap={'patrones & colores':[10,11],hdmi:[40,41]};
  const blob=await api.addToWorkbook(workbook,samples,sheets,rowMap);
  const output=Buffer.from(await blob.arrayBuffer());
  const zip=await JSZip.loadAsync(output);
  for(let index=1;index<=sheets.length;index++){
    const file=`xl/worksheets/sheet${index}.xml`;
    const oldXml=await before.file(file).async('string'),newXml=await zip.file(file).async('string');
    for(const tag of ['mergeCells','cols','sheetFormatPr','pageMargins','pageSetup','printOptions','rowBreaks','colBreaks']){
      const pattern=new RegExp(`<${tag}\\b[^>]*(?:/>|>[\\s\\S]*?</${tag}>)`);
      assert.equal(newXml.match(pattern)?.[0],oldXml.match(pattern)?.[0],`${tag} must match template`);
    }
    for(const row of oldXml.matchAll(/<row\b[^>]*>/g))assert(newXml.includes(row[0]),'Existing row dimensions preserved');
    for(const cell of oldXml.matchAll(/<c\b[^>]*r="([A-Z]+\d+)"[^>]*s="(\d+)"[^>]*>/g)){
      assert.match(newXml,new RegExp(`<c\\b[^>]*r="${cell[1]}"[^>]*s="${cell[2]}"`),'Cell styles preserved');
    }
  }
  const names=xml=>xml.match(/<definedNames>[\s\S]*?<\/definedNames>/)?.[0];
  assert.equal(names(await zip.file('xl/workbook.xml').async('string')),names(await before.file('xl/workbook.xml').async('string')),'Print areas preserved');
  const media=Object.keys(zip.files).filter(name=>/^xl\/media\/npiPhotos.*\.jpg$/.test(name));
  assert.equal(media.length,3);
  assert.deepEqual(await zip.file(media[0]).async('nodebuffer'),Buffer.from('/9j/2Q==','base64'));
  const drawing=await zip.file('xl/drawings/npiPhotos1.xml').async('string');
  assert(!drawing.includes('NaN'),'Row ranges must produce numeric image anchors');
  await assert.rejects(api.embed(await before.generateAsync({type:'uint8array'}),1,[{...photo,row:NaN}]),/Posicion de fotografia invalida/);
  assert.equal((drawing.match(/<xdr:oneCellAnchor>/g)||[]).length,2);
  assert.match(drawing,/Patrones &amp; colores/);
  assert.match(drawing,/HDMI 1/);
  const number=1;
  assert.match(await zip.file(`xl/worksheets/sheet${number}.xml`).async('string'),/r:id="rIdNpiPhotos"/);
  assert.match(await zip.file(`xl/worksheets/_rels/sheet${number}.xml.rels`).async('string'),/Target="\.\.\/drawings\/npiPhotos1.xml"/);
  assert.match(await zip.file('[Content_Types].xml').async('string'),/image\/jpeg/);
  const reopened=await XlsxPopulate.fromDataAsync(output);
  assert.equal(reopened.sheet(0).cell('B2').value(),originalTitle);
  assert(!reopened.sheet('Fotografias'));
  assert.equal(reopened.sheet(0).cell('X9').value(),'Image');
  assert.equal(reopened.sheet(1).cell('X9').value(),'Image');
  assert.match(drawing,/<xdr:col>23<\/xdr:col>/);
  assert.match(drawing,/<xdr:row>9<\/xdr:row>/);
  assert.match(drawing,/<xdr:row>39<\/xdr:row>/);
  assert.match(await zip.file('xl/drawings/npiPhotos2.xml').async('string'),/Modelo B/);
  const empty=await XlsxPopulate.fromFileAsync(template);
  await api.addToWorkbook(empty,[{checklist:[]}],[empty.sheet(0)],rowMap);
  assert(!empty.sheet('Fotografias'));
  assert.equal(empty.sheet(0).cell('X9').value(),'Image');
  const html=fs.readFileSync(path.join(root,'heydi/1st Sample checklist Rev01.html'),'utf8');
  const code=html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  new vm.Script(code);
  const normalizeCode=code.slice(code.indexOf('    function normalizeLookup'),code.indexOf('    function setPlanStatus'));
  const mappingCode=code.slice(code.indexOf('    const pe1168RowByItem='),code.indexOf('    function setSheetCell'));
  const actualMap=vm.runInNewContext(`${normalizeCode}${mappingCode};pe1168RowByItem`);
  for(const key of Object.keys(actualMap))assert.equal(key,key.normalize('NFD').replace(/[\u0300-\u036f]/g,''),'Mapping keys must be normalized');
  for(const option of ['Left','Right'])assert.deepEqual(Array.from(actualMap['balance de audio']({selectedOptions:[option]})),[88]);
  for(const option of ['Sky right','Sky left','Surround right','Surround left','Subwoofer right','Subwoofer left','Main left','Main right','Mid']){
    assert.deepEqual(Array.from(actualMap['balance de audio']({selectedOptions:[option]})),[89]);
  }
  const atscWorkbook=await XlsxPopulate.fromFileAsync(template);
  const atscSheet=atscWorkbook.sheet(0);
  const atscSample={checklist:[{item:'Inspeccion de Señal digital ATSC',status:'OK',result:'OK',timeSeconds:'4',hasPhoto:true,photoData:source}]};
  const exportCode=code.slice(code.indexOf('    const pe1168RowByItem='),code.indexOf('    function downloadBlob'));
  new Function('sheet','sample',`${normalizeCode}${exportCode};fillPe1168TemplateSheet(sheet,sample)`)(atscSheet,atscSample);
  for(const row of [58,59]){
    assert.equal(atscSheet.cell(`T${row}`).value(),'4');
    assert.equal(atscSheet.cell(`U${row}`).value(),'OK');
    assert.equal(atscSheet.cell(`V${row}`).value(),'OK');
  }
  const atscBlob=await api.addToWorkbook(atscWorkbook,[atscSample],[atscSheet],actualMap);
  const atscZip=await JSZip.loadAsync(await atscBlob.arrayBuffer());
  const atscXml=await atscZip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(atscXml,/<mergeCell\b[^>]*ref="X58:X59"/,'Rev.2 ATSC image region preserved');
  const atscDrawing=await atscZip.file('xl/drawings/npiPhotos1.xml').async('string');
  assert.equal((atscDrawing.match(/<xdr:oneCellAnchor>/g)||[]).length,1);
  assert.match(atscDrawing,/<xdr:row>57<\/xdr:row>/,'ATSC photo anchored to Excel row 58');
  assert.match(atscDrawing,/<xdr:col>23<\/xdr:col>/,'ATSC photo in column X');
  const fillFunction=code.slice(code.indexOf('    function excelDisplayValue'),code.indexOf('    function downloadBlob'));
  new Function('sheet','sample',`${fillFunction};fillPe1168TemplateSheet(sheet,sample)`)(empty.sheet(0),{market:'Mexico',materialType:'CKD',checklist:[]});
  const saved=await XlsxPopulate.fromDataAsync(await empty.outputAsync());
  assert.equal(saved.sheet(0).cell('W6').value(),'Market:');
  assert.equal(saved.sheet(0).cell('X6').value(),'Mexico');
  assert.equal(saved.sheet(0).cell('W7').value(),'Material Type:');
  assert.equal(saved.sheet(0).cell('X7').value(),'CKD');
  const notesFunction=code.slice(code.indexOf('    function checklistNotes'),code.indexOf('    function cloneSheet'));
  const notes=vm.runInNewContext(`${notesFunction};checklistNotes({selectedOptions:['4K'],hdmiCount:2,photoName:'secret.jpg',hdmiImages:[{port:'HDMI 1',photoName:'other.jpg'}]})`);
  assert.match(notes,/4K/);assert.match(notes,/HDMI 1/);assert(!notes.includes('.jpg'));
  console.log('PASS: multiple models, checklist/HDMI/general photos, sizing, missing evidence, embedded image bytes, drawing relationships, template preservation, no-photo export.');
})().catch(error=>{console.error(error);process.exitCode=1;});
