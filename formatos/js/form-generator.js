export const MATERIAL_ROWS={
  efm:[['coverGroup','Cover Group',10],['backPlane','Backplane',11],['tvSet','TV Set (Complete)',12]],
  pfa:[['tvSet','TV Set (Complete)',20],['smallParts','Small Parts',21],['adjustmentValidation','Adjustment validation',22],['inputScan','Input Scan',23],['packaging','Packaging',24]]
};

function materialCells(){
  const cells={internalModel:'B3',customerModel:'E3',rolling:'G3',line:'B4',date:'E4',materialType:'G4'};
  for(const[key,,row]of MATERIAL_ROWS.efm){cells[`efm_${key}_partNumber`]=`B${row}`;cells[`efm_${key}_qty`]=`C${row}`}
  for(const[key,,row]of MATERIAL_ROWS.pfa)cells[`pfa_${key}_qty`]=`B${row}`;
  Object.assign(cells,{
    efmDeliveryDate:'E8',efmReturnDate:'E9',
    efmNpiSignature:'A14',efmDeliveryEfmSignature:'D14',efmReturnEfmSignature:'F14',
    efmComments:'A16',
    pfaDeliveryDate:'D20',pfaSerialNumber:'D23',pfaProductionOrder:'D23',
    pfaNpiSignature:'A26',pfaSignature:'E26',
    pfaComments:'A28',
    qmQty:'B33',qmDeliveryDate:'E32',qmReturnDate:'E33',qmSerialNumber:'A35',
    qmNpiSignature:'A38',qmDeliveryQmSignature:'D38',qmReturnQmSignature:'F38',
    qmComments:'A40'
  });
  return cells;
}

const FORM_CONFIG={
  material:{
    template:'templates/New_Model_Material_Delivery_Record_Corporate.xlsx',
    name:'New Model Material Delivery Record',
    sheetFallback:'Sheet1',
    cells:materialCells(),
    images:{efmEvidence:'D11:E12',efmReturnEvidence:'F11:G12',pfaEvidence:'F20:G24',qmEvidence:'D35:E36',qmReturnEvidence:'F35:G36'},
    signatures:{efmNpiSignature:'A14:C14',efmDeliveryEfmSignature:'D14:E14',efmReturnEfmSignature:'F14:G14',pfaNpiSignature:'A26:D26',pfaSignature:'E26:G26',qmNpiSignature:'A38:C38',qmDeliveryQmSignature:'D38:E38',qmReturnQmSignature:'F38:G38'}
  },
  change:{template:'templates/Model Change Format_Rev.06 Loss Time Record.xlsx',name:'Model Change Format Rev.06 Loss Time Record',sheetFallback:'Sheet1',cells:{rolling:'B4',order:'D4',material:'B6',internalModel:'D6',customerModel:'F6',date:'B8',shift:'D8',employee:'F8',lossTime:'B10',reason:'D10',notes:'B12'}}
};

function evidenceSheets(type,values){
  const sheets=[];
  if(type==='material'){
    if(values.requisitionApplies==='1')sheets.push(['Requisicion','Foto de requisición','requisitionEvidence']);
    if(values.appliesEfm!=='0' && values.efmReturnStatus==='returned' && values.efmReturnCondition==='NG'){
      sheets.push(['Defecto EFM','Foto del defecto de retorno EFM','efmDefectEvidence']);
    }
  }
  return sheets;
}

export function getFormConfig(type){return FORM_CONFIG[type]}

function safeMaterialValue(value){return String(value||'').trim().replace(/[^a-z0-9._()-]+/gi,'-').replace(/^-+|-+$/g,'')}

export function buildMaterialDocumentIdentity(values={}){
  const identity=[values.internalModel,values.customerModel,values.rolling||values.order||values.orderNo].map(safeMaterialValue).filter(Boolean).join('-');
  return identity||'MODELO-INTERNO-MODELO-CLIENTE-ROLLING';
}

export function resolveReturnValue(values={},prefix='efm'){
  const status=String(values[`${prefix}ReturnStatus`]||'').trim().toLowerCase();
  const date=String(values[`${prefix}ReturnDate`]||'').trim();
  if(prefix==='sap'&&status==='scrap')return'Scrap';
  if(status==='pending'||!date)return'Pendiente';
  if(prefix==='efm' && ['OK','NG'].includes(values.efmReturnCondition))return `${date} (${values.efmReturnCondition})`;
  return date;
}
export function resolveMaterialReturnValue(values={}){return resolveReturnValue(values,'efm')}

function generatedFileName(type,values){
  if(type==='material'){
    const identity=buildMaterialDocumentIdentity(values);
    return`${identity}.xlsx`;
  }
  const prefix=(values.prefix||'MFG').replace(/[^a-z0-9_-]/gi,'');
  const suffix=(values.order||values.rolling||Date.now()).toString().replace(/[^a-z0-9_-]/gi,'-');
  return`${prefix}_Model_Change_${suffix}.xlsx`;
}

function parsePayload(value){
  if(value&&typeof value==='object'&&value.kind)return value;
  try{return JSON.parse(value)}catch{return null}
}

function imageElement(source){
  return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('No fue posible procesar la evidencia.'));image.src=source});
}

async function signedEvidenceUrl(fileId){
  if(!fileId)return'';
  const response=await fetch(`/api/files/${encodeURIComponent(fileId)}/url`,{credentials:'same-origin'});
  let result=null;try{result=await response.json()}catch{}
  if(!response.ok||result?.ok===false)throw new Error(result?.message||'No fue posible cargar la evidencia guardada en R2.');
  return result?.url||'';
}

async function evidenceImageSource(payload){
  if(payload?.dataUrl)return{source:payload.dataUrl,revoke:null};
  const fileId=payload?.fileId||payload?.photoFileId;
  const signedUrl=await signedEvidenceUrl(fileId);
  if(!signedUrl)return{source:'',revoke:null};
  const response=await fetch(signedUrl);
  if(!response.ok)throw new Error('No fue posible descargar la evidencia desde R2.');
  const blobUrl=URL.createObjectURL(await response.blob());
  return{source:blobUrl,revoke:()=>URL.revokeObjectURL(blobUrl)};
}

function rangeSize(sheet,range,minWidth=120,minHeight=80){
  const[startAddress,endAddress]=range.split(':'),start=sheet.getCell(startAddress),end=sheet.getCell(endAddress);
  let width=0,height=0;
  for(let column=start.col;column<=end.col;column++)width+=(sheet.getColumn(column).width||8.43)*7;
  for(let row=start.row;row<=end.row;row++)height+=(sheet.getRow(row).height||15)*(96/72);
  return{width:Math.max(minWidth,width),height:Math.max(minHeight,height)};
}

function addSapImage(sheet,imageId,range,{signature=false}={}){
  const start=sheet.getCell(range.split(':')[0]),box=rangeSize(sheet,range,0,0);
  const height=signature?Math.min(70,box.height*.72):box.height;
  const width=signature?Math.min(box.width*.84,height*(700/220)):box.width;
  let column=start.col,offset=(box.width-width)/2;
  while(offset>=(sheet.getColumn(column).width||8.43)*7){offset-=(sheet.getColumn(column).width||8.43)*7;column++;}
  sheet.addImage(imageId,{tl:{nativeCol:column-1,nativeRow:start.row-1,nativeColOff:Math.round(offset*9525),nativeRowOff:Math.round((signature?2:0)*9525)},ext:{width,height},editAs:'oneCell'});
}

function fitSapEvidenceRows(sheet,range){
  const [start,end]=range.split(':').map(address=>sheet.getCell(address));
  // Four rows of 36 points reserve a fixed, moderate image area (144 points).
  for(let row=start.row;row<=end.row;row++)sheet.getRow(row).height=36;
  return rangeSize(sheet,range);
}

async function evidenceForRange(sheet,range,payload,fitImage=false,exactFrame=false){
  const imageSource=await evidenceImageSource(payload);
  try{
    if(!imageSource.source)throw new Error('La evidencia no tiene imagen disponible.');
    const image=await imageElement(imageSource.source),box=fitImage?fitSapEvidenceRows(sheet,range):exactFrame?rangeSize(sheet,range,0,0):rangeSize(sheet,range),scale=fitImage||exactFrame?Math.min(3,2400/box.width):Math.min(2,1000/box.width),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(box.width*scale));canvas.height=Math.max(1,Math.round(box.height*scale));
    const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);
    // Both SAP evidence frames use the same size and contain the complete photo.
    // Portrait captures of landscape documents are rotated to use the same orientation.
    const rotate=fitImage&&image.naturalHeight>image.naturalWidth;
    const sourceWidth=rotate?image.naturalHeight:image.naturalWidth,sourceHeight=rotate?image.naturalWidth:image.naturalHeight;
    const margin=Math.max(5,Math.round(Math.min(canvas.width,canvas.height)*.035)),availableWidth=canvas.width-margin*2,availableHeight=canvas.height-margin*2,imageScale=Math.min(availableWidth/sourceWidth,availableHeight/sourceHeight),width=sourceWidth*imageScale,height=sourceHeight*imageScale;
    if(rotate){context.save();context.translate(canvas.width/2,canvas.height/2);context.rotate(-Math.PI/2);context.drawImage(image,-height/2,-width/2,height,width);context.restore();}
    else context.drawImage(image,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
    return canvas.toDataURL('image/jpeg',.82);
  }finally{
    imageSource.revoke?.();
  }
}

function sapExportLayout(values){
  const rows=[['sap_coverGroup_material','sap_coverGroup_partNumber','sap_coverGroup_qty']];
  const indices=[...new Set(Object.keys(values).map(key=>key.match(/^sap_row_(\d+)_/)).filter(Boolean).map(match=>Number(match[1])))].sort((a,b)=>a-b);
  indices.forEach(index=>rows.push(['material','partNumber','qty'].map(field=>`sap_row_${index}_${field}`)));
  const footer=47+rows.length;
  const cells={sapFromLocation:'B44',sapToLocation:'B45',sapDeliveryDate:'E44',sapDeliveryTime:'G44',sapReturnStatus:'E45',sapReturnDate:'F45',sapReturnTime:'G45',sapNpiSignature:'A'+(footer+6),sapComments:'A'+(footer+8),sapReturnSignature:'A'+(footer+15)};
  rows.forEach((fields,index)=>fields.forEach((field,col)=>cells[field]=['A','C','F'][col]+(47+index)));
  const labels={A43:values.materialDeliveryMode==='noTrail'?'WH':'SAP',A44:'De Locacion:',A45:'A Locacion:',D44:'Requisition date',D45:'Material Status',A46:'Material',C46:'Part Number',F46:'QTY'};
  labels['A'+footer]='Material transfer evidence';
  labels['A'+(footer+5)]='Signature NPI';labels['A'+(footer+7)]='Comments';
  labels['A'+(footer+9)]=values.materialDeliveryMode==='noTrail'?'Devolution transfer evidence':'Devolution/Scrap transfer evidence';labels['A'+(footer+14)]=values.materialDeliveryMode==='noTrail'?'Signature NPI Devolution':'Signature NPI Devolution/Scrap';
  const merges=['A43:G43','B44:C44','B45:C45','E44:F44'];
  for(let row=46;row<footer;row++)merges.push('A'+row+':B'+row,'C'+row+':E'+row,'F'+row+':G'+row);
  for(const row of [footer,footer+5,footer+6,footer+7,footer+8,footer+9,footer+14,footer+15])merges.push('A'+row+':G'+row);
  merges.push('A'+(footer+1)+':G'+(footer+4));
  merges.push('A'+(footer+10)+':G'+(footer+13));
  return{cells,labels,merges,footer,start:43,end:footer+15,images:{sapEvidence:'A'+(footer+1)+':G'+(footer+4),sapReturnEvidence:'A'+(footer+10)+':G'+(footer+13)},signatures:{sapNpiSignature:'A'+(footer+6)+':G'+(footer+6),sapReturnSignature:'A'+(footer+15)+':G'+(footer+15)}};
}
function pfaRowAddress(address){return address.replace(/([A-Z]+)(\d+)/g,(_,col,row)=>col+(Number(row)>=25?Number(row)+10:Number(row)))}
function shiftPfaTargets(targets){return Object.fromEntries(Object.entries(targets).map(([key,value])=>[key,Array.isArray(value)?value.map(pfaRowAddress):pfaRowAddress(value)]))}
function insertPfaReturnRows(sheet,excelJs){
  if(excelJs){const model=sheet.model,previousMerges=[...model.merges];model.rows=JSON.parse(JSON.stringify(model.rows)).map(row=>({...row,number:row.number>=25?row.number+10:row.number,cells:row.cells.map(cell=>({...cell,address:pfaRowAddress(cell.address),...(cell.master?{master:pfaRowAddress(cell.master)}:{})}))}));model.merges=model.merges.map(pfaRowAddress);model.mergeCells=model.merges;for(const image of model.media||[]){const range=image.range;if(range?.tl?.nativeRow>=24){range.tl.nativeRow+=10;if(range.br)range.br.nativeRow+=10;}}for(const range of previousMerges)sheet.unMergeCells(range);sheet.model=model;for(const row of model.rows)for(const cell of row.cells)if(cell.style)sheet.getCell(cell.address).style=JSON.parse(JSON.stringify(cell.style));return;}
  for(const address of Object.keys(sheet).filter(key=>!key.startsWith('!')).sort((a,b)=>XLSX.utils.decode_cell(b).r-XLSX.utils.decode_cell(a).r)){const target=pfaRowAddress(address);if(target!==address){sheet[target]=sheet[address];delete sheet[address];}}
  sheet['!merges']=(sheet['!merges']||[]).map(range=>({s:{...range.s,r:range.s.r>=24?range.s.r+10:range.s.r},e:{...range.e,r:range.e.r>=24?range.e.r+10:range.e.r}}));
  if(sheet['!rows']){const rows=[];sheet['!rows'].forEach((row,index)=>rows[index>=24?index+10:index]=row);sheet['!rows']=rows;}
}
function stylePfaReturnRows(sheet,start,excelJs){
  if(!start)return;for(let row=start;row<=start+9;row++){const source=row===start?'A18':[start+1,start+3,start+8].includes(row)?'A19':'A20';
    if(excelJs){sheet.getRow(row).height=row>=start+4&&row<=start+7?36:row===start+9?65:24;for(let col=1;col<=7;col++){const cell=sheet.getCell(row,col);cell.value=null;cell.style=JSON.parse(JSON.stringify(sheet.getCell(source).style));}}
    else{sheet['!rows']=sheet['!rows']||[];sheet['!rows'][row-1]={hpt:row>=start+4&&row<=start+7?36:row===start+9?65:24};for(let col=0;col<7;col++)sheet[XLSX.utils.encode_cell({r:row-1,c:col})]={t:'s',v:'',s:JSON.parse(JSON.stringify(sheet[source]?.s||{}))};}
  }
}
function pfaProductionReference(values){return values.pfaProductionOrder?[values.pfaSerialNumber?'Serial: '+values.pfaSerialNumber:'','Orden de producción: '+values.pfaProductionOrder].filter(Boolean).join('\n'):values.pfaSerialNumber||''}
function exportConfig(type,values){
  const original=FORM_CONFIG[type];if(type!=='material')return original;
  const layout=sapExportLayout(values),withoutSap=object=>Object.fromEntries(Object.entries(object||{}).filter(([field])=>!field.startsWith('sap')&&!(values.materialDeliveryMode==='noTrail'&&field==='pfa_adjustmentValidation_qty')));
  if(values.pfaProductionOrder)layout.labels.D22='Serial number / Orden de producción';
  const pfaReturn=values.materialDeliveryMode==='noTrail'&&values.appliesPfa!=='0';
  if(pfaReturn){layout.cells=shiftPfaTargets(layout.cells);layout.images=shiftPfaTargets(layout.images);layout.signatures=shiftPfaTargets(layout.signatures);layout.labels=Object.fromEntries(Object.entries(layout.labels).map(([address,label])=>[pfaRowAddress(address),label]));layout.merges=layout.merges.map(pfaRowAddress);layout.footer+=10;layout.end+=10;layout.start=53;}
  if(values.materialDeliveryMode==='noTrail'){
    Object.assign(layout.labels,{A22:'Input Scan',A23:'Packaging',A24:'',B24:'',F19:'Evidence'});
    Object.assign(layout.cells,{pfa_inputScan_qty:'B22',pfa_packaging_qty:'B23'});
  }
  if(pfaReturn){
    const start=25;layout.pfaReturnStart=start;
    Object.assign(layout.cells,{pfaReturnStatus:'A'+(start+2),pfaReturnDate:'C'+(start+2),pfaReturnTime:'F'+(start+2),pfaReturnSignature:'A'+(start+9)});
    Object.assign(layout.labels,{D19:'Requisition date',['A'+start]:'PFA Return',['A'+(start+1)]:'Return status',['C'+(start+1)]:'Return date',['F'+(start+1)]:'Return time',['A'+(start+3)]:'Return evidence PFA',['A'+(start+8)]:'Signature return PFA'});
    for(const row of [start,start+3,start+8,start+9])layout.merges.push('A'+row+':G'+row);
    for(const row of [start+1,start+2])layout.merges.push('A'+row+':B'+row,'C'+row+':E'+row,'F'+row+':G'+row);
    const imageRange='A'+(start+4)+':G'+(start+7);layout.merges.push(imageRange);layout.images.pfaReturnEvidence=imageRange;layout.signatures.pfaReturnSignature='A'+(start+9)+':G'+(start+9);
  }
  const baseTargets=object=>pfaReturn?shiftPfaTargets(withoutSap(object)):withoutSap(object);
  return{...original,cells:{...baseTargets(original.cells),...layout.cells},images:{...baseTargets(original.images),...layout.images},signatures:{...baseTargets(original.signatures),...layout.signatures},sap:layout};
}
function appendSapSection(sheet,layout){
  for(let row=layout.start;row<=layout.end;row++){
    sheet.getRow(row).height=row===layout.start?sheet.getRow(7).height:24;
    for(let col=1;col<=7;col++){
      const cell=sheet.getCell(row,col);cell.value=null;
      cell.style=JSON.parse(JSON.stringify(sheet.getCell(row===layout.start?7:10,col).style));
      cell.font={...cell.font,name:'Comfortaa',size:10};
      cell.alignment={wrapText:true,horizontal:'center',vertical:'middle'};
      if(row>=layout.start+4&&row<layout.footer)cell.fill={type:'pattern',pattern:'none'};
    }
  }
  for(let col=1;col<=7;col++)sheet.getCell(layout.start+3,col).style=JSON.parse(JSON.stringify(sheet.getCell('D'+(layout.start+2)).style));
  for(let col=1;col<=7;col++){const cell=sheet.getCell(layout.start+3,col);cell.font={...cell.font,name:'Comfortaa',size:10,bold:true};cell.alignment={wrapText:true,horizontal:'center',vertical:'middle'};}
  stylePfaReturnRows(sheet,layout.pfaReturnStart,true);
  layout.merges.forEach(range=>sheet.mergeCells(range));
  Object.entries(layout.labels).forEach(([address,label])=>{sheet.getCell(address).value=label;sheet.getCell(address).font={...sheet.getCell(address).font,bold:true};});
  for(const [address,label] of Object.entries(layout.labels)){
    if(!['Material transfer evidence','Signature NPI','Comments','Devolution/Scrap transfer evidence','Signature NPI Devolution/Scrap','Devolution transfer evidence','Signature NPI Devolution'].includes(label))continue;
    const row=sheet.getCell(address).row;
    for(let col=1;col<=7;col++){const cell=sheet.getCell(row,col);cell.fill=JSON.parse(JSON.stringify(sheet.getCell('D'+(layout.start+2)).fill));cell.font={...JSON.parse(JSON.stringify(sheet.getCell('D'+(layout.start+2)).font)),name:'Comfortaa',size:10,bold:true};}
  }
  for(const address of ['D'+(layout.start+1),'D'+(layout.start+2)])sheet.getCell(address).border=Object.fromEntries(['top','bottom','left','right'].map(side=>[side,{style:'thin',color:{argb:'FF52756C'}}]));
  for(let row=layout.start;row<=layout.end;row++)for(let col=1;col<=7;col++){
    const cell=sheet.getCell(row,col),border={...cell.border};
    for(const [side,edge] of Object.entries(border))if(edge?.style)border[side]={...edge,color:{argb:'FF52756C'}};
    for(const [side,outer] of Object.entries({top:row===layout.start,bottom:row===layout.end,left:col===1,right:col===7}))if(outer)border[side]={style:'medium',color:{argb:'FF086B58'}};
    cell.style={...cell.style,border};
  }
  for(let col=1;col<=7;col++)sheet.getCell(layout.start,col).font={...sheet.getCell(layout.start,col).font,name:'Arial',size:12};
  for(const start of [layout.footer+1,layout.footer+10])for(let row=start;row<start+4;row++)sheet.getRow(row).height=36;
  sheet.getRow(layout.footer+6).height=65;sheet.getRow(layout.footer+15).height=65;
  sheet.getRow(layout.footer+8).height=48;
  if(layout.pfaReturnStart){for(let row=layout.pfaReturnStart+4;row<=layout.pfaReturnStart+7;row++)sheet.getRow(row).height=36;sheet.getRow(layout.pfaReturnStart+9).height=65;}
  sheet.pageSetup.printArea='A1:G'+layout.end;
  sheet.pageSetup.fitToPage=true;sheet.pageSetup.fitToWidth=1;sheet.pageSetup.fitToHeight=0;
}

export async function generateExcel(type,values,sourceBuffer){
  let buffer=sourceBuffer;
  if(!buffer){const response=await fetch(FORM_CONFIG[type].template);if(!response.ok)throw new Error('No se encontró la plantilla Excel.');buffer=await response.arrayBuffer()}
  if(window.ExcelJS){
    const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(buffer);const sheet=workbook.worksheets[0],config=exportConfig(type,values);
    if(type==='material'){if(config.sap.pfaReturnStart)insertPfaReturnRows(sheet,true);appendSapSection(sheet,config.sap);}
    for(const target of Object.values(config.cells)){for(const address of(Array.isArray(target)?target:[target]))sheet.getCell(address).value=null}
    for(const[field,target]of Object.entries(config.cells)){
      if(values[field]===undefined||values[field]==='')continue;
      const addresses=Array.isArray(target)?target:[target],payload=parsePayload(values[field]);
      if(payload?.kind==='signature-request')continue;
      for(const address of addresses){
        const cell=sheet.getCell(address);
        if(payload?.kind==='signature'){
          cell.value=[payload.employeeNumber,payload.fullName].filter(Boolean).join(' · ');cell.note=`Firma digital | ${payload.department} | ${payload.signedAt} | ${payload.method}`;cell.alignment={...cell.alignment,horizontal:'center',vertical:field.startsWith('sap')?'middle':'bottom',wrapText:true};
          if(payload.dataUrl&&field.startsWith('sap')){const imageId=workbook.addImage({base64:payload.dataUrl,extension:'png'});addSapImage(sheet,imageId,config.signatures[field],{signature:true});}
          else if(payload.dataUrl){const imageId=workbook.addImage({base64:payload.dataUrl,extension:'png'}),match=address.match(/^([A-Z]+)(\d+)$/),box=rangeSize(sheet,config.signatures?.[field]||address,0,0),height=Math.min(70,box.height*.72),width=Math.min(box.width*.84,height*(700/220));let column=0;for(const char of match[1])column=column*26+char.charCodeAt(0)-64;const firstColumnWidth=(sheet.getColumn(column).width||8.43)*7,columnOffset=Math.max(.04,(box.width-width)/2/firstColumnWidth);sheet.addImage(imageId,{tl:{col:column-1+columnOffset,row:Number(match[2])-1+.02},ext:{width,height},editAs:'oneCell'})}
        }else{
          const rawValue=['pfaSerialNumber','pfaProductionOrder'].includes(field)?pfaProductionReference(values):field==='pfaReturnStatus'?({pending:'Pendiente',returned:'Devolucion'}[values[field]]||values[field]):field==='sapReturnStatus'?({pending:'Pendiente',returned:'Devolucion',scrap:'Scrap'}[values[field]]||values[field]):field==='efmReturnDate'?resolveReturnValue(values,'efm'):field==='qmReturnDate'?resolveReturnValue(values,'qm'):values[field];
          cell.value=field.toLowerCase().endsWith('selected')?'X':String(rawValue);
        }
      }
    }
    for(const[field,range]of Object.entries(config.images||{})){
      const payload=parsePayload(values[field]);if(payload?.kind!=='evidence'||(!payload.dataUrl&&!payload.fileId&&!payload.photoFileId))continue;
      const pfaFrame=values.materialDeliveryMode==='noTrail'&&['pfaEvidence','pfaReturnEvidence'].includes(field);
      const imageId=workbook.addImage({base64:await evidenceForRange(sheet,range,payload,(field==='sapEvidence'||field==='sapReturnEvidence'),pfaFrame),extension:'jpeg'});if(field.startsWith('sap')||pfaFrame)addSapImage(sheet,imageId,range);else sheet.addImage(imageId,range);
    }
    for(const [tab,title,field] of evidenceSheets(type,values)){
      const payload=parsePayload(values[field]);
      if(payload?.kind==='evidence'&&(payload.dataUrl||payload.fileId||payload.photoFileId)){
        const attachment=workbook.addWorksheet(tab);
        for(let column=1;column<=7;column++)attachment.getColumn(column).width=14;
        for(let row=1;row<=30;row++)attachment.getRow(row).height=24;
        attachment.mergeCells('A1:G1');
        attachment.getCell('A1').value=title;
        attachment.getCell('A1').font={name:'Arial',size:14,bold:true};
        const range='A3:G30';
        const imageId=workbook.addImage({base64:await evidenceForRange(attachment,range,payload,true),extension:'jpeg'});
        attachment.addImage(imageId,range);
        attachment.pageSetup={orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:1,printArea:'A1:G30'};
      }
    }
    const bytes=await workbook.xlsx.writeBuffer(),fileName=generatedFileName(type,values);return new File([bytes],fileName,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  }
  const config=exportConfig(type,values);
  if(evidenceSheets(type,values).some(([, ,field])=>parsePayload(values[field])))throw new Error('El generador de imágenes para Excel no está disponible.');
  if(Object.keys(config.images||{}).some(field=>{const payload=parsePayload(values[field]);return payload?.dataUrl||payload?.fileId||payload?.photoFileId}))throw new Error('El generador de imágenes para Excel no está disponible.');
  if(!window.XLSX)throw new Error('El generador de Excel no está disponible.');
  const workbook=XLSX.read(buffer,{type:'array',cellStyles:true,cellDates:true}),sheet=workbook.Sheets[workbook.SheetNames[0]];
  if(type==='material'){
    const layout=config.sap;
    if(layout.pfaReturnStart)insertPfaReturnRows(sheet,false);
    stylePfaReturnRows(sheet,layout.pfaReturnStart,false);
    sheet['!merges']=[...(sheet['!merges']||[]),...layout.merges.map(range=>XLSX.utils.decode_range(range))];
    for(let row=layout.start;row<=layout.end;row++)for(let col=0;col<7;col++){
      const address=XLSX.utils.encode_cell({r:row-1,c:col}),source=XLSX.utils.encode_cell({r:row===layout.start?6:9,c:col});
      const style=JSON.parse(JSON.stringify(sheet[source]?.s||{}));
      style.font={...style.font,name:'Comfortaa',sz:10,color:style.font?.color||{rgb:row===layout.start?'FFFFFF':col>=3?'173B33':'1F2937'}};
      style.alignment={horizontal:'center',vertical:'center',wrapText:true};
      if(row>=layout.start+4&&row<layout.footer){style.patternType='none';delete style.fgColor;delete style.bgColor;}
      sheet[address]={t:'s',v:'',s:style};
    }
    for(let col=0;col<7;col++)sheet[XLSX.utils.encode_cell({r:layout.start+2,c:col})].s=sheet['D'+(layout.start+2)].s;
    Object.entries(layout.labels).forEach(([address,value])=>sheet[address]={...sheet[address],t:'s',v:value});
    for(const [address,label] of Object.entries(layout.labels)){
      if(!['Material transfer evidence','Signature NPI','Comments','Devolution/Scrap transfer evidence','Signature NPI Devolution/Scrap','Devolution transfer evidence','Signature NPI Devolution'].includes(label))continue;
      const row=XLSX.utils.decode_cell(address).r;
      for(let col=0;col<7;col++){
        const cell=sheet[XLSX.utils.encode_cell({r:row,c:col})];
        cell.s=JSON.parse(JSON.stringify(sheet['D'+(layout.start+2)].s));
        cell.s.font={...cell.s.font,name:'Comfortaa',sz:10,bold:true};
      }
    }
    for(const address of ['D'+(layout.start+1),'D'+(layout.start+2)])sheet[address].s={...sheet[address].s,border:Object.fromEntries(['top','bottom','left','right'].map(side=>[side,{style:'thin',color:{rgb:'52756C'}}]))};
    for(let row=layout.start;row<=layout.end;row++)for(let col=0;col<7;col++){
      const cell=sheet[XLSX.utils.encode_cell({r:row-1,c:col})],border={...cell.s?.border};
      for(const [side,edge] of Object.entries(border))if(edge?.style)border[side]={...edge,color:{rgb:'52756C'}};
      for(const [side,outer] of Object.entries({top:row===layout.start,bottom:row===layout.end,left:col===0,right:col===6}))if(outer)border[side]={style:'medium',color:{rgb:'086B58'}};
      cell.s={...cell.s,border};
    }
    for(let col=0;col<7;col++){
      const cell=sheet[XLSX.utils.encode_cell({r:layout.start-1,c:col})];
      cell.s.font={...cell.s.font,name:'Arial',sz:12};
    }
    sheet['!ref']='A1:G'+layout.end;
  }
  for(const target of Object.values(config.cells)){for(const address of(Array.isArray(target)?target:[target]))if(sheet[address])sheet[address].v=''}
  Object.entries(config.cells).forEach(([field,target])=>{if(values[field]===undefined||values[field]==='')return;const addresses=Array.isArray(target)?target:[target],rawValue=['pfaSerialNumber','pfaProductionOrder'].includes(field)?pfaProductionReference(values):field==='pfaReturnStatus'?({pending:'Pendiente',returned:'Devolucion'}[values[field]]||values[field]):field==='sapReturnStatus'?({pending:'Pendiente',returned:'Devolucion',scrap:'Scrap'}[values[field]]||values[field]):field==='efmReturnDate'?resolveReturnValue(values,'efm'):field==='qmReturnDate'?resolveReturnValue(values,'qm'):values[field],value=field.toLowerCase().endsWith('selected')?'X':String(rawValue);addresses.forEach(address=>{sheet[address]={...(sheet[address]||{}),t:'s',v:value}})});
  const fileName=generatedFileName(type,values),bytes=XLSX.write(workbook,{type:'array',cellStyles:true,bookType:'xlsx'});
  return new File([bytes],fileName,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

export function downloadFile(file){const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
