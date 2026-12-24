const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const API_ORIGIN=process.env.SMOKE_API || 'http://127.0.0.1:8000';
const API=API_ORIGIN+'/api/v1';
const WEB=process.env.SMOKE_WEB || 'http://localhost:3000';
async function main(){
  const output=process.env.OFFICE_TRACE_OUTPUT || await fs.mkdtemp(path.join(os.tmpdir(),'office-revisions-'));
  await fs.mkdir(output,{recursive:true});
  const trace=[], cleanup=[]; let phase='inicio';
  assert.equal((await (await fetch(API_ORIGIN+'/health')).json()).environment,'isolated-chat-test');
  const r=await fetch(API+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:`office${Date.now()}@example.com`,password:'OfficeBrowser123',full_name:'Prueba Office'})});
  const {access_token:token}=await r.json(); assert.ok(token);
  const user=await (await fetch(API+'/auth/me',{headers:{Authorization:'Bearer '+token}})).json();
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const read=async id=>{
    const response=await fetch(API+'/office/documents/'+id,{headers});assert.ok(response.ok);return response.json();
  };
  async function eventually(check,label){
    const end=Date.now()+30000;
    while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,100));}
    assert.fail(label);
  }
  async function bounded(promise,label){
    let timer;
    try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),15000);})]);}
    finally{clearTimeout(timer);}
  }
  const channel=process.env.SMOKE_BROWSER_CHANNEL || 'chrome';
  const executablePath=process.env.SMOKE_BROWSER_EXECUTABLE;
  const browser=await chromium.launch({
    headless:true,
    ...(executablePath ? {executablePath} : channel === 'chromium' ? {} : {channel}),
  });
  const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,serviceWorkers:'block'});
  await context.exposeBinding('officeTrace',(_source,event)=>{trace.push({phase,...event});});
  await context.addInitScript(()=>{
    const instance=crypto.randomUUID(), original=window.fetch;
    const record=event=>void window.officeTrace({instance,at:Date.now(),page:location.pathname,...event}).catch(()=>{});
    window.addEventListener('pagehide',()=>record({event:'pagehide'}));
    window.fetch=function(input,options){
      const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      if(!url.includes('/api/v1/office/documents'))return original.call(this,input,options);
      const id=crypto.randomUUID(), method=options?.method || 'GET';
      let body;try{body=JSON.parse(options?.body)}catch{}
      record({event:'request',id,url:new URL(url,location.href).pathname,method,keepalive:options?.keepalive || false,revision:body?.revision,content:body?.content,title:body?.title});
      return original.call(this,input,options).then(response=>{
        void response.clone().json().then(body=>record({event:'response',id,status:response.status,revision:body?.revision,document:body?.id,content:body?.content,detail:body?.detail})).catch(()=>{});
        return response;
      },error=>{record({event:'network-error',id,message:error.message});throw error;});
    };
  });
  const page=await context.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const office=page.locator('[data-office-view]');
  const saveStatus=office.locator('header').getByRole('status');
  const saveLabels=/^(Cambios pendientes|Guardando|Guardado|Error de guardado|Sin guardar|Guardando\.\.\.|Guardado en este dispositivo)$/;
  async function waitForStatus(expected) {
    await saveStatus.filter({hasText:new RegExp('^'+expected+'$')}).waitFor();
    assert.equal(await office.getByText(saveLabels,{exact:true}).count(),1,'Debe haber un solo indicador de guardado');
  }
  try {
  await context.addInitScript(({token,user})=>{localStorage.setItem('autopilot_token',token);localStorage.setItem('autopilot_user',JSON.stringify(user));localStorage.setItem('hasCompletedOnboarding_v1','true');}, {token,user});
  await page.goto(WEB+'/office');
  await page.evaluate(()=>localStorage.setItem('academic-office-document-v1',JSON.stringify({name:'Borrador auditado',html:'<h1>Álgebra</h1><p><strong>Texto recuperado</strong></p>'})));
  await page.reload();
  await page.getByRole('button',{name:'Guardar en la app',exact:true}).click();
  await page.waitForURL(/office\/[a-f0-9-]+$/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('academic-office-document-v1')),null);

  const editor=office.locator('.ck-editor__editable_root[contenteditable=true]');await editor.waitFor({timeout:60000});
  assert.ok((await editor.innerHTML()).includes('<strong>Texto recuperado</strong>'));
  const originalId=page.url().split('/').pop();
  await waitForStatus('Guardado');

  phase='escritura durante un guardado';
  const originalUrl='**/api/v1/office/documents/'+originalId;
  const firstText='Primera edición antes de la respuesta';
  const latestText='Versión nueva para estudiar';
  let firstSent, releaseFirst, latestSent, releaseLatest;
  const firstRequest=new Promise(resolve=>{firstSent=resolve});
  const firstResponse=new Promise(resolve=>{releaseFirst=resolve});
  const latestRequest=new Promise(resolve=>{latestSent=resolve});
  const latestResponse=new Promise(resolve=>{releaseLatest=resolve});
  cleanup.push(releaseFirst,releaseLatest);
  await page.route(originalUrl,async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    const {content}=route.request().postDataJSON();
    if(content.includes(firstText)) {
      firstSent();
      await firstResponse;
    } else if(content.includes(latestText)) {
      latestSent();
      await latestResponse;
    }
    await route.continue();
  });
  await editor.fill(firstText);
  await waitForStatus('Cambios pendientes');
  await bounded(firstRequest,'Debe comenzar el guardado de la primera edición');
  await waitForStatus('Guardando');
  await editor.fill('Edición intermedia');
  await editor.fill(latestText);
  await saveStatus.evaluate(element=>{
    window.officeSaveLabels=[];
    new MutationObserver(()=>window.officeSaveLabels.push(element.textContent))
      .observe(element,{childList:true,characterData:true,subtree:true});
  });
  releaseFirst();
  await bounded(latestRequest,'Debe enviarse la última edición después de la primera');
  await waitForStatus('Guardando');
  assert.ok(!(await page.evaluate(()=>window.officeSaveLabels)).includes('Guardado'),'La primera respuesta no confirma la última edición');
  assert.ok((await read(originalId)).content.includes(firstText));
  releaseLatest();
  await waitForStatus('Guardado');
  assert.ok((await read(originalId)).content.includes(latestText));
  await page.unroute(originalUrl);

  phase='zoom y redimensionamiento';
  const canvas=office.locator('.office-canvas');
  const zoom=office.locator('.office-zoom').getByRole('slider',{name:'Zoom'});
  async function checkLayout(overflows) {
    const geometry=await canvas.evaluate(element=>{
      const shell=element.querySelector('.office-page-shell');
      element.scrollLeft=0;
      const bounds=element.getBoundingClientRect();
      const rightEdge=bounds.left+element.clientWidth;
      const leftGap=shell.getBoundingClientRect().left-bounds.left;
      const rightGap=rightEdge-shell.getBoundingClientRect().right;
      const maxScroll=element.scrollWidth-element.clientWidth;
      element.scrollLeft=element.scrollWidth;
      const rightEdgeAtEnd=shell.getBoundingClientRect().right;
      element.scrollLeft=0;
      return {leftGap,rightGap,maxScroll,rightEdge,rightEdgeAtEnd};
    });
    const detail=JSON.stringify(geometry);
    if (overflows) {
      assert.ok(geometry.maxScroll>0,detail);
      assert.ok(geometry.leftGap>=-1,detail);
      assert.ok(geometry.rightEdgeAtEnd<=geometry.rightEdge+1,detail);
    } else {
      assert.equal(geometry.maxScroll,0,detail);
      assert.ok(Math.abs(geometry.leftGap-geometry.rightGap)<2,detail);
    }
  }
  await zoom.press('Home');
  await checkLayout(false);
  await zoom.press('End');
  await checkLayout(true);
  await page.setViewportSize({width:390,height:844});
  await checkLayout(true);
  await zoom.press('Home');
  await page.setViewportSize({width:750,height:900});
  await checkLayout(false);
  await page.setViewportSize({width:1440,height:1000});

  phase='restauración del historial';
  await page.getByRole('button',{name:'Volver a Office',exact:true}).click();
  await page.locator('article').first().locator('summary').click();
  await page.getByRole('button',{name:'Duplicar',exact:true}).click();
  await page.getByRole('button').filter({hasText:'Borrador auditado (copia)'}).first().waitFor();
  const original = page.locator('article').filter({has: page.locator('strong').filter({hasText:/^Borrador auditado$/})});
  if (!await original.locator('details').evaluate(e => e.open)) await original.locator('summary').click();
  await original.getByRole('button',{name:'Historial',exact:true}).click();
  await page.getByRole('button',{name:'Restaurar',exact:true}).last().click();

  phase='restauración y recarga';
  await editor.filter({hasText:'Texto recuperado'}).waitFor();
  await page.reload();

  await editor.filter({hasText:'Texto recuperado'}).waitFor();
  await page.getByRole('button',{name:'Archivo',exact:true}).click();
  const downloadPromise=page.waitForEvent('download');
  await page.getByText('Guardar en el PC (.html)',{exact:true}).click();
  const download=await downloadPromise;
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'office-browser-'));const html=path.join(dir,download.suggestedFilename());await download.saveAs(html);
  assert.ok((await fs.readFile(html,'utf8')).includes('Texto recuperado'));
  await page.getByRole('button',{name:'Archivo',exact:true}).click();
  phase='importación HTML';
  const beforeImport=page.url();
  const chooser=page.waitForEvent('filechooser');await page.getByText('Abrir desde el PC...',{exact:true}).click();await (await chooser).setFiles(html);
  await page.waitForURL(url=>url.href!==beforeImport && /\/office\/[a-f0-9-]+$/.test(url.pathname));
  const offlineId=page.url().split('/').pop();
  await editor.filter({hasText:'Texto recuperado'}).waitFor();
  await waitForStatus('Guardado');
  assert.equal(trace.filter(e=>e.phase==='importación HTML'&&e.status===409).length,0,'La apertura del importado debe esperar al guardado saliente, sin PUT desfasados');
  // Offline draft survives, then retries against the real API.
  phase='desconexión';
  const offlineText='Borrador sin conexión';
  const offlineUrl='**/api/v1/office/documents/'+offlineId;
  const draftKey='academic-office-draft:'+user.id+':'+offlineId;
  await context.setOffline(true);
  await editor.fill(offlineText);
  await waitForStatus('Error de guardado');
  assert.ok((await page.evaluate(key=>localStorage.getItem(key),draftKey)).includes(offlineText));
  const blockedRestart=await page.evaluate(()=>window.__atlantiumPrepareSafeRestart());
  assert.equal(blockedRestart.ok,false);
  assert.ok(blockedRestart.blockers.some(blocker=>blocker.source==='office'));
  assert.ok(!(await read(offlineId)).content.includes(offlineText));

  phase='reapertura del borrador sin sincronizar';
  await page.route(offlineUrl,route=>route.request().method()==='PUT' ? route.abort() : route.continue());
  await context.setOffline(false);
  const recoveryPrompts=[];
  const recoverDraft=async dialog=>{
    recoveryPrompts.push(dialog.message());
    if(recoveryPrompts.length===1 && dialog.message().includes('borrador local pendiente')) await dialog.accept();
    else await dialog.dismiss();
  };
  page.on('dialog',recoverDraft);
  await page.reload();
  await editor.filter({hasText:offlineText}).waitFor();
  assert.notEqual(await saveStatus.innerText(),'Guardado');
  await waitForStatus('Error de guardado');
  page.off('dialog',recoverDraft);
  assert.deepEqual(recoveryPrompts,['Hay un borrador local pendiente. ¿Recuperarlo?']);
  await page.unroute(offlineUrl);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitForStatus('Guardado');
  const synced=await read(offlineId);
  assert.ok(synced.content.includes(offlineText),'La API debe confirmar el contenido escrito sin conexión');
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),draftKey),null);
  assert.equal((await page.evaluate(()=>window.__atlantiumPrepareSafeRestart())).ok,true);

  phase='reapertura del documento sincronizado';
  const loaded=page.waitForResponse(response=>
    new URL(response.url()).pathname==='/api/v1/office/documents/'+offlineId &&
    response.request().method()==='GET' && response.ok());
  await page.reload();
  const reopened=await (await loaded).json();
  assert.equal(reopened.id,offlineId);
  assert.equal(reopened.revision,synced.revision);
  assert.equal(reopened.content,synced.content);
  await editor.filter({hasText:offlineText}).waitFor();
  await waitForStatus('Guardado');

  // A second client writes first; this editor must retain its own draft.
  phase='conflicto real';
  const current=await read(offlineId);
  const payload=Object.fromEntries(['title','kind','content','schema_version','settings','folder','revision'].map(k=>[k,current[k]]));
  const remote=await fetch(API+'/office/documents/'+current.id,{method:'PUT',headers,body:JSON.stringify({...payload,content:'<p>Cambio remoto</p>'})}); assert.ok(remote.ok);
  await editor.fill('Mi cambio en conflicto');
  await waitForStatus('Error de guardado');
  await office.getByRole('alert').filter({hasText:'Hay una versión más reciente'}).waitFor();
  assert.ok(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('academic-office-draft:') && localStorage[k].includes('Mi cambio en conflicto'))));
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await waitForStatus('Error de guardado');
  assert.ok((await read(current.id)).content.includes('Cambio remoto'),'Reconectar no debe sobrescribir un conflicto real');
  await page.getByRole('button',{name:'Guardar como copia',exact:true}).click();
  await eventually(()=>!page.url().endsWith(current.id),'La copia debe abrir su propia ruta');
  await editor.filter({hasText:'Mi cambio en conflicto'}).waitFor();
  await waitForStatus('Guardado');
  assert.ok((await read(current.id)).content.includes('Cambio remoto'),'El conflicto real no debe sobrescribir el servidor');

  phase='respuesta perdida y recuperación';
  const copyId=page.url().split('/').pop(), copyUrl='**/api/v1/office/documents/'+copyId;
  let lost=false,offline=true;
  await page.route(copyUrl,async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    if(lost)return offline?route.abort():route.continue();
    lost=true;const response=await route.fetch();assert.ok(response.ok());
    await route.abort(); // El servidor confirmó el guardado, pero el editor no recibió la respuesta.
  });
  await editor.fill('Contenido confirmado con respuesta perdida');
  await waitForStatus('Error de guardado');
  assert.ok((await read(copyId)).content.includes('respuesta perdida'));
  offline=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await waitForStatus('Guardado');
  assert.equal(await office.getByRole('alert').count(),0);
  // La respuesta perdida no debe bloquear tampoco las ediciones posteriores.
  lost=false;offline=true;
  await editor.fill('Primer envío confirmado sin respuesta');
  await waitForStatus('Error de guardado');
  await editor.fill('Edición posterior a la respuesta perdida');
  await eventually(()=>page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('academic-office-draft:')&&localStorage[k].includes('Edición posterior'))),'Conservar la edición posterior en el borrador');
  offline=false;await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await waitForStatus('Guardado');
  assert.ok((await read(copyId)).content.includes('Edición posterior'));

  phase='reapertura tras un guardado sin respuesta';
  lost=false;offline=true;
  const confirmedText='Contenido confirmado antes de reabrir sin respuesta';
  await editor.fill(confirmedText);
  await waitForStatus('Error de guardado');
  const confirmed=await read(copyId);
  assert.ok(confirmed.content.includes(confirmedText));
  const copyDraftKey='academic-office-draft:'+user.id+':'+copyId;
  assert.ok((await page.evaluate(key=>localStorage.getItem(key),copyDraftKey)).includes(confirmedText));
  const redundantPrompts=[];
  const acceptRedundantDraft=async dialog=>{
    redundantPrompts.push(dialog.message());
    await dialog.accept();
  };
  page.on('dialog',acceptRedundantDraft);
  await page.reload();
  await editor.filter({hasText:confirmedText}).waitFor();
  await waitForStatus('Guardado');
  page.off('dialog',acceptRedundantDraft);
  assert.deepEqual(redundantPrompts,[]);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),copyDraftKey),null);
  assert.equal((await read(copyId)).revision,confirmed.revision,'La reapertura no debe repetir el PUT confirmado');
  assert.equal((await page.evaluate(()=>window.__atlantiumPrepareSafeRestart())).ok,true);
  await page.unroute(copyUrl);

  phase='importación con PUT pendiente';
  let entered,release,delivered,deliveryError;
  const pendingPut=new Promise(resolve=>{entered=resolve}),gate=new Promise(resolve=>{release=resolve});
  const delivery=new Promise(resolve=>{delivered=resolve});
  cleanup.push(release);
  let held=false;
  await page.route(copyUrl,async route=>{
    if(route.request().method()!=='PUT'||held)return route.continue();
    held=true;const response=await route.fetch();entered();await gate;
    try{await route.fulfill({response});}catch(error){deliveryError=error;}finally{delivered();}
  });
  await editor.fill('Último contenido antes de importar, debe conservarse');
  await bounded(pendingPut,'Debe comenzar el PUT retenido antes de importar');
  const postCount=trace.filter(e=>e.event==='request'&&e.method==='POST'&&e.url==='/api/v1/office/documents').length;
  await page.getByRole('button',{name:'Archivo',exact:true}).click();
  const pendingChooser=page.waitForEvent('filechooser');await page.getByText('Abrir desde el PC...',{exact:true}).click();await(await pendingChooser).setFiles(html);
  assert.equal(trace.filter(e=>e.event==='request'&&e.method==='POST'&&e.url==='/api/v1/office/documents').length,postCount,'Importar debe esperar al PUT anterior');
  assert.ok(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('academic-office-draft:')&&localStorage[k].includes('Último contenido antes de importar'))));
  release();await bounded(delivery,'Debe entregarse la respuesta del PUT retenido');assert.equal(deliveryError,undefined);await page.unroute(copyUrl);
  await eventually(()=>page.url().split('/').pop()!==copyId,'La importación debe abrir otro documento');
  await editor.waitFor();
  assert.ok((await read(copyId)).content.includes('Último contenido antes de importar'));
  assert.ok((await editor.innerText()).includes('Texto recuperado'));
  const importedId=page.url().split('/').pop();
  await waitForStatus('Guardado');
  assert.equal(await office.getByRole('alert').count(),0);

  phase='cambio rápido mientras abre otro documento';
  await page.getByRole('button',{name:'Volver a Office',exact:true}).click();await page.waitForURL('**/office');
  let opening,finishOpen;
  const opened=new Promise(resolve=>{opening=resolve}),openGate=new Promise(resolve=>{finishOpen=resolve});
  cleanup.push(finishOpen);
  await page.route(copyUrl,async route=>{
    if(route.request().method()!=='GET')return route.continue();
    const response=await route.fetch();opening();await openGate;
    await route.fulfill({response}).catch(()=>{}); // La navegación puede cancelar esta lectura.
  });
  const copyTitle=(await read(copyId)).title;
  await page.locator('article button').filter({has:page.getByText(copyTitle,{exact:true})}).first().click();await bounded(opened,'Debe comenzar la apertura retenida');
  await page.goBack();await page.waitForURL('**/office');
  const importedTitle=(await read(importedId)).title;
  await page.locator('article button').filter({has:page.getByText(importedTitle,{exact:true})}).first().click();
  await page.waitForURL('**/office/'+importedId);await editor.waitFor();
  finishOpen();await page.unroute(copyUrl);
  assert.ok((await editor.innerText()).includes('Texto recuperado'),'Una lectura antigua no debe reemplazar el documento actual');
  assert.ok((await read(copyId)).content.includes('Último contenido antes de importar'));
  assert.equal(trace.filter(e=>e.phase==='importación con PUT pendiente'&&e.status===409).length,0,'La importación con guardado pendiente tampoco debe enviar revisiones antiguas');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Volver a Office',exact:true}).click();
  await page.getByRole('textbox',{name:'Buscar documentos'}).fill('Borrador');
  await page.locator('article').first().waitFor();
  assert.deepEqual(errors,[]); console.log('PASS revisiones en escritura rápida, zoom, redimensionamiento, restauración, borrador sin conexión, reapertura, cierre seguro del actualizador, respuesta perdida, conflicto/copia, importación, navegación y biblioteca móvil');
  } catch(error) {
    const snapshot=await office.evaluate(element=>({
      status:element.querySelector('header [role="status"]')?.textContent,
      alert:element.querySelector('[role="alert"]')?.textContent,
      editor:element.querySelector('.ck-editor__editable_root')?.textContent,
    })).catch(()=>({}));
    trace.push({phase,event:'failure',page:new URL(page.url()).pathname,...snapshot});
    throw error;
  } finally {
    cleanup.forEach(release=>release());
    await fs.writeFile(path.join(output,'revisions.json'),JSON.stringify(trace,null,2));
    console.log('Office revision trace: '+output);
    await browser.close();
  }
}
main().catch(e=>{console.error(e);process.exit(1)});
