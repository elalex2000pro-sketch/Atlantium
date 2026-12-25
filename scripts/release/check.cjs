const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const ROOT=path.resolve(__dirname,'../..');
const RELEASES_REPO='elalex2000pro-sketch/Atlantium-Releases';
function checkVersions(root=ROOT,tag){
  const files=['frontend/package.json','frontend/package-lock.json','desktop/package.json','desktop/package-lock.json','frontend/public/version.json'];
  const values=files.flatMap(file=>{const data=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));return file.endsWith('lock.json')?[data.version,data.packages?.['']?.version]:[data.version];});
  const version=values[0];assert.match(version,/^\d+\.\d+\.\d+$/,'Solo versiones estables');
  assert.ok(values.every(v=>v===version),'Los cinco archivos (incluidas raíces lock) deben tener la misma versión');
  if(tag!==undefined)assert.equal(tag,'v'+version,'La etiqueta debe coincidir exactamente con la versión');
  return version;
}
function checkRemote(runs,statuses,sha){
  const run=runs.filter(r=>r.head_sha===sha&&r.head_branch==='main'&&r.event==='push').sort((a,b)=>b.id-a.id)[0];
  assert.ok(run?.status==='completed'&&run.conclusion==='success','El último CI de main para este commit no está verde');
  for(const context of ['Vercel – academic-autopilot2-0','Vercel – atlantium']){
    const status=statuses.filter(s=>s.context===context).sort((a,b)=>b.id-a.id)[0];
    assert.ok(status,'Falta el contexto '+context);
    assert.equal(status?.state,'success',context+' debe estar verde');
  }
}
async function remote(){
  assert.equal(process.env.GITHUB_EVENT_NAME,'push');assert.equal(process.env.GITHUB_REF_TYPE,'tag');
  const tag=process.env.GITHUB_REF_NAME;checkVersions(ROOT,tag);
  checkDraft(ROOT,tag.slice(1));
  const sha=cp.execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  assert.equal(sha,cp.execFileSync('git',['rev-parse','origin/main'],{encoding:'utf8'}).trim(),'La etiqueta debe apuntar al main actual');
  const repo=process.env.GITHUB_REPOSITORY;
  async function get(route){const r=await fetch('https://api.github.com/repos/'+repo+route,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'}});assert.ok(r.ok,'GitHub '+r.status);return r.json();}
  const runs=await get('/actions/workflows/ci.yml/runs?event=push&head_sha='+sha+'&per_page=100');
  const statuses=await get('/commits/'+sha+'/statuses?per_page=100');
  checkRemote(runs.workflow_runs,statuses,sha);console.log('Versiones, etiqueta, CI y dos Vercel correctos para '+sha);
}
function checkManifestNotesAndUrl(manifest,root,version){
  if(manifest.releaseUrl!==undefined)assert.equal(manifest.releaseUrl,`https://github.com/${RELEASES_REPO}/releases/tag/v${version}`,'releaseUrl debe apuntar al repositorio público de releases');
  return require('./metadata.cjs').parseNotes(fs.readFileSync(path.join(root,'docs/releases',version+'.md'),'utf8'));
}
function checkDraft(root,version){
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'frontend/public/version.json'),'utf8'));
  assert.equal(manifest.enabled,false,'El candidato debe mantener el aviso web desactivado hasta la aprobación final');
  return checkManifestNotesAndUrl(manifest,root,version);
}
function checkPublished(root,version){
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'frontend/public/version.json'),'utf8'));
  assert.ok(manifest.enabled===true||manifest.enabled===undefined,'La versión publicada debe tener el aviso web activo');
  assert.ok(Number.isSafeInteger(manifest.sizeBytes)&&manifest.sizeBytes>0,'La versión publicada debe incluir sizeBytes real');
  assert.ok(typeof manifest.publishedAt==='string'&&Number.isFinite(Date.parse(manifest.publishedAt)),'La versión publicada debe incluir publishedAt válido');
  return checkManifestNotesAndUrl(manifest,root,version);
}
function checkManifest(root,version){
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'frontend/public/version.json'),'utf8'));
  return manifest.enabled===false?checkDraft(root,version):checkPublished(root,version);
}
function checkReleaseAssets(directory,version){
  assert.match(version,/^\d+\.\d+\.\d+$/,'Versión inválida para validar artefactos');
  const required=[
    'Atlantium-Setup.exe',
    'Atlantium-Setup.exe.blockmap',
    `Atlantium-${version}-mac.dmg`,
    `Atlantium-${version}-mac.zip`,
    'latest.yml',
    'latest-mac.yml',
    'version.json',
  ];
  const allowed=new Set([
    ...required,
    `Atlantium-${version}-mac.dmg.blockmap`,
    `Atlantium-${version}-mac.zip.blockmap`,
    'Academic-Autopilot-Setup.exe',
    'Academic-Autopilot-Setup.exe.blockmap',
  ]);
  const entries=fs.readdirSync(directory,{withFileTypes:true});
  for(const entry of entries){
    assert.ok(entry.isFile(),'Solo se permiten archivos planos en la release: '+entry.name);
    assert.ok(allowed.has(entry.name),'Archivo no permitido en la release pública: '+entry.name);
    assert.ok(fs.statSync(path.join(directory,entry.name)).size>0,'Artefacto vacío: '+entry.name);
  }
  const names=new Set(entries.map(e=>e.name));
  for(const req of required)assert.ok(names.has(req),'Falta artefacto obligatorio en la release: '+req);
  return entries.map(e=>e.name).sort();
}
module.exports={RELEASES_REPO,checkVersions,checkRemote,checkDraft,checkPublished,checkManifest,checkReleaseAssets};
if(require.main===module)(async()=>{
  if(process.argv[2]==='--remote')await remote();
  else if(process.argv[2]==='--assets'){
    const dir=process.argv[3];assert.ok(dir,'Indicar carpeta de artefactos');
    const version=checkVersions(ROOT,process.argv[4]);
    console.log('Artefactos permitidos:',checkReleaseAssets(dir,version).join(', '));
  }else console.log(checkVersions(ROOT,process.argv[2]));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
