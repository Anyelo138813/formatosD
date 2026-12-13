// Browser drafts include photographs and remain available after a reload.
export async function initFormDrafts(configs){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('er-form-drafts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  }).catch(()=>null);
  function store(mode,action){
    if(!db)return Promise.reject(new Error('El almacenamiento del navegador no está disponible.'));
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction('drafts',mode);
      const request=action(transaction.objectStore('drafts'));
      transaction.oncomplete=()=>resolve(request.result);
      transaction.onerror=()=>reject(transaction.error);
      transaction.onabort=()=>reject(transaction.error);
    });
  }
  const states=new Map();
  for(const config of configs){
    const state={config,last:'',timer:null,baseline:null,generation:0,busy:false,queue:Promise.resolve()};
    states.set(config.type,state);
    const draft=await store('readonly',table=>table.get(config.type)).catch(()=>null);
    if(draft){config.restore(draft.values);config.setEditing(draft.editing);}
    state.last=JSON.stringify({values:config.collect(),editing:config.getEditing()});
    config.status.textContent=!db?'Autoguardado no disponible. Usa Guardar avance para guardar en Engineering Reports.':draft?'Avance recuperado de este navegador.':'Autoguardado en este navegador. Usa Guardar avance para guardarlo en Engineering Reports.';
    if(config.type==='engineeringReport'){
      state.baseline=JSON.stringify(config.collect());
      if(!draft)config.status.textContent='Con un rolling o modelo seleccionado, los cambios se guardan cada 30 segundos.';
    }
    const schedule=()=>{clearTimeout(state.timer);state.timer=setTimeout(()=>persist(state),300);};
    ['input','change','click'].forEach(event=>config.form.addEventListener(event,schedule));
  }
  async function persist(state,force=false){
    try{
      const {config}=state;
      const draft={values:config.collect(),editing:config.getEditing()};
      const json=JSON.stringify(draft);
      if(!force&&json===state.last)return;
      state.last=json;
      if(!db)return;
      state.queue=state.queue.catch(()=>{}).then(()=>store('readwrite',table=>table.put(draft,config.type)));
      await state.queue;
      if(!state.busy)config.status.textContent='Avance guardado automáticamente en este navegador.';
    }catch(error){
      state.last='';
      state.config.status.textContent='No se pudo autoguardar en este navegador. Usa Guardar avance: '+error.message;
    }
  }
  // Also capture asynchronous photo preparation and programmatic form changes.
  setInterval(()=>states.forEach(state=>persist(state)),1500);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)states.forEach(state=>persist(state));});
  window.addEventListener('pagehide',()=>states.forEach(state=>persist(state)));
  const api={
    async recover(type,id){
      const state=states.get(type);
      if(!state)return null;
      const editing=state.config.getEditing();
      if(editing?.id===id)return {values:structuredClone(state.config.collect()),editing};
      const draft=await store('readonly',table=>table.get(type)).catch(()=>null);
      return draft?.editing?.id===id?draft:null;
    },
    async checkpoint(type){
      const state=states.get(type);
      state.generation++;
      if(type==='engineeringReport')state.baseline=JSON.stringify(state.config.collect());
      await persist(state,true);
    },
    async save(type,status='draft',snapshot){
      const state=states.get(type),{config}=state;
      if(state.busy)throw new Error('Espera a que termine el guardado actual.');
      const values=snapshot||config.collect();
      if(!values.rollingNumber&&!values.internalModel)throw new Error('Selecciona un rolling o un modelo antes de guardar en Engineering Reports.');
      const generation=state.generation;
      const savedValues=JSON.stringify(values);
      const editing=config.getEditing();
      state.busy=true;
      const buttons=[...config.form.querySelectorAll('button')];
      const disabled=buttons.map(button=>button.disabled);
      const saveButton=document.getElementById(config.button);
      const originalLabel=saveButton?.textContent;
      function showSaving(element,message){
        element.textContent=message;
        const spinner=document.createElement('span');
        spinner.className='er-save-spinner';
        spinner.setAttribute('aria-hidden','true');
        element.prepend(spinner);
      }
      buttons.forEach(button=>{button.disabled=true;});
      config.form.setAttribute('aria-busy','true');
      if(saveButton)showSaving(saveButton,'Guardando…');
      showSaving(config.status,'Guardando avance en Engineering Reports…');
      await persist(state,true);
      try{
        const saved=await globalThis.ErReportStorage.save({id:editing?.id,type,status,name:config.fileName(values),values,expectedVersion:editing?.version||0},{onProgress:progress=>{
          showSaving(config.status,progress.stage==='photos'?`Subiendo fotos: ${progress.completed} de ${progress.total}…`:'Guardando reporte…');
        }});
        config.saved(saved);
        if(state.generation!==generation)return saved;
        config.setEditing({id:saved.id,version:saved.version});
        await persist(state,true);
        config.status.textContent='Avance guardado en Engineering Reports.';
        if(type==='engineeringReport')state.baseline=savedValues;
        return saved;
      }catch(error){
        config.status.textContent='No se pudo guardar en Engineering Reports. La captura sigue en pantalla. '+error.message;
        throw error;
      }finally{
        state.busy=false;
        config.form.removeAttribute('aria-busy');
        if(saveButton)saveButton.textContent=originalLabel;
        buttons.forEach((button,index)=>{button.disabled=disabled[index];});
      }
    }
  };
  const er=states.get('engineeringReport');
  if(er)setInterval(()=>{
    if(er.busy)return;
    const values=er.config.collect();
    if((values.rollingNumber||values.internalModel)&&JSON.stringify(values)!==er.baseline){
      api.save('engineeringReport','draft',values).catch(()=>{}); // save displays the error in the form.
    }
  },30_000);
  return api;
}
