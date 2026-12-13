/* Embed photographs as native Excel drawings without rewriting the template. */
(function(global){
  const relNs='http://schemas.openxmlformats.org/package/2006/relationships';
  const docRel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));

  function collect(samples){
    const photos=[];
    samples.forEach((sample,index)=>{
      const add=(evidence,inspection,port='',item='')=>{
        if(!evidence || !(evidence.hasPhoto||evidence.photoData||evidence.photoFileId||evidence.photoName))return;
        photos.push({sampleIndex:index,item,evidence,label:`Muestra ${index+1} | ${sample.modelName||''} | ${sample.trialSampleSn||''} | ${inspection}${port?' | '+port:''}`});
      };
      const addEvidenceSet=(evidence,inspection,port='',item='')=>{
        add(evidence,inspection,port,item);
        (evidence?.additionalPhotos||[]).forEach((photo,photoIndex)=>{
          add(photo,`${inspection} / Imagen ${photoIndex+2}`,port,item);
        });
      };
      add({...sample.imageEvidence,photoData:sample.image||sample.imageEvidence?.photoData},'Fotografia general');
      (sample.checklist||[]).forEach(item=>{
        addEvidenceSet(item,`${item.group||''} / ${item.item}`,'',item.item);
        (item.hdmiImages||[]).forEach(photo=>addEvidenceSet(photo,item.item,photo.port,item.item));
      });
    });
    return photos;
  }

  async function prepare(photo){
    const evidence=photo.evidence;
    let source=evidence.photoData;
    let objectUrl;
    try{
      if(!source&&evidence.photoFileId){
        const imageResponse=await fetch(`/api/files/${encodeURIComponent(evidence.photoFileId)}/url?download=1`,{cache:'no-store'});
        if(!imageResponse.ok){
          const result=await imageResponse.json().catch(()=>({}));
          throw new Error(result.message||`No se pudo descargar la foto guardada (HTTP ${imageResponse.status})`);
        }
        source=objectUrl=URL.createObjectURL(await imageResponse.blob());
      }
      if(!source)throw new Error('El registro solo contiene el nombre; vuelve a adjuntar la fotografia');
      const img=new Image();
      await new Promise((resolve,reject)=>{
        img.onload=resolve;
        img.onerror=()=>reject(new Error('Fotografia ilegible o formato no compatible'));
        img.src=source;
      });
      const scale=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const displayScale=Math.min(1,760/canvas.width,400/canvas.height);
      return {...photo,base64:canvas.toDataURL('image/jpeg',.9).split(',')[1],width:Math.round(canvas.width*displayScale),height:Math.round(canvas.height*displayScale)};
    }catch(error){
      throw new Error(`${photo.label}: ${error.message}`);
    }finally{
      if(objectUrl)URL.revokeObjectURL(objectUrl);
    }
  }

  // OneCellAnchor: https://learn.microsoft.com/dotnet/api/documentformat.openxml.drawing.spreadsheet.onecellanchor
  async function embed(data,sheetNumber,photos){
    if(!photos.length)return data;
    const zip=await global.JSZip.loadAsync(data);
    const sheetPath=`xl/worksheets/sheet${sheetNumber}.xml`;
    let sheet=await zip.file(sheetPath).async('string');
    if(/<(?:\w+:)?drawing\b/.test(sheet))throw new Error('La hoja de fotografias ya contiene dibujos');
    let suffix=1;
    while(zip.file(`xl/drawings/npiPhotos${suffix}.xml`))suffix++;
    const drawing=`npiPhotos${suffix}`;
    const anchors=[],relationships=[];
    photos.forEach((photo,index)=>{
      if(!Number.isInteger(photo.row)||photo.row<1)throw new Error(`Posicion de fotografia invalida: ${photo.label}`);
      const id=index+1,name=`${drawing}_${id}.jpg`,cx=photo.width*9525,cy=photo.height*9525;
      zip.file(`xl/media/${name}`,photo.base64,{base64:true});
      relationships.push(`<Relationship Id="rId${id}" Type="${docRel}/image" Target="../media/${name}"/>`);
      anchors.push(`<xdr:oneCellAnchor><xdr:from><xdr:col>${photo.col ?? 23}</xdr:col><xdr:colOff>${(photo.x||0)*9525}</xdr:colOff><xdr:row>${photo.row-1}</xdr:row><xdr:rowOff>${Math.round((photo.y||0)*9525)}</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="Foto ${id}" descr="${xml(photo.label)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`);
    });
    zip.file(`xl/drawings/${drawing}.xml`,`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${docRel}">${anchors.join('')}</xdr:wsDr>`);
    zip.file(`xl/drawings/_rels/${drawing}.xml.rels`,`<Relationships xmlns="${relNs}">${relationships.join('')}</Relationships>`);
    const relPath=`xl/worksheets/_rels/sheet${sheetNumber}.xml.rels`;
    let rels=zip.file(relPath)?await zip.file(relPath).async('string'):`<Relationships xmlns="${relNs}"></Relationships>`;
    rels=rels.replace(/<Relationships([^>]*)\/>/,'<Relationships$1></Relationships>');
    let relId='rIdNpiPhotos';
    while(rels.includes(`Id="${relId}"`))relId+='1';
    rels=rels.replace('</Relationships>',`<Relationship Id="${relId}" Type="${docRel}/drawing" Target="../drawings/${drawing}.xml"/></Relationships>`);
    zip.file(relPath,rels);
    const drawingTag=`<drawing xmlns:r="${docRel}" r:id="${relId}"/>`;
    sheet=sheet.replace('</worksheet>',`${drawingTag}</worksheet>`);
    zip.file(sheetPath,sheet);
    let types=await zip.file('[Content_Types].xml').async('string');
    let added=`<Override PartName="/xl/drawings/${drawing}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`;
    photos.forEach((_,index)=>{added+=`<Override PartName="/xl/media/${drawing}_${index+1}.jpg" ContentType="image/jpeg"/>`;});
    types=types.replace('</Types>',`${added}</Types>`);
    zip.file('[Content_Types].xml',types);
    return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
  }

  async function addToWorkbook(workbook,samples,sheets,rowByItem){
    const entries=collect(samples),batches=[];
    const templateZip=await global.JSZip.loadAsync(await workbook.outputAsync({type:'uint8array'}));
    const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
    for(let index=0;index<samples.length;index++){
      const sheet=sheets[index],groups=new Map();
      const number=workbook.sheets().indexOf(sheet)+1;
      const sheetXml=await templateZip.file(`xl/worksheets/sheet${number}.xml`).async('string');
      const defaultHeight=Number(sheetXml.match(/defaultRowHeight="([\d.]+)"/)?.[1]||15);
      const defaultWidth=Number(sheetXml.match(/defaultColWidth="([\d.]+)"/)?.[1]||8.43);
      const rowPixels=row=>(sheet.row(row).height()??defaultHeight)/.75;
      const columnPixels=Math.floor((sheet.column('X').width()??defaultWidth)*7+5);
      const merges=[...sheetXml.matchAll(/<mergeCell\b[^>]*ref="X(\d+):X(\d+)"/g)].map(match=>({start:Number(match[1]),end:Number(match[2])}));
      if(!sheet.cell('X9').value())sheet.cell('X9').value('Image');
      let lastRow=Math.max(129,sheet.usedRange().endCell().rowNumber());
      const sheetEntries=entries.filter(photo=>photo.sampleIndex===index).flatMap(entry=>{
        const mapping=rowByItem[normalize(entry.item)];
        return typeof mapping==='function'
          ? mapping(entry.evidence).map(row=>({...entry,targetRow:row}))
          : [entry];
      });
      for(const entry of sheetEntries){
        const key=entry.item||'Fotografia general';
        const mapped=entry.targetRow ?? rowByItem[normalize(entry.item)];
        const mappedRows=(Array.isArray(mapped)?mapped:[mapped]).filter(value=>Number.isInteger(value)&&value>0);
        const row=mappedRows[0] || (groups.get(key)?.row ?? (lastRow+=2));
        const merged=merges.find(range=>range.start<=row&&range.end>=row);
        const region=merged?.start??row;
        const groupKey=mapped?String(region):key;
        if(!groups.has(groupKey))groups.set(groupKey,{row:region,end:Math.max(merged?.end??row,...mappedRows),mapped:!!mappedRows.length,label:key,entries:[]});
        groups.get(groupKey).entries.push(entry);
      }
      const photos=[];
      for(const [label,group] of groups){
        const row=group.row;
        const end=group.end;
        if(!group.mapped)sheet.cell(`W${row}`).value(group.label);
        const across=group.entries.length>1?2:1,gap=2;
        let availableHeight=0;
        for(let r=row;r<=end;r++)availableHeight+=rowPixels(r);
        const width=Math.max(1,(columnPixels-gap*(across+1))/across);
        const down=Math.ceil(group.entries.length/across);
        const boxHeight=Math.max(1,(availableHeight-gap*(down+1))/down);
        for(let i=0;i<group.entries.length;i++){
          const photo=await prepare(group.entries[i]);
          const scale=Math.min(1,width/photo.width,boxHeight/photo.height);
          photo.width=Math.round(photo.width*scale);photo.height=Math.round(photo.height*scale);
          photo.col=23;photo.x=gap+(i%across)*(width+gap);
          let offset=gap+Math.floor(i/across)*(boxHeight+gap),anchorRow=row;
          while(anchorRow<end&&offset>=rowPixels(anchorRow)){offset-=rowPixels(anchorRow);anchorRow++;}
          photo.row=anchorRow;photo.y=offset;
          photos.push(photo);
        }
      }
      batches.push({number:workbook.sheets().indexOf(sheet)+1,photos});
    }
    let data=await workbook.outputAsync({type:'uint8array'});
    for(const batch of batches)data=await embed(data,batch.number,batch.photos);
    return new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }
  global.NpiExcelPhotos={collect,prepare,embed,addToWorkbook};
})(globalThis);
