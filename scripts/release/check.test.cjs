const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {RELEASES_REPO,checkVersions,checkRemote,checkDraft,checkPublished,checkManifest,checkReleaseAssets}=require('./check.cjs'),{createMetadata}=require('./metadata.cjs');
const ROOT=path.resolve(__dirname,'../..');
test('versiones reales coherentes y rechazo de etiqueta distinta o preliminar',()=>{
  const v=checkVersions();assert.equal(checkVersions(undefined,'v'+v),v);for(const tag of ['v9.0.0','v'+v+'-beta.1'])assert.throws(()=>checkVersions(undefined,tag));
  assert.equal(checkManifest(ROOT,v).length>0,true);
  const parts=v.split('.').map(Number);
  assert.ok(parts[0]>1||(parts[0]===1&&(parts[1]>7||(parts[1]===7&&parts[2]>0))),'La versión puente debe superar 1.7.0');
});
test('todas las raíces de versión deben coincidir y los estados candidato y publicado se validan por separado',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'version-check-'));
  try{for(const file of ['frontend/package.json','frontend/package-lock.json','desktop/package.json','desktop/package-lock.json','frontend/public/version.json']){
    fs.mkdirSync(path.dirname(path.join(tmp,file)),{recursive:true});fs.writeFileSync(path.join(tmp,file),JSON.stringify({version:'1.3.46',packages:{'':{version:'1.3.46'}}}));
  }
  assert.equal(checkVersions(tmp),'1.3.46');fs.writeFileSync(path.join(tmp,'desktop/package-lock.json'),JSON.stringify({version:'1.3.46',packages:{'':{version:'1.3.45'}}}));assert.throws(()=>checkVersions(tmp));
  fs.mkdirSync(path.join(tmp,'docs/releases'),{recursive:true});fs.writeFileSync(path.join(tmp,'docs/releases/1.3.46.md'),'## Novedades\n- Una mejora.\n## Correcciones\n## Avisos');
  assert.throws(()=>checkDraft(tmp,'1.3.46'));
  const url=`https://github.com/${RELEASES_REPO}/releases/tag/v1.3.46`;
  fs.writeFileSync(path.join(tmp,'frontend/public/version.json'),JSON.stringify({version:'1.3.46',enabled:false,releaseUrl:'https://github.com/elalex2000pro-sketch/academic-autopilot2.0/releases/tag/v1.3.46'}));
  assert.throws(()=>checkDraft(tmp,'1.3.46'));
  fs.writeFileSync(path.join(tmp,'frontend/public/version.json'),JSON.stringify({version:'1.3.46',enabled:false,releaseUrl:url}));
  assert.equal(checkDraft(tmp,'1.3.46').length,1);
  assert.equal(checkManifest(tmp,'1.3.46').length,1);
  assert.throws(()=>checkPublished(tmp,'1.3.46'));
  fs.writeFileSync(path.join(tmp,'frontend/public/version.json'),JSON.stringify({version:'1.3.46',enabled:true,sizeBytes:112773851,publishedAt:'2026-12-03T12:11:03Z',releaseUrl:url}));
  assert.throws(()=>checkDraft(tmp,'1.3.46'));
  assert.equal(checkPublished(tmp,'1.3.46').length,1);
  assert.equal(checkManifest(tmp,'1.3.46').length,1);
  for(const bad of [{sizeBytes:null,publishedAt:'2026-12-03T12:11:03Z'},{sizeBytes:0,publishedAt:'2026-12-03T12:11:03Z'},{sizeBytes:123,publishedAt:null},{sizeBytes:123,publishedAt:'no-fecha'}]){
    fs.writeFileSync(path.join(tmp,'frontend/public/version.json'),JSON.stringify({version:'1.3.46',enabled:true,releaseUrl:url,...bad}));
    assert.throws(()=>checkPublished(tmp,'1.3.46'));
  }
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('CI y ambos Vercel del mismo commit son obligatorios',()=>{
  const run={id:1,head_sha:'abc',head_branch:'main',event:'push',status:'completed',conclusion:'success'};
  const statuses=['Vercel – academic-autopilot2-0','Vercel – atlantium'].map(context=>({id:1,context,state:'success'}));
  checkRemote([run],statuses,'abc');
  for(const conclusion of ['failure',null,'cancelled'])assert.throws(()=>checkRemote([{...run,conclusion}],statuses,'abc'));
  for(const state of ['pending','failure','error'])assert.throws(()=>checkRemote([run],[{...statuses[0],state},statuses[1]],'abc'));
  assert.throws(()=>checkRemote([run],statuses.slice(1),'abc'));assert.throws(()=>checkRemote([run],statuses,'other'));
  assert.throws(()=>checkRemote([run,{...run,id:2,conclusion:'failure'}],statuses,'abc'));
});

test('la puerta exige academic-autopilot2-0 y atlantium e identifica cuál falta',()=>{
  const run={id:1,head_sha:'abc',head_branch:'main',event:'push',status:'completed',conclusion:'success'};
  const contexts=['Vercel – academic-autopilot2-0','Vercel – atlantium'];
  const statuses=contexts.map(context=>({id:1,context,state:'success'}));
  assert.doesNotThrow(()=>checkRemote([run],statuses,'abc'));
  for(const context of contexts){
    assert.throws(()=>checkRemote([run],statuses.filter(s=>s.context!==context),'abc'),error=>error.message.includes(context));
    for(const state of ['pending','failure','error'])assert.throws(()=>checkRemote([run],statuses.map(s=>s.context===context?{...s,state}:s),'abc'),error=>error.message.includes(context));
  }
});
test('el manifiesto usa bytes reales y las mismas notas, sin fecha de publicación inventada y con destino público',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'manifest-check-'));
  try{const installer=path.join(tmp,'test.exe');fs.writeFileSync(installer,Buffer.alloc(12345));const m=createMetadata('1.3.46','## Novedades\n- Una mejora.\n## Correcciones\n- Un arreglo.\n## Avisos',installer);assert.equal(m.sizeBytes,12345);assert.equal(m.publishedAt,null);assert.deepEqual(m.notes,['Una mejora.','Un arreglo.']);assert.equal(m.releaseUrl,`https://github.com/${RELEASES_REPO}/releases/tag/v1.3.46`);assert.throws(()=>createMetadata('1.3.46','[PENDIENTE]',installer));}finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('la release pública solo admite instaladores, blockmaps y manifiestos no vacíos',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'assets-check-'));
  try{
    const files=['Atlantium-Setup.exe','Atlantium-Setup.exe.blockmap','Academic-Autopilot-Setup.exe','Academic-Autopilot-Setup.exe.blockmap','Atlantium-1.8.1-mac.dmg','Atlantium-1.8.1-mac.dmg.blockmap','Atlantium-1.8.1-mac.zip','Atlantium-1.8.1-mac.zip.blockmap','latest.yml','latest-mac.yml','version.json'];
    for(const f of files)fs.writeFileSync(path.join(tmp,f),'ok');
    assert.equal(checkReleaseAssets(tmp,'1.8.1').length,11);
    fs.writeFileSync(path.join(tmp,'source.tar.gz'),'privado');
    assert.throws(()=>checkReleaseAssets(tmp,'1.8.1'),/no permitido/);
    fs.rmSync(path.join(tmp,'source.tar.gz'));
    fs.writeFileSync(path.join(tmp,'latest.yml'),'');
    assert.throws(()=>checkReleaseAssets(tmp,'1.8.1'),/vacío/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('el workflow genera borradores en Atlantium-Releases sin etiquetar código privado y preserva temporalmente el canal antiguo',()=>{
  const wf=fs.readFileSync(path.join(ROOT,'.github/workflows/release-desktop.yml'),'utf8');
  assert.match(wf,/ATLANTIUM_RELEASES_TOKEN/);
  assert.match(wf,/RELEASES_REPO:\s*elalex2000pro-sketch\/Atlantium-Releases/);
  assert.match(wf,/--repo "\$RELEASES_REPO"/);
  assert.match(wf,/--target "\$TARGET_BRANCH"/);
  assert.match(wf,/--draft/);
  assert.match(wf,/check\.cjs --assets release-assets/);
  const publicStep=wf.slice(wf.indexOf('Create draft in public releases repository'),wf.indexOf('Create temporary legacy bridge draft'));
  assert.doesNotMatch(publicStep,/--verify-tag/);
  const legacyStep=wf.slice(wf.indexOf('Create temporary legacy bridge draft'));
  assert.match(legacyStep,/github\.token/);
  assert.match(legacyStep,/\.private/);
  assert.match(legacyStep,/--draft/);
});
