/* ER and Annex save progress directly to PostgreSQL and R2. */
(function(global){
  async function request(url, options={}){
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
    let text='',result;
    if(typeof response.text==='function')text=await response.text();
    else if(typeof response.json==='function'){result=await response.json();text=JSON.stringify(result);}
    if(response.status===413||/request entity too large|payload too large|FUNCTION_PAYLOAD_TOO_LARGE/i.test(text)){
      throw new Error('Las fotografias superan el tamaño permitido. Tu captura sigue en pantalla; reduce las fotos e intenta guardar de nuevo.');
    }
    try{result=result||JSON.parse(text);}catch{
      throw new Error(`El servidor devolvio una respuesta inesperada (HTTP ${response.status}). Tu captura sigue en pantalla; intenta guardar de nuevo.`);
    }
    if(!result||typeof result!=='object')throw new Error('El servidor no confirmo el guardado. Tu captura sigue en pantalla.');
    if(!response.ok||!result.ok)throw new Error(result.message||`HTTP ${response.status}`);
    return result;
  }
  let authentication;
  async function ensureSession(){
    if(authentication)return authentication;
    authentication=(async()=>{
      if((await request('/api/auth/status')).authenticated)return;
      const password=prompt('Ingresa la contrasena de captura de Misjudgment para guardar el reporte:');
      if(!password)throw new Error('Guardado cancelado. Tu captura sigue en esta pantalla.');
      await request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
    })();
    try{await authentication;}finally{authentication=null;}
  }
  async function list(type){
    const reports=[];
    let offset=0;
    do{
      const result=await request(`/api/er-reports?type=${encodeURIComponent(type)}&offset=${offset}`);
      reports.push(...result.reports);offset=result.nextOffset;
    }while(offset!==null);
    return reports;
  }
  async function get(id,{version}={}){return(await request(`/api/er-reports?id=${encodeURIComponent(id)}${version?`&version=${encodeURIComponent(version)}`:''}`)).report;}
  async function history(id){return request(`/api/er-reports?id=${encodeURIComponent(id)}&history=1`);}
  async function restore(id,version,expectedVersion){return(await request('/api/er-reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'restore',id,version,expectedVersion})})).report;}
  async function remove(id){
    await ensureSession();
    return request(`/api/er-reports?id=${encodeURIComponent(id)}`,{method:'DELETE'});
  }
  function lineName(values){
    const match=String(values.line||values.trialRunLine||'L1').toUpperCase().match(/^(?:MA|L)\s*0?(\d{1,2})$/);
    return match&&Number(match[1])>=1&&Number(match[1])<=14?`L${Number(match[1])}`:'L1';
  }
  async function resizeEvidence(data){
    // Camera originals can exceed the API limit even when uploaded one at a time.
    if(data.length<=1400000)return data;
    const image=new Image();
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('No se pudo preparar una fotografia. Tu captura sigue en pantalla.'));image.src=data;});
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d');
    if(!context)throw new Error('No se pudo preparar una fotografia. Tu captura sigue en pantalla.');
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.82,.7,.55,.4]){
      const resized=canvas.toDataURL('image/jpeg',quality);
      if(resized.length<=1400000)return resized;
    }
    throw new Error('Una fotografia sigue siendo demasiado grande. Selecciona una imagen mas pequeña e intenta guardar de nuevo.');
  }
  function countPendingImages(value){
    if(!value||typeof value!=='object')return 0;
    return Object.entries(value).reduce((count,[key,data])=>{
      if(['photoData','dataUrl','image'].includes(key)&&typeof data==='string'&&data.startsWith('data:image/')){
        return count+(key==='dataUrl'&&value.photoFileId?0:1);
      }
      return count+countPendingImages(data);
    },0);
  }
  async function uploadImages(value,id,type,line,progress){
    if(!value||typeof value!=='object')return;
    for(const key of Object.keys(value)){
      const data=value[key];
      if(['photoData','dataUrl','image'].includes(key)&&typeof data==='string'&&data.startsWith('data:image/')){
        if(key==='dataUrl'&&value.photoFileId){value[key]='';continue;}
        progress.onProgress?.({stage:'photos',completed:progress.completed,total:progress.total});
        const prepared=await resizeEvidence(data);
        const match=prepared.match(/^data:(image\/(?:jpeg|png|webp));base64,([\s\S]+)$/);
        if(!match)throw new Error('Formato de fotografia no compatible. Usa JPG, PNG o WebP.');
        const ext=match[1]==='image/jpeg'?'jpg':match[1].split('/')[1];
        const result=await request('/api/files/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          related_record_id:id,related_record_type:type,record_id:id,line,file_category:'er_evidence',
          original_name:`evidence.${ext}`,mime_type:match[1],file_size:Math.ceil(match[2].length*3/4),data:match[2],uploaded_by:'ER'
        })});
        if(!result.file?.id)throw new Error('La fotografia no recibio confirmacion de guardado.');
        const evidence={hasPhoto:true,photoStorage:'r2',photoFileId:result.file.id,photoName:value.photoName||value.name||`evidence.${ext}`};
        if(key==='image')value.imageEvidence=evidence;
        else Object.assign(value,evidence);
        value[key]='';
        progress.completed++;
        progress.onProgress?.({stage:'photos',completed:progress.completed,total:progress.total});
      }else if(data&&typeof data==='object')await uploadImages(data,id,type,line,progress);
    }
  }
  async function save(record,{onProgress}={}){
    const id=record.id||crypto.randomUUID();
    const values=structuredClone(record.values);
    await uploadImages(values,id,record.type,lineName(values),{completed:0,total:countPendingImages(values),onProgress});
    onProgress?.({stage:'report'});
    const result=await request('/api/er-reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...record,id,values})});
    return {...result.report,values,summaryOnly:false};
  }
  async function hydrateImageValue(value){
    if(!value||typeof value!=='object')return;
    if(!value.dataUrl&&value.photoFileId){
      const response=await fetch(`/api/files/${encodeURIComponent(value.photoFileId)}/url?download=1`,{credentials:'same-origin',cache:'no-store'});
      if(!response.ok){
        const result=await response.json().catch(()=>({}));
        throw new Error(result.message||`No se pudo recuperar una fotografia del reporte (HTTP ${response.status}).`);
      }
      const blob=await response.blob();
      value.dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
    }
    for(const child of Object.values(value)){
      if(child&&typeof child==='object')await hydrateImageValue(child);
    }
  }
  async function valuesWithImages(values){
    const copy=structuredClone(values);
    await hydrateImageValue(copy);
    return copy;
  }
  async function engineeringValues(values){return valuesWithImages(values);}
  global.ErReportStorage={list,get,save,remove,history,restore,ensureSession,engineeringValues,valuesWithImages};
})(globalThis);
