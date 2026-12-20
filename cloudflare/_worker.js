/* Nordbuild document vault, envelope format 1. No private keys on the server. */
(() => {
 const enc=new TextEncoder(),dec=new TextDecoder();
 const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)};
 const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const aad=enc.encode('nordbuild-document-vault:1');
 async function publicKey(jwk){return crypto.subtle.importKey('jwk',jwk,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt'])}
 async function seal(bytes,jwk){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt']),iv=crypto.getRandomValues(new Uint8Array(12));
  const wrapped=await crypto.subtle.encrypt({name:'RSA-OAEP'},await publicKey(jwk),await crypto.subtle.exportKey('raw',key));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,bytes);
  return {format:'nordbuild-vault',version:1,iv:b64(iv),key:b64(new Uint8Array(wrapped)),data:b64(new Uint8Array(cipher))};
 }
 function valid(e){return e?.format==='nordbuild-vault'&&e.version===1&&typeof e.iv==='string'&&typeof e.key==='string'&&typeof e.data==='string'&&unb64(e.iv).length===12&&unb64(e.key).length===384&&unb64(e.data).length>=16}
 async function open(e,privateKey){if(!valid(e))throw Error('Netinkamas šifruotas dokumentas.');const raw=await crypto.subtle.decrypt({name:'RSA-OAEP'},privateKey,unb64(e.key));const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(e.iv),additionalData:aad},key,unb64(e.data)))}
 async function wrappingKey(secret,salt,uses){const material=await crypto.subtle.importKey('raw',enc.encode(secret),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,{name:'AES-GCM',length:256},false,uses)}
 async function wrap(jwk,secret){const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));return {salt:b64(salt),iv:b64(iv),data:b64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await wrappingKey(secret,salt,['encrypt']),enc.encode(JSON.stringify(jwk)))))} }
 async function unwrapData(e,secret){const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(e.iv)},await wrappingKey(secret,unb64(e.salt),['decrypt']),unb64(e.data));return JSON.parse(dec.decode(raw))}
 async function unwrap(e,secret){return crypto.subtle.importKey('jwk',await unwrapData(e,secret),{name:'RSA-OAEP',hash:'SHA-256'},false,['decrypt'])}
 globalThis.NBVaultCrypto={seal,open,valid,wrap,unwrap,unwrapData,b64,unb64,enc,dec};
})();

const C=globalThis.NBVaultCrypto;
const NB_HSTS='max-age=31536000; includeSubDomains';
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Strict-Transport-Security':NB_HSTS}});
async function config(env){if(!env?.DB)return null;await env.DB.prepare('CREATE TABLE IF NOT EXISTS document_vault (id INTEGER PRIMARY KEY CHECK(id=1), config TEXT NOT NULL)').run();const row=await env.DB.prepare('SELECT config FROM document_vault WHERE id=1').first();if(!row?.config)return null;try{return JSON.parse(row.config)}catch{return null}}
async function bytesOf(value){if(typeof value==='string')return C.enc.encode(value);return new Uint8Array(await new Response(value).arrayBuffer())}
function cloneEnv(env,extra={}){const copy=Object.assign({},env,extra);if(!copy.DB&&env?.DB)copy.DB=env.DB;if(!copy.FILES&&env?.FILES)copy.FILES=env.FILES;if(!copy.ASSETS&&env?.ASSETS)copy.ASSETS=env.ASSETS;return copy}
async function vaultEnvironment(env){
 const cfg=await config(env),bucket=env.FILES;
 if(!bucket||typeof bucket!=='object')return cloneEnv(env,{VAULT_CONFIG:cfg});
 const files=new Proxy(bucket,{get(target,name){
  if(name==='put')return async(key,value,options={})=>{
   if(!cfg)throw Error('Pirmiausia administratorius turi įjungti dokumentų seifą.');
   const bytes=await bytesOf(value);let envelope;
   if(options.customMetadata?.nbVault==='1'){envelope=JSON.parse(C.dec.decode(bytes));if(!C.valid(envelope))throw Error('Netinkamas šifruotas dokumentas.');}
   else envelope=await C.seal(bytes,cfg.publicKey);
   return bucket.put(key,JSON.stringify(envelope),{...options,httpMetadata:{...options.httpMetadata,contentType:'application/vnd.nordbuild.vault+json'},customMetadata:{...options.customMetadata,nbVault:'1'}});
  };
  const value=target[name];return typeof value==='function'?value.bind(target):value;
 }});
 return cloneEnv(env,{FILES:files,VAULT_CONFIG:cfg});
}
async function vaultRoute(request,env,user,path){
 if(!path.startsWith('/api/vault/'))return null;
 if(user.role!=='admin')return reply({error:'Dokumentų seifas skirtas tik administratoriui.'},403);
 const url=new URL(request.url);
 if(request.method!=='GET'&&request.headers.get('Origin')!==url.origin)return reply({error:'Neteisinga užklausos kilmė.'},403);
 try{
  const cfg=await config(env);
  if(path==='/api/vault/session'&&request.method==='GET'){
   const token=(request.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('nb_session='))?.slice(11);
   if(!/^[a-f0-9]{64}$/.test(token||''))return reply({error:'Reikia prisijungti iš naujo.'},401);
   // Domain separation: the hash stored in auth_sessions cannot derive this key.
   const secret=C.b64(new Uint8Array(await crypto.subtle.digest('SHA-256',C.enc.encode('nordbuild-vault-tab-session:v1:'+token))));
   return reply({secret});
  }
  if(path==='/api/vault/config'&&request.method==='GET')return reply({config:cfg});
  const validWrap=wrap=>wrap&&typeof wrap==='object'&&!Array.isArray(wrap)&&Object.keys(wrap).sort().join(',')==='data,iv,salt'&&
   [['salt',16],['iv',12]].every(([field,size])=>typeof wrap[field]==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(wrap[field])&&C.unb64(wrap[field]).length===size)&&
   typeof wrap.data==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(wrap.data)&&C.unb64(wrap.data).length>100&&C.unb64(wrap.data).length<15000;
  if(path==='/api/vault/config'&&request.method==='POST'){
   if(cfg)return reply({error:'Seifas jau sukurtas. Naudokite esamą slaptafrazę arba atkūrimo raktą.'},409);
   const data=await request.json();
   if(!data||typeof data!=='object'||Array.isArray(data)||data.version!==1||data.publicKey?.kty!=='RSA'||data.publicKey?.d||!validWrap(data.passwordWrap)||!validWrap(data.recoveryWrap)||JSON.stringify(data).length>24000)return reply({error:'Netinkami seifo nustatymai.'},400);
   const key=await crypto.subtle.importKey('jwk',data.publicKey,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);if(key.algorithm.modulusLength!==3072)return reply({error:'Netinkamas rakto ilgis.'},400);
   await env.DB.prepare('INSERT INTO document_vault(id,config) VALUES(1,?) ON CONFLICT(id) DO NOTHING').bind(JSON.stringify(data)).run();
   const saved=await config(env);if(JSON.stringify(saved)!==JSON.stringify(data))return reply({error:'Seifas jau sukurtas kitame lange. Perkraukite puslapį.'},409);
   return reply({ok:true});
  }
  if(path==='/api/vault/change-passphrase'&&request.method==='POST'){
   if(!cfg)return reply({error:'Pirmiausia sukurkite seifą.'},409);
   const data=await request.json();
   const wrap=data.passwordWrap;
   if(!validWrap(wrap)||typeof data.expectedPasswordWrap!=='string'||data.expectedPasswordWrap.length>24000)
    return reply({error:'Netinkami slaptafrazės keitimo duomenys.'},400);
   if(data.expectedPasswordWrap!==JSON.stringify(cfg.passwordWrap))return reply({error:'Seifo nustatymai pasikeitė. Atnaujinkite puslapį.'},409);
   const updated={...cfg,passwordWrap:wrap};
   const result=await env.DB.prepare('UPDATE document_vault SET config=? WHERE id=1 AND config=?').bind(JSON.stringify(updated),JSON.stringify(cfg)).run();
   if(result.meta?.changes!==1)return reply({error:'Seifo nustatymai pasikeitė. Atnaujinkite puslapį.'},409);
   return reply({ok:true});
  }
  if(!cfg)return reply({error:'Pirmiausia sukurkite seifą.'},409);
  if(path==='/api/vault/list'&&request.method==='GET'){await ensureFeatures(env);await nbIntegritySchema(env);
   const offset=Number(url.searchParams.get('cursor')||0);if(!Number.isSafeInteger(offset)||offset<0)return reply({error:'Netinkamas tęsinys.'},400);
   const rows=(await env.DB.prepare('SELECT id,file_key FROM records ORDER BY id LIMIT 5 OFFSET ?').bind(offset).all()).results,objects=[];
   for(const row of rows){for(const key of [row.file_key,await nbAttachmentKey(env,row.id,'act'),await nbAttachmentKey(env,row.id,'other'),await nbAttachmentKey(env,row.id,'bank')].filter(Boolean)){const object=await env.FILES.head(key);if(object)objects.push({key,etag:object.etag,encrypted:object.customMetadata?.nbVault==='1'})}}
   return reply({objects,cursor:rows.length===5?String(offset+5):null});
  }
  if(path==='/api/vault/object'){
   const key=url.searchParams.get('key');if(!key||key.length>360||!/^(file|act|other|bank)(\/[A-Za-z0-9_-]{2,80}){1,4}$/.test(key))return reply({error:'Netinkamas dokumentas.'},400);
   if(request.method==='GET'){const obj=await env.FILES.get(key);if(!obj)return reply({error:'Dokumentas nerastas.'},404);return new Response(obj.body,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store','ETag':obj.etag,'X-NB-Vault':obj.customMetadata?.nbVault==='1'?'1':'0'}})}
   if(request.method==='PUT'){
    const expected=request.headers.get('If-Match');if(!expected)return reply({error:'Trūksta dokumento versijos.'},400);
    const obj=await env.FILES.head(key);if(!obj)return reply({error:'Dokumentas nerastas.'},404);if(obj.customMetadata?.nbVault==='1')return reply({ok:true});
    const raw=await request.text();if(raw.length>16*1024*1024)return reply({error:'Netinkamas šifruotas dokumentas.'},400);
    let parsedEnvelope;try{parsedEnvelope=JSON.parse(raw)}catch{return reply({error:'Netinkamas šifruotas dokumentas.'},400)}
    if(!C.valid(parsedEnvelope))return reply({error:'Netinkamas šifruotas dokumentas.'},400);
    const result=await env.FILES.put(key,raw,{onlyIf:{etagMatches:expected},httpMetadata:{contentType:'application/vnd.nordbuild.vault+json'},customMetadata:{...obj.customMetadata,nbVault:'1'}});
    return result?reply({ok:true}):reply({error:'Dokumentas pasikeitė. Pakartokite peršifravimą.'},409);
   }
  }
  if(path==='/api/vault/email-copies'&&request.method==='POST'){
   const exists=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='director_email_deliveries'").first();let count=0;
   if(exists){const rows=await env.DB.prepare("SELECT record_id,payload FROM director_email_deliveries WHERE payload NOT LIKE '%\"format\":\"nordbuild-vault\"%' LIMIT 5").all();for(const row of rows.results){const value=JSON.stringify(await C.seal(C.enc.encode(row.payload),cfg.publicKey));await env.DB.prepare('UPDATE director_email_deliveries SET payload=? WHERE record_id=? AND payload=?').bind(value,row.record_id,row.payload).run();count++}}
   return reply({count});
  }
  return reply({error:'Nerasta.'},404);
 }catch(e){console.error('Vault route error',String(e?.message||e).slice(0,180));return reply({error:'Seifo veiksmas nepavyko. Patikrinkite duomenis arba bandykite dar kartą.'},400)}
}
async function vaultDocumentResponse(response,path){
 if(!/^\/api\/records\/[0-9a-f-]{36}\/(file|act|other|bank)$/.test(path)||!response.ok)return response;
 const headers=new Headers(response.headers);headers.set('X-NB-Vault','auto');headers.set('Cache-Control','no-store');return new Response(response.body,{status:response.status,headers});
}

function taxAmount(value){if(value===undefined||value===null||String(value).trim()==='')return null;const text=String(value).replace(/\s/g,'').replace(',','.');if(!/^\d+(\.\d{1,2})?$/.test(text))return null;const amount=Math.round(Number(text)*100);return Number.isSafeInteger(amount)&&amount<=100000000000?amount:null}
function validCompanyRegistrationDate(value,year=2026){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>String(year)+'-12-31')return false;
 const parsed=new Date(value+'T00:00:00Z');return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
function calculateTaxDraft(rows,p){
 const year=Number(p.year||2026),standard=year===2026&&p.ownerResident==='lt'&&p.otherIncome==='no';
 const total=type=>rows.filter(r=>r.type===type).reduce((n,r)=>n+(Number(r.amount)||0),0);
 const result=total('income')-total('expense')-total('manager')-total('psd'),adjustment=taxAmount(p.profitAdjustment||'0'),taxable=adjustment===null?null:Math.max(0,result+adjustment);
 const rate=['0','7','17'].includes(p.profitRate)?Number(p.profitRate):null;
 const pm=rate===null||taxable===null?null:Math.round(taxable*rate/100);
 const managerRows=rows.filter(r=>r.type==='manager'),managerSource=managerRows.length?'ledger':'profile';
 const manager=managerRows.length?managerRows.filter(r=>r.paid===true||Number(r.paid)===1).reduce((sum,r)=>sum+(Number(r.amount)||0),0):taxAmount(p.managerPaid),dividends=taxAmount(p.dividendsPaid),provider=taxAmount(p.providerPaid),psdPaid=rows.some(r=>r.type==='psd')?rows.filter(r=>r.type==='psd'&&(r.paid===true||Number(r.paid)===1)).reduce((n,r)=>n+(Number(r.amount)||0),0):taxAmount(p.psdPaid),start=Number(p.psdStart);
 const monthly=year===2026?8048:taxAmount(p.psdMonthly);const psd=p.psdObligation==='no'?0:p.psdObligation==='yes'&&start>=1&&start<=12&&monthly!==null?(13-start)*monthly:null;
 let managerGpm=null;if(standard&&manager!==null)managerGpm=Math.round(Math.min(manager,2774580)*.15+Math.max(0,Math.min(manager,8323740)-2774580)*.20+Math.max(0,Math.min(manager,13872900)-8323740)*.25+Math.max(0,manager-13872900)*.32);
 if(!standard)managerGpm=taxAmount(p.managerGpmManual);
 const dividendGpm=standard?(dividends===null?null:Math.round(dividends*.15)):taxAmount(p.dividendGpmManual),gaps=[];
 for(const key of ['ownerResident','otherInsurance','otherIncome','serviceCountry','vatStatus','psdObligation'])if(!p[key]||p[key]==='unknown')gaps.push('Patvirtinti veiklos profilio lauką: '+({ownerResident:'šefo rezidavimas',otherInsurance:'draustumas kitur',otherIncome:'kitos pajamos',serviceCountry:'paslaugų šalis',vatStatus:'PVM statusas',psdObligation:'PSD prievolė'})[key]+'.');
 if(!standard&&(managerGpm===null||dividendGpm===null))gaps.push('Įrašyti pagal pasirinktų metų ir veiklos profilio taisykles patikrintas GPM sumas.');
 if(p.vatStatus==='yes')gaps.push('PVM mokėtojo deklaracijas ir atskaitymus patikrinti atskirai.');
 if(provider>0&&(!['lt','other'].includes(p.providerResident)||!['iv','company','other'].includes(p.providerActivity)||!['monthly','quarterly','other'].includes(p.paymentFrequency)))gaps.push('Patvirtinti paslaugų teikėjo rezidavimą, veiklos formą ir atsiskaitymo periodiškumą.');
 if(provider>0&&(p.providerResident!=='lt'||p.providerActivity!=='iv'))gaps.push('Paslaugų teikėjo deklaravimo kodus patikrinti atskirai pagal jo rezidavimą ir veiklos formą.');
 if(!p.companyCode||!p.registrationDate)gaps.push('Įrašyti ir patikrinti MB kodą bei įregistravimo datą.');
 if(!p.ownerName||!p.ownerCode)gaps.push('Įrašyti šefo duomenis GPM312 ir GPM311 ruošiniams.');
 if(rate===null||!p.rateConfirmed)gaps.push('Patikrinti ir pasirinkti pelno mokesčio tarifą.');
 if(rate===0&&total('income')>30000000)gaps.push('Pajamos viršija 300 000 €: 0 % tarifas pagal šį profilį netinka.');
 if(rate===7&&total('income')>30000000)gaps.push('Pajamos viršija 300 000 €: patikrinkite 7 % tarifo taikymą.');
 if(!p.accountsConfirmed||adjustment===null)gaps.push('Patikrinti sąnaudų laikotarpį, leidžiamus atskaitymus ir patikslinimus.');
 if(manager===null||dividends===null||provider===null||psdPaid===null||!p.paymentsConfirmed)gaps.push('Patikrinti faktinių išmokėjimų sumas ir sumokėtas įmokas.');
 if(manager!==null&&manager>10000000)gaps.push('Vadovo civilinių paslaugų pajamos viršija 100 000 €: šis paprastas profilis netinka.');
 if(provider>0&&(!p.providerName||!p.providerCode))gaps.push('Įrašyti IV paslaugų teikėjo duomenis GPM312 ruošiniui.');
 if(psd===null)gaps.push('Patvirtinti PSD prievolės pradžios mėnesį.');
 if(p.serviceCountry==='ee'&&(!p.customerVAT||!/^EE\d{9}$/.test(p.customerVAT)))gaps.push('Patikrinti paslaugų gavėjo Estijos PVM kodą ir registracijos galiojimą.');
 if(p.serviceCountry==='ee'&&!p.estoniaConfirmed)gaps.push('Įvertinti MB paslaugų teikimo vietą ir galimą nuolatinę buveinę Estijoje.');
 if(['ee','other'].includes(p.serviceCountry)&&p.providerA1!=='yes')gaps.push('Paslaugų teikėjo A1 nepatvirtintas: jo socialinio draudimo šalies klausimas nebaigtas.');
 const missing=rows.filter(r=>['income','expense'].includes(r.type)&&!r.file_key);if(missing.length)gaps.push('Trūksta '+missing.length+' pajamų / išlaidų dokumentų priedų.');
 return{year,result,income:total('income'),expenses:total('expense')+total('psd'),psdCosts:total('psd'),psdSource:rows.some(r=>r.type==='psd')?'ledger':'profile',managerCosts:total('manager'),taxable,profitTax:pm,rate,managerPaid:manager,managerSource,dividendsPaid:dividends,providerPaid:provider,managerGpm,dividendGpm,psd,psdPaid,psdRemaining:psd===null||psdPaid===null?null:Math.max(0,psd-psdPaid),gaps,verifiedAt:'2026-11-04',status:gaps.length?'Ruošinys — yra nepatikrintų duomenų':'Ruošinys — duomenys pažymėti patikrintais; EDS nepateikta'};
}
function calculatePreliminaryTax(rows,profile){
 const included=rows.filter(r=>r.type!=='income'||r.paid===true||Number(r.paid)===1);
 const d=calculateTaxDraft(included,profile);
 const parts=[d.profitTax,d.managerGpm,d.dividendGpm,d.psd];
 return {...d,total:d.gaps.length===0&&parts.every(x=>Number.isSafeInteger(x))?parts.reduce((n,x)=>n+x,0):null,basis:'paid-invoices'};
}

async function ensureEmployeeDrafts(env){
 await env.DB.batch([
 env.DB.prepare('CREATE TABLE IF NOT EXISTS document_amount_defaults (issued_by TEXT,period TEXT,amount INTEGER,PRIMARY KEY(issued_by,period))'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS document_invoice_amounts (date TEXT PRIMARY KEY,amount INTEGER NOT NULL CHECK(amount>0))'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS document_day_amounts (date TEXT PRIMARY KEY,amount INTEGER NOT NULL CHECK(amount>0))'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS act_document_details (token TEXT PRIMARY KEY,invoice_ref TEXT NOT NULL,invoice_number TEXT NOT NULL,amount INTEGER NOT NULL,act_number TEXT NOT NULL,period_from TEXT NOT NULL,period_to TEXT NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS employee_document_drafts (token TEXT PRIMARY KEY,id TEXT UNIQUE,kind TEXT,seq INTEGER,date TEXT,amount INTEGER,issued_by TEXT,sent_at TEXT,UNIQUE(kind,seq))'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS employee_document_preparations (token TEXT PRIMARY KEY,id TEXT UNIQUE,kind TEXT,seq INTEGER,date TEXT,amount INTEGER,issued_by TEXT,sent_at TEXT)'),
 env.DB.prepare('INSERT OR IGNORE INTO employee_document_preparations SELECT token,id,kind,seq,date,amount,issued_by,sent_at FROM employee_document_drafts')
 ]);
}
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Strict-Transport-Security':NB_HSTS}});
async function identity(request,env){return currentUser(request,env);}
function validDate(v){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v}
function clean(d){const type=String(d.type||''),date=String(d.date||''),title=String(d.title||'').trim(),number=String(d.number||'').trim(),due_date=String(d.due_date||'');const amount=Number(d.amount),vat=Number(d.vat||0);if(!['income','expense','manager','psd','withdrawal','act','bank_in','bank_out'].includes(type)||!validDate(date)||(due_date&&!validDate(due_date))||!title||title.length>200||number.length>100||!Number.isSafeInteger(amount)||amount<0||amount>100000000000||!Number.isSafeInteger(vat)||vat<0||vat>amount)throw Error('Patikrinkite laukus ir sumas.');return {type,date,title,number,amount,vat:type==='psd'?0:vat,paid:d.paid?1:0,due_date:['income','expense','manager','psd','withdrawal'].includes(type)?due_date:''}}
const assetPaths={
 "/assets/preview-act.jpg":"/assets/aistudio/preview-act_6f2f9d6d_6f2f9d6d.jpg",
 "/assets/preview-invoice.jpg":"/assets/aistudio/preview-invoice_092be9e9_092be9e9.jpg",
 "/":"/index.html",
 "/index.html":"/index.html",
 "/manifest.webmanifest":"/manifest.webmanifest",
 "/icon.svg":"/icon.svg",
 "/theme-init.js":"/theme-init.js",
 "/sw.js":"/sw.js",
 "/registerSW.js":"/registerSW.js",
 "/logo.jpg":"/assets/aistudio/logo_69f86500_69f86500.jpg",
 "/icon.png":"/assets/aistudio/icon_071b6652_071b6652.png",
 "/favicon.ico":"/assets/aistudio/icon_071b6652_071b6652.png",
 "/pwa/manifest.webmanifest":"/manifest.webmanifest",
 "/pwa/icon-192-v5.png":"/assets/aistudio/apple-touch-icon-v7_f281880e_f281880e.png",
 "/pwa/icon-512-v5.png":"/assets/aistudio/apple-touch-icon-v7_f281880e_f281880e.png",
 "/pwa/maskable-512-v5.png":"/assets/aistudio/apple-touch-icon-v7_f281880e_f281880e.png",
 "/pwa/favicon-v5.ico":"/assets/aistudio/icon_071b6652_071b6652.png"
};
const assetTypes={"/assets/preview-act.jpg": "image/jpeg", "/assets/preview-invoice.jpg": "image/jpeg", "/": "text/html; charset=utf-8", "/index.html": "text/html; charset=utf-8", "/manifest.webmanifest": "application/manifest+json; charset=utf-8", "/icon.svg": "image/svg+xml", "/theme-init.js": "application/javascript; charset=utf-8", "/sw.js": "application/javascript; charset=utf-8", "/registerSW.js": "application/javascript; charset=utf-8", "/logo.jpg": "image/jpeg", "/icon.png": "image/png", "/favicon.ico": "image/png", "/pwa/manifest.webmanifest": "application/manifest+json; charset=utf-8", "/pwa/icon-192-v5.png": "image/png", "/pwa/icon-512-v5.png": "image/png", "/pwa/maskable-512-v5.png": "image/png", "/pwa/favicon-v5.ico": "image/png"};
// Atsijungus Safari ir Android vis tiek privalo gauti ikonėles bei manifestą.
for(const [path,type] of [
 ['/apple-touch-icon.png','image/png'],
 ['/pwa/icon-192-v6.png','image/png'],
 ['/pwa/icon-512-v6.png','image/png'],
 ['/pwa/maskable-512-v6.png','image/png'],
 ['/pwa/favicon-v6.ico','image/png'],
 ['/apple-touch-icon-v7.png','image/png'],
 ['/pwa/icon-192-v7.png','image/png'],
 ['/pwa/icon-512-v7.png','image/png'],
 ['/pwa/maskable-512-v7.png','image/png'],
 ['/pwa/favicon-v7.ico','image/png']
]){assetPaths[path]=path.includes('favicon')?'/assets/aistudio/icon_071b6652_071b6652.png':'/assets/aistudio/apple-touch-icon-v7_f281880e_f281880e.png';assetTypes[path]=type}
const NB_PWA_HEAD='<link rel="icon" type="image/x-icon" sizes="any" href="/pwa/favicon-v7.ico">'+
 '<link rel="shortcut icon" href="/favicon.ico?v=7">'+
 '<link rel="icon" type="image/png" sizes="192x192" href="/pwa/icon-192-v7.png">'+
 '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-v7.png">'+
 '<link rel="apple-touch-icon" href="/apple-touch-icon-v7.png">'+
 '<link rel="manifest" href="/manifest.webmanifest">'+
 '<meta name="apple-mobile-web-app-capable" content="yes">'+
 '<meta name="apple-mobile-web-app-title" content="NORDBUILD">';
function vaultPanelMarkup(){return '<section id="nb-vault-panel" class="nb-vault-panel"><strong>🔐 Dokumentų seifas · tik administratoriui</strong><p id="nb-vault-status" role="status">Seifo valdymas kraunamas. Jei mygtukai lieka neaktyvūs, šifravimo failai nepasiekiami arba atnaujinimas įkeltas ne visas.</p><button id="nb-vault-open" type="button" disabled>Atrakinti seifą</button><button id="nb-vault-lock" type="button" disabled>Užrakinti seifą</button><p class="nb-vault-help">Atrakinti – vieną kartą įveskite slaptafrazę ir 15 min. peržiūrėkite dokumentus šiame skirtuke. Užrakinti – uždarykite prieigą iškart, be kodo.</p><details class="nb-vault-advanced"><summary>Papildomi veiksmai</summary><button id="nb-vault-change-passphrase" type="button" disabled>Keisti seifo slaptafrazę</button><p>Senų dokumentų patikra patikrina šifravimą ir užšifruoja likusius senus failus. Kasdienei peržiūrai jos nereikia.</p><button id="nb-vault-migrate" type="button" disabled>Patikrinti senų dokumentų šifravimą</button></details><small>Versija: <button type="button" class="nb-version-trigger" data-nb-version aria-haspopup="dialog" aria-label="Apie programėlę">' + NB_APP_VERSION + '</button></small></section>'}
async function serveAsset(request,env,path,publicPwa=false){
 try{
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
  if(!env?.ASSETS||typeof env.ASSETS.fetch!=='function')return new Response('Assets unavailable',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
  const isViteSpa=path==='/'||path==='/index.html';
  const isWorkbox=/^\/workbox-[A-Za-z0-9._-]+\.js$/.test(path);
  const isViteRootAsset=['/sw.js','/registerSW.js','/theme-init.js','/manifest.webmanifest','/icon.svg'].includes(path)||isWorkbox;
  const isViteAsset=path.startsWith('/assets/')&&!/\.\./.test(path);
  const mapped=isViteSpa?'/':(isViteRootAsset||isViteAsset)?path:assetPaths[path];
  if(!mapped)return new Response('Not found',{status:404});
  const url=new URL(request.url);url.pathname=mapped;url.search='';
  let res;
  try{
   res=await env.ASSETS.fetch(new Request(url.toString(),{method:request.method}));
   if(isViteSpa&&res.status>=300&&res.status<400){
    await res.body?.cancel?.().catch(()=>{});
    const htmlUrl=new URL(request.url);htmlUrl.pathname='/index.html';htmlUrl.search='';
    res=await env.ASSETS.fetch(new Request(htmlUrl.toString(),{method:request.method}));
   }
  }catch(e){
   console.error('ASSETS.fetch error',String(e?.message||e).slice(0,180));
   return new Response('Asset unavailable',{status:502,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
  }
  if(res.status!==200){
   await res.body?.cancel?.().catch(()=>{});
   return new Response('Asset unavailable',{status:502,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
  }
  const extType=(mapped.endsWith('.js')||mapped.endsWith('.mjs'))?'application/javascript; charset=utf-8':mapped.endsWith('.css')?'text/css; charset=utf-8':mapped.endsWith('.webmanifest')?'application/manifest+json; charset=utf-8':mapped.endsWith('.png')?'image/png':mapped.endsWith('.webp')?'image/webp':mapped.endsWith('.jpg')||mapped.endsWith('.jpeg')?'image/jpeg':mapped.endsWith('.svg')?'image/svg+xml':(isViteSpa||mapped.endsWith('.html'))?'text/html; charset=utf-8':'';
  const contentType=assetTypes[path]||extType||res.headers.get('Content-Type')||'application/octet-stream';
  const isHashedVite=/^\/assets\/.*-[A-Za-z0-9_-]{6,}\.(js|mjs|css)$/.test(mapped)||isWorkbox;
  const mustRevalidate=isViteSpa||['/sw.js','/registerSW.js','/manifest.webmanifest'].includes(mapped);
  const cacheControl=mustRevalidate?'no-store, no-cache, must-revalidate':isHashedVite?'public, max-age=31536000, immutable':publicPwa?(path.startsWith('/pwa/')&&/-v[0-9]+\.(?:png|ico)$/.test(path)?'public, max-age=2592000, immutable':'public, max-age=86400'):'no-store';
  const headers=new Headers({'Content-Type':contentType,'Cache-Control':cacheControl,'X-Content-Type-Options':'nosniff','Strict-Transport-Security':NB_HSTS});
  if(!publicPwa||isViteSpa){headers.set('Referrer-Policy','no-referrer');headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');headers.set('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; worker-src 'self' blob:; img-src 'self' data: blob:; frame-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");}
  if(request.method==='HEAD'){await res.body?.cancel?.().catch(()=>{});return new Response(null,{headers});}
  return new Response(res.body,{headers});
 }catch(e){
  console.error('serveAsset error',String(e?.stack||e?.message||e).slice(0,220));
  return new Response('Asset unavailable',{status:502,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 }
}

async function sameDayAmount(env,user,date){
 const source=await nbInvoiceSource(env,user,date);
 return {amount:source?.amount??null,conflict:false,invoiceId:source?.id||null,invoiceNumber:source?.number||null};
}
function newActNumber(date,seq){return 'ADA-'+date+'/'+seq}
const NB_ISSUE_PAUSED_DEFAULTS=new Set(['dkelmelis@gmail.com','ilgauskas@mail.ru','alionakovalionok@gmail.com']);
function nbDefaultIssueAllowed(email){return !NB_ISSUE_PAUSED_DEFAULTS.has(normalizedEmail(email))}
async function nbDocumentPermission(env,user){
 if(user.role==='admin')return {allowed:true,reason:null};
 const email=normalizedEmail(user.email);
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_document_permissions (email TEXT PRIMARY KEY,allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),updated_at TEXT NOT NULL,updated_by TEXT NOT NULL)').run();
 const row=await env.DB.prepare('SELECT allowed FROM nb_document_permissions WHERE email=?').bind(email).first();
 const allowed=row?Number(row.allowed)===1:nbDefaultIssueAllowed(email);
 return {allowed,reason:allowed?null:email==='alionakovalionok@gmail.com'?'funtia':['dkelmelis@gmail.com','ilgauskas@mail.ru'].includes(email)?'missing-acts':'director'};
}
function nbIssuePermissionError(permission){return json({error:permission.reason==='funtia'?'Funte, dokumentus šį kartą paliekam šefui.':permission.reason==='missing-acts'?'Trūksta pirmojo ir antrojo Caverion pasirašytų darbų aktų. Kol jie nepateikti, naujų dokumentų išrašymas sustabdytas.':'Direktorius laikinai sustabdė dokumentų išrašymą.',code:'DOCUMENT_ISSUING_PAUSED',permission},403)}
async function nbSetDocumentPermission(env,actor,email,allowed){
 if(actor.role!=='admin')return authJson({error:'Tik administratoriui.'},403);
 if(!validEmail(email)||typeof allowed!=='boolean')return authJson({error:'Patikrinkite paskyrą ir leidimą.'},400);
 const target=await env.DB.prepare("SELECT email,role FROM auth_users WHERE email=? AND role='viewer'").bind(email).first();
 if(!target)return authJson({error:'Darbuotojo paskyra nerasta.'},404);
 await nbDocumentPermission(env,target);
 const stamp=new Date().toISOString();
 await env.DB.prepare('INSERT INTO nb_document_permissions(email,allowed,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET allowed=excluded.allowed,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(email,allowed?1:0,stamp,actor.email).run();
 return authJson({ok:true,permission:await nbDocumentPermission(env,target)});
}

async function handleRequest(request,env,user){
 const pwaPath=new URL(request.url).pathname;if(pwaPath.startsWith('/pwa/')&&assetPaths[pwaPath])return serveAsset(request,env,pwaPath,true);
 if(!user)return new Response('Prieiga nesuteikta. Prisijunkite prie savo paskyros.',{status:403,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 const url=new URL(request.url),path=url.pathname;
 if(path.startsWith('/api/')){
  try{
   if(path==='/api/document-permission'&&request.method==='GET')return json({permission:await nbDocumentPermission(env,user)});
   if(user.role!=='admin'&&(['/api/issue-number','/api/issue-default'].includes(path)||/^\/api\/send-director\/[0-9a-f-]{36}$/.test(path))){const permission=await nbDocumentPermission(env,user);if(!permission.allowed)return nbIssuePermissionError(permission)}
   await Promise.all([ensureFeatures(env),nbIntegritySchema(env)]);
   if(request.method!=='GET'){if(user.role!=='admin'){
 const allowed=(path==='/api/issue-number'||path==='/api/issue-default'||/^\/api\/send-director\/[0-9a-f-]{36}$/.test(path))&&request.method==='POST';
 if(!allowed)return json({error:'Galite parengti PDF ir siųsti direktoriui. Apskaitos įrašus keičia administratorius.'},403);
}if(request.headers.get('Origin')!==url.origin)return json({error:'Neteisinga užklausos kilmė.'},403)}
   const fixed=await nbIntegrityRoute(request,env,user,path,url);if(fixed)return fixed;
   const feature=await featureRoute(request,env,user,path,url);if(feature)return feature;
   if(path==='/api/me'&&request.method==='GET')return json(user);
   if(path==='/api/bootstrap'&&request.method==='GET'){
    if(user.role==='admin'){
     const [records,usersRes,permsRes]=await Promise.all([
      nbLoadRecordsFast(env,null,1000,0),
      env.DB.prepare("SELECT email,role,enabled FROM auth_users WHERE role='viewer' ORDER BY email").all(),
      env.DB.prepare('SELECT email,allowed FROM nb_document_permissions').all().catch(()=>({results:[]}))
     ]);
     const permMap=new Map((permsRes.results||[]).map(p=>[normalizedEmail(p.email),Number(p.allowed)===1]));
     const users=(usersRes.results||[]).map(account=>{
      const em=normalizedEmail(account.email);
      const allowed=permMap.has(em)?permMap.get(em):nbDefaultIssueAllowed(em);
      const reason=allowed?null:em==='alionakovalionok@gmail.com'?'funtia':['dkelmelis@gmail.com','ilgauskas@mail.ru'].includes(em)?'missing-acts':'director';
      return {...account,documentPermission:{allowed,reason}};
     });
     return json({user,records,users,permission:{allowed:true,reason:null}});
    }
    const [records,permission]=await Promise.all([nbLoadRecordsFast(env,null,1000,0),nbDocumentPermission(env,user)]);
    return json({user,records,permission});
   }
   const identityMatch=path.match(/^\/api\/document-details\/([0-9a-f-]{36})\/(file|act)$/);
   if(identityMatch&&request.method==='POST'){
    const exists=await env.DB.prepare('SELECT id FROM records WHERE id=?').bind(identityMatch[1]).first();if(!exists)return json({error:'Įrašas nerastas.'},404);
    const value=await request.json(),date=String(value.date||''),number=String(value.number||'').trim();
    if(!validDate(date)||!number||number.length>100||identityMatch[2]==='act'&&/^NBP[-_]/i.test(number))return json({error:'Įrašykite būtent šio dokumento datą ir numerį.'},400);
    await env.DB.prepare('INSERT INTO document_attachment_details(record_id,kind,document_date,document_number) VALUES(?,?,?,?) ON CONFLICT(record_id,kind) DO UPDATE SET document_date=excluded.document_date,document_number=excluded.document_number').bind(identityMatch[1],identityMatch[2],date,number).run();return json({ok:true});
   }

   const directorMatch=path.match(/^\/api\/send-director\/([0-9a-f-]{36})$/);
   if(directorMatch&&request.method==='POST'){
    if(!env.RESEND_API_KEY)return json({error:'Nenustatytas RESEND_API_KEY.'},400);
    if(user.role==='viewer'){
     await ensureEmployeeDrafts(env);
     const draft=await env.DB.prepare('SELECT * FROM employee_document_preparations WHERE id=? AND issued_by=?').bind(directorMatch[1],user.email).first();
     if(!env.ADMIN_EMAIL)return json({error:'Nenustatytas administratoriaus el. paštas.'},400);
     if(!draft)return json({error:'Juodraštis nerastas arba nepriklauso jums.'},403);
     const detail=draft.kind==='act'?await env.DB.prepare('SELECT * FROM act_document_details WHERE token=?').bind(draft.token).first():null;
     const number=detail?.act_number||documentNumber(draft.kind,draft.date,draft.seq),label=draft.kind==='act'?'Darbų aktas Nr. '+number:'Sąskaita faktūra Nr. '+number;
     if(draft.sent_at){const receipt=await employeeDocumentReceipt(env,draft,label);return json({ok:true,already_sent:true,receipt_sent:receipt,to:user.email});}

     const data=await request.formData(),file=data.get('file');
     if(!(file instanceof File)||!file.size||file.size>16*1024*1024)return json({error:'Pridėkite PDF iki 10 MB.'},400);
     const bytes=new Uint8Array(await file.arrayBuffer());
     if(String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')return json({error:'Leidžiamas tik PDF.'},400);
     let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));

     const payload={from:env.NOTIFY_FROM||'Nordbuild apskaita <apskaita@pranesimai.nordbuild.org>',to:[env.ADMIN_EMAIL.trim()],subject:'Pasirašymui: '+label,text:'Sveiki,\n\nSiunčiu peržiūrėti ir pasirašyti: '+label+'. PDF pridėtas prie laiško. Pasirašytą dokumentą į apskaitą įkelia administratorius.\n\nParengė: '+draft.issued_by,attachments:[{filename:label+'.pdf',content:btoa(binary)}]};
     const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'employee-signing/'+draft.id},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
     const result=await response.json();if(!response.ok||!result.id)return json({error:'Resend: '+response.status+' '+String(result.message||'Siuntimo klaida').slice(0,180)},502);
     await env.DB.prepare('UPDATE employee_document_preparations SET sent_at=? WHERE id=?').bind(new Date().toISOString(),draft.id).run();
     const receipt=await employeeDocumentReceipt(env,draft,label);return json({ok:true,receipt_sent:receipt,to:user.email});
    }
    const id=directorMatch[1],row=await env.DB.prepare('SELECT d.kind,d.issued_by,r.number,r.file_key,r.file_name,r.updated_at FROM (SELECT kind,issued_by,record_id FROM monthly_document_issues UNION ALL SELECT kind,issued_by,record_id FROM document_issues) d JOIN records r ON r.id=d.record_id WHERE d.record_id=?').bind(id).first();
    if(!row||(user.role!=='admin'&&row.issued_by!==user.email))return json({error:'Dokumentas nerastas arba nepriklauso jums.'},403);
    const data=await request.formData(),file=data.get('file');if(!(file instanceof File)||!file.size||file.size>10*1024*1024)return json({error:'Atrakinkite seifą ir pridėkite PDF.'},400);
    const bytes=new Uint8Array(await file.arrayBuffer());if(String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')return json({error:'Dokumentas nėra PDF.'},400);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const label=row.kind==='act'?'Darbų aktas Nr. '+row.number:'Sąskaita faktūra Nr. '+row.number;
    const filename=label+'.pdf';
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS director_email_deliveries (record_id TEXT PRIMARY KEY,payload TEXT NOT NULL,sent_at TEXT)').run();
    const payload={from:env.NOTIFY_FROM||'Nordbuild apskaita <apskaita@pranesimai.nordbuild.org>',to:['info@nordbuild.org'],subject:label,text:'Sveiki,\n\nSiunčiu parengtą dokumentą: '+label+'. PDF pridėtas prie šio laiško.\n\nDokumentą išrašė: '+row.issued_by+'\n\nPagarbiai,\nNordbuild apskaita',attachments:[{filename,content:btoa(binary)}]};
    await env.DB.prepare('INSERT OR IGNORE INTO director_email_deliveries (record_id,payload) VALUES (?,?)').bind(id,'{}').run();
    const saved=await env.DB.prepare('SELECT payload,sent_at FROM director_email_deliveries WHERE record_id=?').bind(id).first();
    if(saved.sent_at&&saved.sent_at>=row.updated_at)return json({ok:true,already_sent:true,to:'info@nordbuild.org'});
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'nordbuild-director/'+id+'/'+(await sha(C.b64(bytes))).slice(0,24)},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
    const result=await response.json();
    if(!response.ok||!result.id)return json({error:'Resend: '+response.status+' '+String(result.message||'Laiško išsiųsti nepavyko.').slice(0,180)},502);
    await env.DB.batch([env.DB.prepare('UPDATE director_email_deliveries SET sent_at=? WHERE record_id=?').bind(new Date().toISOString(),id),env.DB.prepare("INSERT INTO document_states(record_id,state) VALUES (?,'sent') ON CONFLICT(record_id) DO UPDATE SET state=CASE WHEN state='signed' THEN state ELSE 'sent' END").bind(id)]);
    return json({ok:true,to:'info@nordbuild.org'});
   }
   if(path==='/api/issue-default'&&request.method==='POST'){
    const d=await request.json(),period=String(d.period||''),amount=Number(d.amount);
    if(!validDate(period)||!Number.isSafeInteger(amount)||amount<0||amount>100000000000)return json({error:'Patikrinkite sumą ir datą.'},400);
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS document_amount_defaults (issued_by TEXT,period TEXT,amount INTEGER,PRIMARY KEY(issued_by,period))').run();
    await env.DB.prepare('INSERT INTO document_amount_defaults (issued_by,period,amount) VALUES (?,?,?) ON CONFLICT(issued_by,period) DO UPDATE SET amount=excluded.amount').bind(user.email,period,amount).run();
    return json({ok:true});
   }
   if(path==='/api/issue-default'&&request.method==='GET'){
    const kind=url.searchParams.get('kind'),date=url.searchParams.get('date');
    if(!['invoice','act'].includes(kind)||!validDate(date)||date<'2026-09-01')return json({error:'Pasirinkite datą nuo 2026 m. rugsėjo.'},400);
    const pair=await sameDayAmount(env,user,date);await ensureEmployeeDrafts(env);
    const entered=kind==='invoice'?await env.DB.prepare('SELECT amount FROM document_amount_defaults WHERE issued_by=? AND period=?').bind(user.email,date).first():null;
    const baseSeq=monthlySequence(date);
    const issueTable=user.role==='viewer'?'employee_document_preparations':'monthly_document_issues';
    const latest=await env.DB.prepare('SELECT MAX(seq) AS max_seq FROM '+issueTable+' WHERE kind=? AND '+(user.role==='viewer'?'substr(date,1,7)=? AND issued_by=?':'period=?')).bind(...(user.role==='viewer'?[kind,date.slice(0,7),user.email]:[kind,date.slice(0,7)])).first();
    let existingActMax=0;
    if(kind==='act'){
     // Older acts may exist in the accounting records without a matching
     // monthly_document_issues row. Include their saved document numbers so
     // the next suggested sequence follows the actual issued acts.
     const existingActs=await env.DB.prepare("SELECT r.number,ad.document_number,aa.act_number FROM records r LEFT JOIN document_attachment_details ad ON ad.record_id=r.id AND ad.kind='act' LEFT JOIN act_document_details aa ON aa.token=(SELECT mi.token FROM monthly_document_issues mi WHERE mi.record_id=r.id LIMIT 1) WHERE r.type='act' AND substr(r.date,1,7)=?").bind(date.slice(0,7)).all();
     for(const row of existingActs.results||[]){
      for(const value of [row.act_number,row.document_number,row.number]){
       const match=String(value||'').trim().match(/(?:^|\/)\s*(\d+)$/);
       if(match)existingActMax=Math.max(existingActMax,Number(match[1]));
      }
     }
    }
    const seq=Math.max(baseSeq,Number(latest?.max_seq||0)+1,existingActMax+1);
    return json({kind,seq,number:kind==='act'?newActNumber(date,seq):documentNumber(kind,date,seq),amount:kind==='act'?pair.amount:entered?.amount??pair.amount,paired:kind==='act'&&!!pair.invoiceId,invoiceId:pair.invoiceId,invoiceNumber:pair.invoiceNumber});
   }
   if(path==='/api/issue-number'&&request.method==='POST')return await nbIssueDocument(request,env,user);

   if(path==='/api/records'&&request.method==='GET'){
    const year=url.searchParams.get('year'),offset=Math.min(Number.MAX_SAFE_INTEGER,Math.max(0,Math.floor(Number(url.searchParams.get('offset'))||0)));
    if(year&&!/^\d{4}$/.test(year))return json({error:'Netinkami metai.'},400);
    return json(await nbLoadRecordsFast(env,year,25,offset));
   }
   if(path==='/api/years'&&request.method==='GET')return json((await env.DB.prepare("SELECT DISTINCT substr(date,1,4) year FROM records ORDER BY year DESC").all()).results.map(x=>x.year));
   const match=path.match(/^\/api\/records\/([0-9a-f-]{36})(?:\/(file|act|bank|other))?$/);if(match){if(match[2]&&user.role!=='admin')return json({error:'Dokumentų peržiūra ir atsisiuntimas skirti tik administratoriui ir direktoriui.'},403);const id=match[1];const rec=await env.DB.prepare('SELECT * FROM records WHERE id=?').bind(id).first();if(!rec)return json({error:'Įrašas nerastas.'},404);
    if(match[2]==='bank'&&request.method==='GET'){const f=await env.FILES.get(await nbAttachmentKey(env,id,'bank'));if(!f)return json({error:'Banko informacija nerasta.'},404);return new Response(f.body,{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
    if(match[2]==='act'&&request.method==='GET'){const f=await env.FILES.get(await nbAttachmentKey(env,id,'act'));if(!f)return json({error:'Darbų aktas nerastas.'},404);return new Response(f.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(documentDownloadName(await attachmentIdentity(env,rec,'act'),'act',f.customMetadata?.filename||'darbu-aktas.pdf')),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
    if(match[2]==='other'&&request.method==='GET'){const f=await env.FILES.get(await nbAttachmentKey(env,id,'other'));if(!f)return json({error:'Dokumentas nerastas.'},404);return new Response(f.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(documentDownloadName(rec,'other',f.customMetadata?.filename||'dokumentas.pdf')),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
    if(match[2]==='file'&&request.method==='GET'){if(!rec.file_key)return json({error:'Failo nėra.'},404);const file=await env.FILES.get(rec.file_key);if(!file)return json({error:'Failas nerastas.'},404);return new Response(file.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(documentDownloadName(await attachmentIdentity(env,rec,'file'),'file',rec.file_name)),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})}
   }return json({error:'Nerasta'},404)
  }catch(e){console.error('API error',e);if(/nb_write_guards|CHECK constraint/i.test(e.message))return json({error:'Įrašas pasikeitė kitame lange. Atnaujinkite sąrašą.'},409);return json({error:['Patikrinkite laukus ir sumas.','Failo turinys neatitinka PDF, JPG arba PNG formato.'].includes(e.message)?e.message:'Veiksmo atlikti nepavyko.'},400)}
 }
 return await serveAsset(request,env,path);
}
async function nbLoadRecordsFast(env,year,limit,offset){
 const sql="SELECT r.*,COALESCE(NULLIF(fd.document_date,''),CASE WHEN mi.kind='invoice' THEN mi.date ELSE '' END) AS file_document_date,COALESCE(NULLIF(fd.document_number,''),CASE WHEN mi.kind='invoice' THEN r.number ELSE '' END) AS file_document_number,COALESCE(NULLIF(ad.document_date,''),CASE WHEN mi.kind='act' THEN mi.date ELSE '' END) AS act_document_date,COALESCE(NULLIF(ad.document_number,''),CASE WHEN mi.kind='act' THEN r.number ELSE '' END) AS act_document_number,COALESCE(t.due_date,'') AS due_date,COALESCE(s.state,'') AS document_state,am.record_id AS metadata_present,am.act_name AS cached_act_name,am.other_name AS cached_other_name,am.bank_data AS cached_bank_data FROM records r LEFT JOIN monthly_document_issues mi ON mi.record_id=r.id LEFT JOIN document_attachment_details fd ON fd.record_id=r.id AND fd.kind='file' LEFT JOIN document_attachment_details ad ON ad.record_id=r.id AND ad.kind='act' LEFT JOIN record_terms t ON t.record_id=r.id LEFT JOIN document_states s ON s.record_id=r.id LEFT JOIN attachment_metadata am ON am.record_id=r.id "+(year?'WHERE substr(r.date,1,4)=? ':'')+'ORDER BY r.date DESC,r.created_at DESC,r.id LIMIT ? OFFSET ?';
 const [result,actsRes]=await Promise.all([
  env.DB.prepare(sql).bind(...(year?[year]:[]),limit,offset).all(),
  env.DB.prepare("SELECT m.record_id,d.invoice_ref,d.invoice_number,d.amount,s.source_snapshot FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token LEFT JOIN nb_act_sources s ON s.token=d.token WHERE m.kind='act'").all()
 ]);
 const rawRows=result.results||[];
 const actsById=new Map((actsRes.results||[]).map(a=>[a.record_id,a]));
 const sourcesById=new Map();
 for(const r of rawRows){if(r.type==='income')sourcesById.set(r.id,r);}
 const missingRefs=[];
 for(const r of rawRows){
  const act=actsById.get(r.id);
  if(act?.invoice_ref&&!sourcesById.has(act.invoice_ref))missingRefs.push(act.invoice_ref);
 }
 if(missingRefs.length){
  const resolved=await Promise.all(Array.from(new Set(missingRefs)).map(id=>nbSourceById(env,id)));
  for(const src of resolved){if(src?.id)sourcesById.set(src.id,src);}
 }
 const metas=await Promise.all(rawRows.map(row=>row.metadata_present?Promise.resolve({act_name:row.cached_act_name,other_name:row.cached_other_name,bank_data:row.cached_bank_data}):attachmentMetadata(env,row)));
 return rawRows.map((row,idx)=>{
  const meta=metas[idx];
  const paid_amount=row.paid?row.amount:0;
  const {metadata_present,cached_act_name,cached_other_name,cached_bank_data,...record}=row;
  const act=actsById.get(row.id);
  let link_warning='';
  if(act){
   if(!act.invoice_ref)link_warning='Patikrinkite akto ryšį su sąskaita.';
   else{
    const invoice=sourcesById.get(act.invoice_ref);
    link_warning=!invoice?'Susieta sąskaita pašalinta. Patikrinkite aktą.':(invoice.amount!==act.amount||invoice.number!==act.invoice_number||(act.source_snapshot&&act.source_snapshot!==nbSourceSnapshot(invoice)))?'Sąskaita pakeista. Patikrinkite ir atnaujinkite aktą.':'';
   }
  }
  return {...record,...meta,link_warning,paid_amount,remaining:Math.max(0,row.amount-paid_amount),paid:paid_amount>=row.amount&&row.amount>0?1:0};
 });
}
function monthlySequence(date){const year=Number(date.slice(0,4)),month=Number(date.slice(5,7));return year===2026?Math.max(1,month-8):month}
function documentNumber(kind,date,seq=monthlySequence(date)){return kind==='invoice'?'NBP-'+date.slice(0,4)+'-'+String(seq).padStart(3,'0'):String(seq)}
const featureInitializations=new WeakMap();
async function ensureFeatures(env){
 let task=featureInitializations.get(env.DB);if(!task){task=env.DB.batch([
  env.DB.prepare('CREATE TABLE IF NOT EXISTS record_terms (record_id TEXT PRIMARY KEY,due_date TEXT NOT NULL)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS document_issues (token TEXT PRIMARY KEY,kind TEXT NOT NULL,seq INTEGER NOT NULL,record_id TEXT NOT NULL,date TEXT NOT NULL,amount INTEGER NOT NULL,issued_by TEXT NOT NULL,UNIQUE(kind,seq))'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS monthly_document_issues (token TEXT PRIMARY KEY,kind TEXT NOT NULL,period TEXT NOT NULL,seq INTEGER NOT NULL,record_id TEXT UNIQUE NOT NULL,date TEXT NOT NULL,amount INTEGER NOT NULL,issued_by TEXT NOT NULL)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS document_attachment_details (record_id TEXT NOT NULL,kind TEXT NOT NULL,document_date TEXT NOT NULL DEFAULT \'\',document_number TEXT NOT NULL DEFAULT \'\',PRIMARY KEY(record_id,kind))'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS attachment_metadata (record_id TEXT PRIMARY KEY,act_name TEXT,other_name TEXT,bank_data INTEGER NOT NULL DEFAULT 0)'),
  env.DB.prepare("CREATE TABLE IF NOT EXISTS document_states (record_id TEXT PRIMARY KEY,state TEXT NOT NULL CHECK(state IN ('prepared','sent','signed')))") ,
  env.DB.prepare('CREATE INDEX IF NOT EXISTS records_period_date ON records(date DESC,created_at DESC)')
 ]).catch(e=>{featureInitializations.delete(env.DB);throw e});featureInitializations.set(env.DB,task)}await task;
 await ensureMultipleMonthlyDocuments(env);
}
async function ensureMultipleMonthlyDocuments(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_schema_migrations (migration TEXT PRIMARY KEY, applied_at TEXT NOT NULL)').run();
 const done=await env.DB.prepare('SELECT migration FROM nb_schema_migrations WHERE migration=?').bind('multiple-monthly-documents-v1').first();
 if(done)return;
 await env.DB.batch([
  env.DB.prepare('DROP TRIGGER IF EXISTS caverion_month_insert'),
  env.DB.prepare('DROP TRIGGER IF EXISTS caverion_month_update'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS monthly_document_issues_multi (token TEXT PRIMARY KEY,kind TEXT NOT NULL,period TEXT NOT NULL,seq INTEGER NOT NULL,record_id TEXT UNIQUE NOT NULL,date TEXT NOT NULL,amount INTEGER NOT NULL,issued_by TEXT NOT NULL)'),
  env.DB.prepare('INSERT OR IGNORE INTO monthly_document_issues_multi(token,kind,period,seq,record_id,date,amount,issued_by) SELECT token,kind,period,seq,record_id,date,amount,issued_by FROM monthly_document_issues'),
  env.DB.prepare('DROP TABLE monthly_document_issues'),
  env.DB.prepare('ALTER TABLE monthly_document_issues_multi RENAME TO monthly_document_issues'),
  env.DB.prepare('INSERT INTO nb_schema_migrations(migration,applied_at) VALUES(?,?)').bind('multiple-monthly-documents-v1',new Date().toISOString())
 ]);
}
async function invalidateMetadata(env,id){await env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(id).run()}
async function attachmentMetadata(env,row){
 if(row.metadata_present)return {act_name:row.cached_act_name,other_name:row.cached_other_name,bank_data:row.cached_bank_data};
 const [act,other,bank]=await Promise.all([env.FILES.head(await nbAttachmentKey(env,row.id,'act')),env.FILES.head(await nbAttachmentKey(env,row.id,'other')),env.FILES.head(await nbAttachmentKey(env,row.id,'bank'))]);
 const result={act_name:act?.customMetadata?.filename||null,other_name:other?.customMetadata?.filename||null,bank_data:bank?1:0};
 await env.DB.prepare('INSERT OR IGNORE INTO attachment_metadata(record_id,act_name,other_name,bank_data) VALUES (?,?,?,?)').bind(row.id,result.act_name,result.other_name,result.bank_data).run();return result;
}
async function validateAttachment(file){
 if(file.type==='application/vnd.nordbuild.vault+json'){const raw=await file.text();if(raw.length>16*1024*1024||!globalThis.NBVaultCrypto.valid(JSON.parse(raw)))throw Error('Netinkamas šifruotas dokumentas.');file.nbVault=true;return;}
 const b=new Uint8Array(await file.slice(0,12).arrayBuffer()),ext=file.name.split('.').pop().toLowerCase();
 const pdf=b[0]===37&&b[1]===80&&b[2]===68&&b[3]===70&&b[4]===45,jpg=b[0]===255&&b[1]===216&&b[2]===255,png=b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10;
 if(!(ext==='pdf'&&pdf||['jpg','jpeg'].includes(ext)&&jpg||ext==='png'&&png))throw Error('Failo turinys neatitinka PDF, JPG arba PNG formato.');
}
function dashboardDividendForecast(rows,result){
 if(result.total===null||!Number.isSafeInteger(result.profitTax))return {total:null,dividendGpm:null};
 const paid=r=>r.paid===true||Number(r.paid)===1;
 const sum=(type,paidOnly=false)=>rows.filter(r=>r.type===type&&(!paidOnly||paid(r))).reduce((n,r)=>n+(Number(r.amount)||0),0);
 const balance=sum('income',true)-sum('expense')-sum('manager')-sum('psd');
 const alreadyDistributed=Math.max(sum('withdrawal',true),result.dividendsPaid||0);
 const prospectiveDividend=Math.max(0,balance-result.profitTax-alreadyDistributed);
 const dividendGpm=Math.round(prospectiveDividend*.15);
 return {total:result.total+dividendGpm,dividendGpm};
}
async function featureRoute(request,env,user,path,url){
 if(path==='/api/tax-forecast'&&request.method==='GET'){
  const year=url.searchParams.get('year');if(!/^20(26|27|28)$/.test(year||''))return json({error:'Netinkami metai.'},400);
  if(year!=='2026')return json({year,total:null,reason:'year-not-configured',basis:'paid-invoices'});
  const rows=(await env.DB.prepare('SELECT type,amount,paid FROM records WHERE substr(date,1,4)=?').bind(year).all()).results;
  const sum=(type,paidOnly=false)=>rows.filter(r=>r.type===type&&(!paidOnly||r.paid===true||Number(r.paid)===1)).reduce((n,r)=>n+(Number(r.amount)||0),0);
  // Orientacinis 2026 m. modelis: jokių rankinių šefo profilio reikšmių.
  const managerPaid=sum('manager',true);
  const balance=sum('income',true)-sum('expense')-sum('manager')-sum('psd')+sum('bank_in')-sum('bank_out');
  const dividendBase=Math.max(0,balance);
  const managerGpm=Math.round(managerPaid*.15),prospectiveDividendGpm=Math.round(dividendBase*.15);
  const psdMonths=4,psdMonthly=8048,psd=psdMonths*psdMonthly;
  return json({year,total:managerGpm+prospectiveDividendGpm+psd,reason:null,basis:'paid-invoices',preliminary:true,breakdown:{managerPaid,managerGpm,managerSource:'ledger',balance,dividendBase,prospectiveDividendGpm,psd,psdMonths,psdMonthly,profitTax:null,dividendGpm:null}});
 }
 if(path==='/api/tax-profile/reset'&&request.method==='POST'){
  if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS nordbuild_tax_profiles (year INTEGER PRIMARY KEY,profile_json TEXT NOT NULL,updated_at TEXT NOT NULL)').run();
  await env.DB.prepare('DELETE FROM nordbuild_tax_profiles WHERE year=2026').run();
  return json({ok:true,year:2026});
 }
 if(path==='/api/tax-profile'){
  if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
  if(!['GET','POST'].includes(request.method))return json({error:'Netinkamas metodas.'},405);
  const year=Number(url.searchParams.get('year')||2026);if(![2026,2027,2028].includes(year))return json({error:'Netinkami metai.'},400);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS nordbuild_tax_profiles (year INTEGER PRIMARY KEY,profile_json TEXT NOT NULL,updated_at TEXT NOT NULL)').run();
  if(request.method==='GET'){const row=await env.DB.prepare('SELECT profile_json,updated_at FROM nordbuild_tax_profiles WHERE year=?').bind(year).first();return json({profile:row?JSON.parse(row.profile_json):{providerA1:'unknown',psdStart:'',year:String(year)},updatedAt:row?.updated_at||null})}
  const raw=await request.text();if(raw.length>16000)return json({error:'Nustatymai per dideli.'},400);
  let data;try{data=JSON.parse(raw)}catch{return json({error:'Netinkami duomenys.'},400)}
  const input=data.profile;if(!input||typeof input!=='object'||Array.isArray(input))return json({error:'Trūksta nustatymų.'},400);
  const fields=['companyCode','registrationDate','ownerName','ownerCode','providerName','providerCode','customerVAT','providerA1','profitRate','profitAdjustment','managerPaid','dividendsPaid','providerPaid','psdPaid','psdStart'],checks=['rateConfirmed','accountsConfirmed','paymentsConfirmed','estoniaConfirmed'],profile={year:String(year)};
  for(const key of fields){if(typeof input[key]!=='string'||input[key].length>160)return json({error:'Patikrinkite lauką: '+key},400);profile[key]=input[key].trim()}
  for(const key of checks){if(typeof input[key]!=='boolean')return json({error:'Patikrinkite patvirtinimus.'},400);profile[key]=input[key]}
  const choices={ownerResident:['unknown','lt','other'],otherInsurance:['unknown','yes','no'],otherIncome:['unknown','yes','no'],serviceCountry:['unknown','lt','ee','other'],vatStatus:['unknown','yes','no'],psdObligation:['unknown','yes','no'],providerResident:['unknown','lt','other'],providerActivity:['unknown','iv','company','other'],paymentFrequency:['unknown','monthly','quarterly','other']};
  for(const [key,values]of Object.entries(choices)){const value=input[key]??'unknown';if(!values.includes(value))return json({error:'Patikrinkite veiklos profilį.'},400);profile[key]=value}
  for(const key of ['psdMonthly','managerGpmManual','dividendGpmManual']){const value=input[key]??'';if(typeof value!=='string'||value.length>30||value&&taxAmount(value)===null)return json({error:'Patikrinkite metinių mokesčių sumas.'},400);profile[key]=value.trim()}
  if(!['','0','7','17'].includes(profile.profitRate)||!['unknown','yes','no'].includes(profile.providerA1)||!['',...Array.from({length:12},(_,i)=>String(i+1))].includes(profile.psdStart))return json({error:'Netinkamas pasirinkimas.'},400);
  for(const key of ['profitAdjustment','managerPaid','dividendsPaid','providerPaid','psdPaid'])if(profile[key]&&!/^\d{1,9}([,.]\d{1,2})?$/.test(profile[key].replace(/\s/g,'')))return json({error:'Netinkama suma: '+key},400);
  if(profile.registrationDate&&!validCompanyRegistrationDate(profile.registrationDate,year))return json({error:'Patikrinkite įmonės registracijos datą (iki pasirinkto laikotarpio pabaigos).'},400);
  const updatedAt=new Date().toISOString();await env.DB.prepare('INSERT INTO nordbuild_tax_profiles(year,profile_json,updated_at) VALUES(?,?,?) ON CONFLICT(year) DO UPDATE SET profile_json=excluded.profile_json,updated_at=excluded.updated_at').bind(year,JSON.stringify(profile),updatedAt).run();return json({ok:true,updatedAt});
 }

 if(path==='/api/backup-metadata'&&request.method==='GET'){
  if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
  await ensureEmployeeDrafts(env);const tables=['document_attachment_details','document_states','monthly_document_issues','document_issues','act_document_details','document_day_amounts','document_invoice_amounts','nb_attachment_keys','nb_bank_imports','nb_act_sources'];const out={};for(const table of tables)out[table]=(await env.DB.prepare('SELECT * FROM '+table).all()).results;return json(out);
 }
 if(path==='/api/audit-log'&&request.method==='GET'){
  if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
  await nbAuditSchema(env);
  const rows=(await env.DB.prepare('SELECT id,actor,action,target,detail,created_at FROM nb_audit_log ORDER BY created_at DESC LIMIT 100').all()).results;
  return json({entries:rows||[]});
 }
 const stateMatch=path.match(/^\/api\/state\/([0-9a-f-]{36})$/);
 if(stateMatch&&request.method==='POST'){
  const {state}=await request.json();if(state!==null&&!['prepared','sent','signed'].includes(state))return json({error:'Netinkama būsena.'},400);
  const rec=await env.DB.prepare('SELECT id,number,title FROM records WHERE id=?').bind(stateMatch[1]).first();if(!rec)return json({error:'Įrašas nerastas.'},404);
  if(state===null){await env.DB.prepare('DELETE FROM document_states WHERE record_id=?').bind(rec.id).run();await nbWriteAudit(env,user.email,'state_cleared',rec.number||rec.title,rec.id);return json({ok:true})}
  await env.DB.batch([env.DB.prepare('INSERT INTO document_states(record_id,state) VALUES (?,?) ON CONFLICT(record_id) DO UPDATE SET state=excluded.state').bind(rec.id,state),env.DB.prepare('UPDATE records SET updated_at=? WHERE id=?').bind(new Date().toISOString(),rec.id)]);await nbWriteAudit(env,user.email,'state_changed',rec.number||rec.title,state);return json({ok:true});
 }
 return null;
}
export default {async fetch(request,env){
 let path='';
 try{
  const reqUrl=new URL(request.url);
  path=reqUrl.pathname;
  if(['/icon.png','/favicon.ico','/apple-touch-icon.png','/apple-touch-icon-v7.png','/manifest.webmanifest','/icon.svg','/sw.js','/registerSW.js','/theme-init.js','/logo.jpg'].includes(path)||/^\/workbox-[A-Za-z0-9._-]+\.js$/.test(path))return await serveAsset(request,env,path,true);
  if(path.startsWith('/assets/')&&!/\.\./.test(path))return await serveAsset(request,env,path,true);
  if(path.startsWith('/pwa/')&&assetPaths[path])return await serveAsset(request,env,path,true);
  if(path==='/auth.js')return new Response('Not found',{status:404});
  if(!env?.DB){
   if(path.startsWith('/api/')||path.startsWith('/auth/'))return authJson({error:'Neprijungta Cloudflare D1 duomenų bazė (DB). Patikrinkite Pages nustatymus.'},503);
   return new Response('<!doctype html><html lang="lt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NORDBUILD – Serverio konfigūracija</title><body style="font-family:system-ui;background:#0c1724;color:#edf4fb;padding:32px;max-width:560px;margin:40px auto"><h2>Neprijungta D1 duomenų bazė (DB)</h2><p>Cloudflare Pages nustatymuose (Settings → Functions → Bindings) patikrinkite, ar šiai aplinkai prijungta D1 duomenų bazė pavadinimu <code>DB</code> ir R2 saugykla <code>FILES</code>.</p></body></html>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
  }
  await authDb(env);
  if(path.startsWith('/auth/passkey/'))return await nbPasskeyRoute(request,env,path);
  if(path.startsWith('/auth/'))return await authRoute(request,env,path);
  const user=await identity(request,env);
  if(!user){
   if(path.startsWith('/api/'))return json({error:'Reikia prisijungti'},401);
   if(reqUrl.searchParams.has('auth_token')||path==='/bootstrap'){
    const response=await loginPage(request,env);
    if(request.method==='HEAD')return response;
    return new Response((await response.text()).replace('</title>','</title>'+NB_PWA_HEAD),{status:response.status,headers:response.headers});
   }
   return await serveAsset(request,env,'/',true);
  }
  const vr=await vaultRoute(request,env,user,path);if(vr)return vr;
  if(user.role!=='admin'&&/^\/api\/records\/[0-9a-f-]{36}\/(file|act|other|bank)$/.test(path))return json({error:'Dokumentų peržiūra ir atsisiuntimas skirti tik administratoriui ir direktoriui.'},403);
  const skipVaultEnv=!path.startsWith('/api/')||(request.method==='GET'&&['/api/bootstrap','/api/me','/api/records','/api/years','/api/document-permission'].includes(path));
  const scopedEnv=skipVaultEnv?cloneEnv(env,{VAULT_ADMIN:user.role==='admin'}):cloneEnv(await vaultEnvironment(env),{VAULT_ADMIN:user.role==='admin'});
  if(path==='/irankiai'){
   if(user.role!=='admin')return new Response('Tik administratoriui',{status:403});
   const response=await serveAsset(request,env,'/');
   if(request.method==='HEAD'||response.status!==200)return response;
   return new Response((await response.text()).replace('<body>',['tax','bank'].includes(new URL(request.url).searchParams.get('tool'))?'<body data-page="tools" data-direct-tool="true">':'<body data-page="tools">'),{status:response.status,headers:response.headers});
  }
  if(path==='/darbuotojai'&&user.role==='admin'){
   const response=managePage();
   return new Response((await response.text())
    .replace('</title>','</title>'+NB_PWA_HEAD+'<style>#tax-desk>:not(summary):not(#nb-simple-taxes){display:none!important}#nb-simple-taxes{padding:14px 0;color:#eef4f7}#nb-simple-taxes .nb-tax-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px;margin:8px 0;border:1px solid #405367;border-radius:12px;background:#182c40}#nb-simple-taxes .nb-tax-row span{font-size:14px}#nb-simple-taxes .nb-tax-row strong{font-size:18px;white-space:nowrap}#nb-simple-taxes .nb-tax-highlight{border-color:#849eb6;background:#263d53}#nb-simple-taxes .nb-tax-note{font-size:13px;color:#c2cdd7;line-height:1.55;margin:12px 2px}#nb-simple-taxes h3{margin:8px 2px 12px;font-size:18px}@media(max-width:420px){#nb-simple-taxes .nb-tax-row{padding:11px}#nb-simple-taxes .nb-tax-row strong{font-size:16px}}</style>')
    .replaceAll('v=12-garage-v04','v=12-update02')
    .replace('<summary>🔐 Šefo seifas</summary>','<summary>🔐 Šefo seifas</summary>'+vaultPanelMarkup())
    .replace('<summary>🧮 Mokesčiai</summary>','<summary>🧮 Mokesčiai</summary><div id="nb-simple-taxes"><h3>Automatinė mokesčių prognozė</h3><p class="nb-tax-note">2026 m. · be papildomų duomenų įvedimo</p><p role="status">Skaičiuojama pagal apskaitos žurnalą…</p></div>')
    .replace('>Mokesčių skaičiuoklė</a>','>Preliminarūs mokesčiai</a>')
    .replace("document.querySelector('#tax-desk').addEventListener('toggle',e=>{if(e.currentTarget.open)loadTaxDesk()});",'')
    .replace('</html>','<script src="/preliminary-tax.js?v=12-update02"></script></html>'),
   {status:response.status,headers:response.headers});
  }
  if(path==='/darbuotojai')return new Response('Tik administratoriui',{status:403});
  if(!path.startsWith('/api/'))return await serveAsset(request,env,path);
  return await vaultDocumentResponse(await handleRequest(request,scopedEnv,user),path);
 }catch(err){
  console.error('Worker unhandled error',String(err?.stack||err?.message||err).slice(0,400));
  if(path.startsWith('/api/')||path.startsWith('/auth/'))return authJson({error:'Laikina serverio klaida. Bandykite dar kartą.'},500);
  return new Response('<!doctype html><html lang="lt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NORDBUILD – Klaida</title><body style="font-family:system-ui;background:#0c1724;color:#edf4fb;padding:32px;max-width:560px;margin:40px auto"><h2>Nepavyko užkrauti puslapio</h2><p>Serverio pusėje įvyko klaida. Patikrinkite Cloudflare Workers Logs arba atnaujinkite puslapį po kelių sekundžių.</p></body></html>',{status:500,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
 }
}};

// Standalone Workers authentication. All privileged requests are checked server-side.
const authJson=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Strict-Transport-Security':NB_HSTS}});
async function nbAuditSchema(env){if(!env?.DB)return;await env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_audit_log (id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL)').run()}
async function nbWriteAudit(env,actor,action,target,detail=''){try{if(!env?.DB)return;await nbAuditSchema(env);await env.DB.prepare('INSERT INTO nb_audit_log(id,actor,action,target,detail,created_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),String(actor||'system').slice(0,200),String(action||'event').slice(0,60),String(target||'').slice(0,200),String(detail||'').slice(0,300),new Date().toISOString()).run()}catch{}}
const enc=new TextEncoder();
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const randomToken=()=>{let b=crypto.getRandomValues(new Uint8Array(32));return [...b].map(x=>x.toString(16).padStart(2,'0')).join('')};
const validEmail=s=>typeof s==='string'&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const normalizedEmail=s=>String(s||'').trim().toLowerCase();
const now=()=>Date.now();
const SESSION_IDLE_MS=15*60*1000;
const passwordHash=async(password,salt,iterations=100000)=>{const key=await crypto.subtle.importKey('raw',enc.encode(password),{name:'PBKDF2'},false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations,hash:'SHA-256'},key,256))};
const validPassword=p=>typeof p==='string'&&p.length>=12&&p.length<=128;
const authInitializations=new WeakMap();
async function authDb(env){if(!env?.DB)throw Error('Neprijungta Cloudflare D1 duomenų bazė (DB).');let task=authInitializations.get(env.DB);if(!task){task=env.DB.batch([
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_users (email TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN (\'admin\',\'viewer\')),salt TEXT NOT NULL,password_hash TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,expires INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_links (token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,kind TEXT NOT NULL,expires INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_attempts (id TEXT PRIMARY KEY,tries INTEGER NOT NULL,until_ms INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_totp (email TEXT PRIMARY KEY,secret TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_totp_challenges (token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,expires INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_totp_pending (email TEXT PRIMARY KEY,secret TEXT NOT NULL,expires INTEGER NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS auth_totp_backup (email TEXT NOT NULL,code_hash TEXT NOT NULL PRIMARY KEY)')]).catch(error=>{authInitializations.delete(env.DB);throw error});authInitializations.set(env.DB,task)}await task;}
function cookie(request){return (request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('nb_session='))?.slice(11)||''}
const cookieSet=(token,maxAge)=>`nb_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
async function currentUser(req,env){const t=cookie(req);if(!/^[a-f0-9]{64}$/.test(t))return null;const h=await sha(t),time=now();const row=await env.DB.prepare('SELECT u.email,u.role FROM auth_sessions s JOIN auth_users u ON u.email=s.email WHERE s.token_hash=? AND s.expires>? AND u.enabled=1').bind(h,time).first();if(!row)return null;await env.DB.prepare('UPDATE auth_sessions SET expires=? WHERE token_hash=? AND expires>?').bind(time+SESSION_IDLE_MS,h,time).run();return row}
async function session(env,email){const t=randomToken();await env.DB.prepare('INSERT INTO auth_sessions(token_hash,email,expires) VALUES(?,?,?)').bind(await sha(t),email,now()+SESSION_IDLE_MS).run();return t}
async function rateLimit(env,key,limit=8){const id=await sha(key),t=now();const r=await env.DB.prepare('SELECT tries,until_ms FROM auth_attempts WHERE id=?').bind(id).first();if(r&&r.until_ms>t&&r.tries>=limit)return false;const tries=r&&r.until_ms>t?r.tries+1:1;await env.DB.prepare('INSERT INTO auth_attempts(id,tries,until_ms) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET tries=excluded.tries,until_ms=excluded.until_ms').bind(id,tries,t+15*60000).run();return true}
// Login failures are counted per account and client IP; successful logins clear the counter.
async function loginBlocked(env,key,limit=8){const r=await env.DB.prepare('SELECT tries,until_ms FROM auth_attempts WHERE id=?').bind(await sha(key)).first();return !!(r&&r.until_ms>now()&&r.tries>=limit)}
async function loginFailure(env,key){const id=await sha(key),t=now();await env.DB.prepare('INSERT INTO auth_attempts(id,tries,until_ms) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET tries=CASE WHEN auth_attempts.until_ms>? THEN auth_attempts.tries+1 ELSE 1 END,until_ms=CASE WHEN auth_attempts.until_ms>? THEN auth_attempts.until_ms ELSE excluded.until_ms END').bind(id,1,t+15*60000,t,t).run()}
async function loginClear(env,key){await env.DB.prepare('DELETE FROM auth_attempts WHERE id=?').bind(await sha(key)).run()}
async function mail(env,to,subject,text){if(!env.RESEND_API_KEY||!env.NOTIFY_FROM)throw Error('Nesuvesti RESEND_API_KEY arba NOTIFY_FROM');const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:env.NOTIFY_FROM,to:[to],subject,text})});if(!r.ok)throw Error('Laiško išsiųsti nepavyko')}
async function linkFor(env,email,kind,origin){const t=randomToken();await env.DB.prepare('DELETE FROM auth_links WHERE email=? AND kind=?').bind(email,kind).run();await env.DB.prepare('INSERT INTO auth_links(token_hash,email,kind,expires) VALUES(?,?,?,?)').bind(await sha(t),email,kind,now()+(kind==='invite'?86400000:1800000)).run();return origin+'/?auth_token='+t}
const TOTP_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totpSecret(){const bytes=crypto.getRandomValues(new Uint8Array(20));let bits=0,value=0,out='';for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=TOTP_ALPHABET[(value>>>(bits-=5))&31]}}if(bits)out+=TOTP_ALPHABET[(value<<(5-bits))&31];return out}
function totpBytes(secret){let bits=0,value=0,out=[];for(const c of secret.toUpperCase().replace(/\s/g,'')){const n=TOTP_ALPHABET.indexOf(c);if(n<0)throw Error('Invalid secret');value=(value<<5)|n;bits+=5;if(bits>=8){out.push((value>>>(bits-=8))&255)}}return new Uint8Array(out)}
async function totpAt(secret,counter){const key=await crypto.subtle.importKey('raw',totpBytes(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']);const data=new Uint8Array(8);let n=BigInt(counter);for(let i=7;i>=0;i--){data[i]=Number(n&255n);n>>=8n}const h=new Uint8Array(await crypto.subtle.sign('HMAC',key,data));const o=h[h.length-1]&15;return String(((((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])>>>0)%1000000).padStart(6,'0')}
async function checkTotp(secret,code){if(typeof code!=='string'||!/^\d{6}$/.test(code))return false;const step=Math.floor(now()/30000);for(let d=-1;d<=1;d++)if(await totpAt(secret,step+d)===code)return true;return false}
async function totpOrBackup(env,email,secret,code){if(await checkTotp(secret,code))return true;if(typeof code==='string'&&/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code)){const hash=await sha(code.toUpperCase());const row=await env.DB.prepare('DELETE FROM auth_totp_backup WHERE email=? AND code_hash=? RETURNING code_hash').bind(email,hash).first();return !!row}return false}
function backupCode(){const b=crypto.getRandomValues(new Uint8Array(12));return Array.from(b,x=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x%32]).join('').replace(/(.{4})(.{4})(.{4})/,'$1-$2-$3')}
async function authRoute(req,env,path){if(!path.startsWith('/auth/'))return null;
 const url=new URL(req.url);if(req.method!=='POST'||req.headers.get('Origin')!==url.origin)return authJson({error:'Neleistina užklausa'},403);
 if(path==='/auth/logout'){const t=cookie(req);if(t)await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await sha(t)).run();return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Set-Cookie':cookieSet('',0),'Cache-Control':'no-store'}})}
 let data;try{data=await req.json()}catch{return authJson({error:'Neteisingi duomenys'},400)}
 const email=normalizedEmail(data.email);const ip=req.headers.get('CF-Connecting-IP')||'unknown';
 if(path!=='/auth/login'&&!await rateLimit(env,'auth:'+ip,35))return authJson({error:'Per daug bandymų. Bandykite vėliau.'},429);
 if(path==='/auth/bootstrap'){
  if(!env.ADMIN_EMAIL||!env.AUTH_SETUP_SECRET||!validEmail(env.ADMIN_EMAIL))return authJson({error:'Nesukonfigūruotas ADMIN_EMAIL arba AUTH_SETUP_SECRET'},503);
  const exists=await env.DB.prepare("SELECT email FROM auth_users WHERE role='admin' LIMIT 1").first();if(exists)return authJson({error:'Administratoriaus paskyra jau sukurta'},403);
  if(typeof data.secret!=='string'||data.secret.length<24||await sha(data.secret)!==await sha(env.AUTH_SETUP_SECRET)||!validPassword(data.password))return authJson({error:'Neteisingas registracijos kodas arba per trumpas slaptažodis'},403);
  const salt=randomToken();await env.DB.prepare('INSERT INTO auth_users(email,role,salt,password_hash,enabled,created_at) VALUES(?,?,?,?,1,?)').bind(normalizedEmail(env.ADMIN_EMAIL),'admin',salt,await passwordHash(data.password,salt),now()).run();const t=await session(env,normalizedEmail(env.ADMIN_EMAIL));return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookieSet(t,86400)}})
 }
 if(path==='/auth/login'){
  if(!validEmail(email)||typeof data.password!=='string'||data.password.length>128)return authJson({error:'Neteisingas el. paštas arba slaptažodis'},401);
  const loginKey='login:'+ip+':'+email,loginAcctKey='login-acct:'+email;
  if(await loginBlocked(env,loginKey)||await loginBlocked(env,loginAcctKey,24))return authJson({error:'Per daug neteisingų bandymų. Bandykite po 15 minučių.'},429);
  const u=await env.DB.prepare('SELECT * FROM auth_users WHERE email=? AND enabled=1').bind(email).first();const salt=u?.salt||'invalid-salt';const h=await passwordHash(data.password.slice(0,128),salt);const oldHash=u&&h!==u.password_hash?await passwordHash(data.password.slice(0,128),salt,310000).catch(()=>null):null;if(!u||(h!==u.password_hash&&oldHash!==u.password_hash)){await Promise.all([loginFailure(env,loginKey),loginFailure(env,loginAcctKey)]);return authJson({error:'Neteisingas el. paštas arba slaptažodis'},401)}
  if(oldHash&&oldHash===u.password_hash){await env.DB.prepare('UPDATE auth_users SET password_hash=? WHERE email=?').bind(h,email).run().catch(()=>{});await nbWriteAudit(env,email,'password_hash_upgraded',email,'PBKDF2 310k->100k')}
  await Promise.all([loginClear(env,loginKey),loginClear(env,loginAcctKey)]);
  await nbWriteAudit(env,email,'login',email,'password');
  if(u.role==='admin'&&email===normalizedEmail(env.ADMIN_EMAIL)){
   const factor=await env.DB.prepare('SELECT secret FROM auth_totp WHERE email=? AND enabled=1').bind(email).first();
   if(factor){
    if(!await rateLimit(env,'totp-issue:'+email,10))return authJson({error:'Per daug bandymų. Bandykite po 15 minučių.'},429);
    const challenge=randomToken();await env.DB.prepare('INSERT INTO auth_totp_challenges(token_hash,email,expires) VALUES(?,?,?)').bind(await sha(challenge),email,now()+5*60000).run();return authJson({totp_required:true,challenge});
   }
  }
  const t=await session(env,email);return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookieSet(t,86400)}})
 }

 if(path==='/auth/totp/verify'){
  if(typeof data.challenge!=='string'||!/^[a-f0-9]{64}$/.test(data.challenge))return authJson({error:'Prisijunkite iš naujo.'},403);
  const key='totp:'+ip+':'+await sha(data.challenge);
  if(!await rateLimit(env,key,6))return authJson({error:'Per daug bandymų. Prisijunkite iš naujo po 15 minučių.'},429);
  const row=await env.DB.prepare('SELECT c.email,t.secret FROM auth_totp_challenges c JOIN auth_totp t ON t.email=c.email WHERE c.token_hash=? AND c.expires>? AND t.enabled=1 AND EXISTS(SELECT 1 FROM auth_users u WHERE u.email=c.email AND u.enabled=1 AND u.role=\'admin\')').bind(await sha(data.challenge),now()).first();
  if(!row||row.email!==normalizedEmail(env.ADMIN_EMAIL))return authJson({error:'Neteisingas arba pasibaigęs kodas.'},403);
  const totpAcctKey='totp-acct:'+row.email;
  if(await loginBlocked(env,totpAcctKey,10))return authJson({error:'Per daug bandymų. Prisijunkite iš naujo po 15 minučių.'},429);
  if(!await totpOrBackup(env,row.email,row.secret,data.code)){await loginFailure(env,totpAcctKey);return authJson({error:'Neteisingas arba pasibaigęs kodas.'},403)}
  await Promise.all([loginClear(env,totpAcctKey),env.DB.prepare('DELETE FROM auth_totp_challenges WHERE token_hash=?').bind(await sha(data.challenge)).run()]);
  const t=await session(env,row.email);return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookieSet(t,86400)}})
 }
 if(path==='/auth/request-access'){
  if(!validEmail(email))return authJson({error:'Įveskite teisingą el. pašto adresą.'},400);
  if(!env.ADMIN_EMAIL||!validEmail(env.ADMIN_EMAIL))return authJson({error:'Administratoriaus el. paštas nesukonfigūruotas.'},503);
  if(!await rateLimit(env,'access-request-ip:'+ip,3)||!await rateLimit(env,'access-request-email:'+email,1))return authJson({error:'Prašymas jau išsiųstas. Bandykite vėliau.'},429);
  const existing=await env.DB.prepare('SELECT email FROM auth_users WHERE email=? AND enabled=1').bind(email).first();
  if(existing)return authJson({ok:true,message:'Prašymas gautas. Jei paskyra jau aktyvi, galite prisijungti arba atkurti slaptažodį.'});
  try{await mail(env,normalizedEmail(env.ADMIN_EMAIL),'Nordbuild apskaita – darbuotojas prašo šefo malonės 😎',
    'Sveikas, šefe! 😎\n\nPrie apskaitos durų beldžiasi naujas žmogus. Prašo leidimo prisijungti – gal įsileidžiam?\n\nDarbuotojo el. paštas: '+email+'\n\nJeigu pažįsti šį žmogų ir nori suteikti prieigą, prisijunk prie „Nordbuild apskaita“, atidaryk „Darbuotojai“ ir išsiųsk jam pakvietimą.\n\nJeigu nepažįsti – nieko nedaryk. Prieiga automatiškai nesuteikiama.\n\nNordbuild apskaita');
    return authJson({ok:true,message:'Prašymas išsiųstas direktoriui! Dabar lauk šefo malonės 😎'});
  }catch(e){console.error('Access request email failed',e);return authJson({error:'Nepavyko išsiųsti prašymo. Bandykite vėliau.'},502)}
 }
 if(path==='/auth/forgot'){
  if(validEmail(email)&&await rateLimit(env,'forgot-email:'+email,3)){const u=await env.DB.prepare('SELECT email FROM auth_users WHERE email=? AND enabled=1').bind(email).first();if(u){try{const link=await linkFor(env,email,'reset',url.origin);await mail(env,email,'Nordbuild – slaptažodžio atkūrimas','Slaptažodžio atkūrimo nuoroda (galioja 30 min.): '+link)}catch(e){console.error('Password reset delivery failed',e)}}}return authJson({ok:true,message:'Jeigu paskyra yra, gausite laišką.'})
 }
 if(path==='/auth/set-password'){
  if(typeof data.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token)||!validPassword(data.password))return authJson({error:'Neteisinga nuoroda arba slaptažodis trumpesnis nei 12 simbolių'},400);
  const hash=await sha(data.token);const link=await env.DB.prepare('SELECT * FROM auth_links WHERE token_hash=? AND expires>?').bind(hash,now()).first();if(!link)return authJson({error:'Nuoroda nebegalioja'},403);
  const salt=randomToken(),ph=await passwordHash(data.password,salt);
  if(link.kind==='invite')await env.DB.prepare("INSERT INTO auth_users(email,role,salt,password_hash,enabled,created_at) VALUES(?,'viewer',?,?,1,?) ON CONFLICT(email) DO UPDATE SET salt=excluded.salt,password_hash=excluded.password_hash,enabled=1").bind(link.email,salt,ph,now()).run();
  else await env.DB.prepare('UPDATE auth_users SET salt=?,password_hash=? WHERE email=? AND enabled=1').bind(salt,ph,link.email).run();
  await env.DB.batch([env.DB.prepare('DELETE FROM auth_links WHERE token_hash=?').bind(hash),env.DB.prepare('DELETE FROM auth_sessions WHERE email=?').bind(link.email)]);return authJson({ok:true})
 }
 const user=await currentUser(req,env);if(!user||user.role!=='admin')return authJson({error:'Tik administratoriui'},403);
 if(path==='/auth/totp/status'){const row=await env.DB.prepare('SELECT enabled FROM auth_totp WHERE email=?').bind(user.email).first();return authJson({enabled:!!row?.enabled})}
 if(path==='/auth/totp/setup'){
  const existing=await env.DB.prepare('SELECT enabled FROM auth_totp WHERE email=?').bind(user.email).first();if(existing?.enabled)return authJson({error:'Google Authenticator jau įjungtas.'},409);
  const secret=totpSecret();await env.DB.prepare('INSERT INTO auth_totp(email,secret,enabled) VALUES(?,?,0) ON CONFLICT(email) DO UPDATE SET secret=excluded.secret,enabled=0').bind(user.email,secret).run();
  return authJson({secret,uri:'otpauth://totp/'+encodeURIComponent('Nordbuild apskaita:'+user.email)+'?secret='+secret+'&issuer='+encodeURIComponent('Nordbuild apskaita')+'&algorithm=SHA1&digits=6&period=30'});
 }
 if(path==='/auth/totp/change'){
  if(!['replace','disable'].includes(data.action))return authJson({error:'Nežinomas veiksmas.'},400);
  if(!await rateLimit(env,'totp-change:'+user.email,8))return authJson({error:'Per daug bandymų. Bandykite po 15 minučių.'},429);
  const account=await env.DB.prepare('SELECT salt,password_hash FROM auth_users WHERE email=? AND enabled=1').bind(user.email).first();
  const row=await env.DB.prepare('SELECT secret FROM auth_totp WHERE email=? AND enabled=1').bind(user.email).first();
  if(!account||!row||typeof data.password!=='string'||data.password.length>128||await passwordHash(data.password,account.salt)!==account.password_hash||!await totpOrBackup(env,user.email,row.secret,data.code))return authJson({error:'Patikrinkite slaptažodį ir autentifikatoriaus arba atsarginį kodą.'},403);
  if(data.action==='disable'){
   await env.DB.batch([env.DB.prepare('DELETE FROM auth_totp WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_totp_pending WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_totp_backup WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_totp_challenges WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND token_hash<>?').bind(user.email,await sha(cookie(req)))]);
   return authJson({ok:true});
  }
  const secret=totpSecret();await env.DB.prepare('INSERT INTO auth_totp_pending(email,secret,expires) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET secret=excluded.secret,expires=excluded.expires').bind(user.email,secret,now()+10*60000).run();
  return authJson({secret});
 }
 if(path==='/auth/totp/enable'){
  if(!await rateLimit(env,'totp-enable:'+user.email,8))return authJson({error:'Per daug bandymų. Bandykite po 15 minučių.'},429);
  const pending=await env.DB.prepare('SELECT secret FROM auth_totp_pending WHERE email=? AND expires>?').bind(user.email,now()).first();
  const row=pending||await env.DB.prepare('SELECT secret FROM auth_totp WHERE email=? AND enabled=0').bind(user.email).first();
  if(!row||!await checkTotp(row.secret,data.code))return authJson({error:'Neteisingas kodas arba pasibaigė prijungimo laikas. Patikrinkite Google Authenticator.'},403);
  const codes=Array.from({length:8},backupCode);
  await env.DB.batch([env.DB.prepare('INSERT INTO auth_totp(email,secret,enabled) VALUES(?,?,1) ON CONFLICT(email) DO UPDATE SET secret=excluded.secret,enabled=1').bind(user.email,row.secret),env.DB.prepare('DELETE FROM auth_totp_pending WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_totp_backup WHERE email=?').bind(user.email),...await Promise.all(codes.map(async c=>env.DB.prepare('INSERT INTO auth_totp_backup(email,code_hash) VALUES(?,?)').bind(user.email,await sha(c)))),env.DB.prepare('DELETE FROM auth_totp_challenges WHERE email=?').bind(user.email),env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND token_hash<>?').bind(user.email,await sha(cookie(req)))]);
  return authJson({ok:true,backup_codes:codes});
 }
 if(path==='/auth/document-permission')return nbSetDocumentPermission(env,user,email,data.allowed);
 if(path==='/auth/users'){
  const rows=await env.DB.prepare("SELECT email,role,enabled FROM auth_users WHERE role='viewer' ORDER BY email").all();const users=[];for(const account of rows.results)users.push({...account,documentPermission:await nbDocumentPermission(env,account)});return authJson({users})
 }
 if(path==='/auth/invite'||path==='/auth/reset-user'){
  if(!validEmail(email)||email===normalizedEmail(env.ADMIN_EMAIL))return authJson({error:'Neteisingas darbuotojo el. paštas'},400);
  const old=await env.DB.prepare('SELECT email FROM auth_users WHERE email=?').bind(email).first();if(path==='/auth/reset-user'&&!old)return authJson({error:'Darbuotojas nerastas'},404);
  try{const link=await linkFor(env,email,old?'reset':'invite',url.origin);await mail(env,email,old?'Nordbuild apskaita – atnaujinkite slaptažodį':'Nordbuild apskaita – direktoriaus kvietimas',old?'Sveiki!\n\nDirektorius pasirūpino, kad galėtumėte atnaujinti savo Nordbuild apskaitos slaptažodį.\n\nPaspauskite šią nuorodą ir susikurkite naują slaptažodį (bent 12 simbolių):\n'+link+'\n\nNuoroda galioja 30 minučių. Administratoriaus registracijos kodo nereikia.\n\nIki pasimatymo sistemoje!\nNordbuild apskaita':'Sveiki! 👋\n\nDirektorius kviečia Jus prisijungti prie „Nordbuild apskaita“ komandos. Popierizmo užteks ir be papildomų slaptažodžių nuotykių! 😎\n\nNorėdami pradėti, atidarykite šią asmeninę nuorodą ir susikurkite savo slaptažodį (bent 12 simbolių):\n'+link+'\n\nNuoroda galioja 24 valandas. Jokio administratoriaus kodo nereikia – tik Jūsų naujo slaptažodžio.\n\nSėkmingo darbo!\nNordbuild apskaita');return authJson({ok:true})}catch(e){return authJson({error:'Laiško išsiųsti nepavyko. Patikrinkite el. pašto nustatymus.'},502)}
 }
 if(path==='/auth/disable'){
  if(!validEmail(email)||email===normalizedEmail(env.ADMIN_EMAIL))return authJson({error:'Neteisingas darbuotojo el. paštas'},400);await nbPasskeySchema(env);await env.DB.batch([env.DB.prepare("UPDATE auth_users SET enabled=0 WHERE email=? AND role='viewer'").bind(email),env.DB.prepare('DELETE FROM auth_sessions WHERE email=?').bind(email),env.DB.prepare('DELETE FROM auth_links WHERE email=?').bind(email),env.DB.prepare('DELETE FROM auth_totp_challenges WHERE email=?').bind(email),env.DB.prepare('DELETE FROM nb_passkeys WHERE email=?').bind(email),env.DB.prepare('DELETE FROM nb_passkey_challenges WHERE email=?').bind(email)]);return authJson({ok:true})
 }
 return authJson({error:'Nerasta'},404)
}
const NB_APP_VERSION='2026';
async function loginPage(req,env){const loginParams=new URL(req.url).searchParams;const quietLogin=loginParams.get('signed_out')==='1'||loginParams.get('session_expired')==='1';const showWelcome=false;const adminExists=!!(await env.DB.prepare("SELECT 1 FROM auth_users WHERE role='admin' LIMIT 1").first());const html=`<!doctype html><html lang="lt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nordbuild – Prisijungimas</title><style>body{background:#0c1724;color:#edf4fb;font:16px system-ui;margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:flex-start;justify-content:center;padding:clamp(22px,7dvh,72px) 0 28px;box-sizing:border-box}main{width:min(90vw,410px);background:#16283a;padding:25px;border-radius:20px;box-sizing:border-box}h1{font-size:24px;text-align:center}[hidden]{display:none!important}label{display:block;margin-top:14px}input{box-sizing:border-box;width:100%;padding:14px;border-radius:10px;border:1px solid #60768a;background:#0e1e2c;color:white;font-size:16px}button{background:#16a6a2;color:#07161b;border:0;border-radius:10px;padding:14px;margin-top:18px;width:100%;font-size:16px;font-weight:700}button.secondary{background:transparent;color:#b8d3df;border:1px solid #627887}p{line-height:1.5}#msg{color:#ffcb93}small{color:#b6cad9}#recover{margin-top:14px;border-top:1px solid #526b7e;padding-top:10px}#recover h2{font-size:20px;margin:10px 0}#recover p{color:#dce8f1}#recover input{background:#0c1d2b;border:2px solid #88a7bb;color:#fff}#recover input::placeholder{color:#b7c9d6}@keyframes nbAutoFill{from{opacity:1}to{opacity:1}}input:-webkit-autofill{animation-name:nbAutoFill;animation-duration:.01s}button:disabled{opacity:.6;cursor:wait}.login-help-block{margin-top:36px;text-align:center}.login-help{margin:0;color:#c6d7e4;font-size:14px;line-height:1.5}.login-help-first{display:block;font-size:16px;font-weight:700;color:#edf4fb}.login-help-block button{margin-top:12px}#forgot{margin-top:12px}@media(max-height:620px){body{padding-top:12px}main{padding:17px 22px}h1{margin:6px 0}}#nb-edit-fields{position:relative}#nb-edit-fields.nb-autofill-pending::after{content:"Duomenys užpildyti. Jungiamasi…";position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;text-align:center;background:#16283a;color:#edf4fb;border:1px solid #60768a;border-radius:10px;padding:16px;pointer-events:none}#nb-edit-fields.nb-autofill-pending input{opacity:0}#nb-edit-fields input::selection{background:transparent;color:inherit}</style></head><body><main id="login-shell"><h1>Nordbuild apskaita</h1><p style="text-align:center">Saugus prisijungimas</p><div id="login"><form id="lf"><div id="nb-edit-fields"><label>El. paštas<input id="email" name="username" type="email" autocomplete="${quietLogin?'off':'username'}" ${quietLogin?'readonly':''} autocapitalize="none" spellcheck="false" required></label><label>Slaptažodis<input id="pass" name="password" type="password" autocomplete="${quietLogin?'off':'current-password'}" ${quietLogin?'readonly':''} required></label></div><button type="submit">Prisijungti</button></form><section class="login-help-block" aria-labelledby="forgot-help"><p class="login-help"><span class="login-help-first" id="forgot-help">Atmintis atostogauja?</span></p><button class="secondary" id="forgot" type="button">Atkurti slaptažodį</button></section>${adminExists?"":`<button class="secondary" id="setup">Sukurti administratoriaus paskyrą</button>`}</div><div id="totpform" hidden><h2>Google Authenticator</h2><p>Įveskite 6 skaitmenų kodą iš programėlės arba atsarginį atkūrimo kodą.</p><form id="tf"><label>Patvirtinimo kodas<input id="totpcode" autocomplete="one-time-code" inputmode="numeric" required></label><button>Patvirtinti</button></form><button class="secondary" type="button" id="totpback">Atgal</button></div><div id="recover" hidden><h2>Pamiršote slaptažodį?</h2><p>Įveskite savo el. paštą. Atsiųsime nuorodą naujam slaptažodžiui susikurti.</p><form id="rf"><label>El. paštas<input id="recoveremail" type="email" autocomplete="email" placeholder="vardas@example.com" required></label><button id="recoverbtn">Siųsti atkūrimo nuorodą</button></form><button type="button" class="secondary" id="recoverback">Atgal</button></div><div id="set" hidden><p id="settitle">Naujas slaptažodis</p><form id="sf"><label>Naujas slaptažodis (bent 12 simbolių)<input id="newpass" type="password" autocomplete="new-password" minlength="12" required></label><label id="secretlabel" hidden>Vienkartinis administratoriaus registracijos kodas<input id="secret" type="password"></label><button>Išsaugoti slaptažodį</button></form><button class="secondary" id="back">Atgal</button></div><p id="msg" role="status"></p></main><script>const $=id=>document.getElementById(id),q=new URLSearchParams(location.search),token=q.get('auth_token');let bootstrap=false,totpChallenge='';const show=mode=>{$('login').hidden=mode!=='login';$('totpform').hidden=mode!=='totp';$('set').hidden=mode!=='set';$('recover').hidden=mode!=='recover';$('msg').textContent=''};async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(20000)});const j=await r.json();if(!r.ok)throw Error(j.error||'Nepavyko');return j}if(token){show('set');$('settitle').textContent='Susikurkite naują slaptažodį';$('secretlabel').hidden=true}let loginBusy=false,loginComplete=false,autoStopped=false,manualTyping=false;
let candidateEmail='',candidatePass='',stableSince=0;
const credentialPanel=$('nb-edit-fields');
const coverCredentials=covered=>credentialPanel.classList.toggle('nb-autofill-pending',covered);
const browserAutofilled=()=>{try{return nbPass.matches(':-webkit-autofill')||nbPass.matches(':autofill')}catch(_){return false}};
let explicitLogout=q.get('signed_out')==='1'||q.get('session_expired')==='1';
const welcomeScreen=$('welcome-screen');let welcomePending=!!welcomeScreen,welcomeWasSuspended=false,welcomeTimer;
let credentialIntent=!explicitLogout&&!welcomePending,credentialSuspended=document.visibilityState==='hidden';
const nbEmail=$('email'),nbPass=$('pass');
const releaseFocus=()=>{const active=document.activeElement;if(active&&active.matches&&active.matches('input,textarea,select'))active.blur()};
const lockCredentials=()=>{credentialIntent=false;autoStopped=true;coverCredentials(false);releaseFocus();for(const field of [nbEmail,nbPass]){field.readOnly=true;field.autocomplete='off';}};
const unlockCredentials=event=>{if(!event.isTrusted||welcomePending||document.visibilityState==='hidden')return;credentialSuspended=false;credentialIntent=true;explicitLogout=false;autoStopped=false;for(const field of [nbEmail,nbPass]){field.readOnly=false;field.autocomplete=field===nbEmail?'username':'current-password';}stableSince=Date.now();};
if(explicitLogout||credentialSuspended||welcomePending)lockCredentials();
const finishWelcome=()=>{if(!welcomePending||document.visibilityState==='hidden')return;welcomePending=false;welcomeScreen.remove();$('login-shell').hidden=false;$('login-shell').inert=false;for(const field of [nbEmail,nbPass])field.disabled=false;releaseFocus();if(!welcomeWasSuspended&&!explicitLogout){credentialIntent=true;autoStopped=false;for(const field of [nbEmail,nbPass]){field.readOnly=false;field.autocomplete=field===nbEmail?'username':'current-password';}stableSince=Date.now();}};
const scheduleWelcome=()=>{clearTimeout(welcomeTimer);if(welcomePending&&document.visibilityState!=='hidden')welcomeTimer=setTimeout(finishWelcome,3000);};
if(welcomePending)scheduleWelcome();
window.nbPausePasswordAuto=()=>{autoStopped=true;};
const submitLogin=async(auto=false)=>{
 if(credentialSuspended||document.visibilityState==='hidden'||!credentialIntent||loginBusy||loginComplete||$('login').hidden||$('lf').hidden||!nbEmail.checkValidity()||!nbEmail.value.trim()||!nbPass.value)return;
 if(auto&&autoStopped)return;
 autoStopped=true;loginBusy=true;
 const button=$('lf').querySelector('button');button.disabled=true;button.textContent='Jungiamasi…';
 
 $('msg').textContent='';
 try{
  const result=await post('/auth/login',{email:nbEmail.value.trim(),password:nbPass.value});
  if(result.totp_required){
   loginComplete=true;totpChallenge=result.challenge;releaseFocus();show('totp');
   
  }else{
   loginComplete=true;releaseFocus();location.replace('/');
  }
 }catch(error){
  coverCredentials(false);
  $('msg').textContent=error.name==='TimeoutError'?'Serveris neatsakė per 20 sekundžių. Bandykite dar kartą.':error.message;
  
 }finally{loginBusy=false;button.disabled=false;button.textContent='Prisijungti'}
};
$('lf').onsubmit=event=>{event.preventDefault();if(event.isTrusted&&document.visibilityState!=='hidden'){unlockCredentials(event);submitLogin(false)}};
let totpBusy=false;
$('tf').onsubmit=async event=>{
 event.preventDefault();if(totpBusy)return;totpBusy=true;
 const button=$('tf').querySelector('button');button.disabled=true;
 try{await post('/auth/totp/verify',{challenge:totpChallenge,code:$('totpcode').value.trim()});location.replace('/')}
 catch(error){$('msg').textContent=error.message}
 finally{totpBusy=false;button.disabled=false}
};
$('totpback').onclick=()=>{coverCredentials(false);totpChallenge='';$('totpcode').value='';show('login');loginComplete=false;autoStopped=true;};
const inspectCredentials=()=>{if($('lf').hidden)return;
 if(!credentialIntent||credentialSuspended||explicitLogout||loginBusy||loginComplete||$('login').hidden||document.visibilityState==='hidden')return;
 const email=nbEmail.value.trim(),pass=nbPass.value;
 // Safari may emit insertText for Password AutoFill: its autofill state wins.
 if(browserAutofilled()&&!autoStopped){manualTyping=false}
 if(email&&pass&&nbEmail.checkValidity()&&!manualTyping&&!autoStopped&&!explicitLogout)coverCredentials(true);
 if(!email||!pass||!nbEmail.checkValidity())coverCredentials(false);
 if(email!==candidateEmail||pass!==candidatePass){candidateEmail=email;candidatePass=pass;stableSince=Date.now();
  return;
 }
 if(!email||!pass||!nbEmail.checkValidity()||autoStopped||explicitLogout)return;
 // A single typed character must never submit an unfinished manually entered password.
 if(manualTyping){return}
 if(Date.now()-stableSince>=800)submitLogin(true);
};
const credentialEvent=event=>{
 if(event.isComposing||['insertText','deleteContentBackward','deleteContentForward','insertCompositionText'].includes(event.inputType)){manualTyping=true;coverCredentials(false)}
 else if(event.type==='input'&&event.inputType==='insertReplacementText'){manualTyping=false}
 if(browserAutofilled()){manualTyping=false}
 stableSince=Date.now();inspectCredentials();
};
for(const field of [nbEmail,nbPass]){
 field.addEventListener('input',credentialEvent);field.addEventListener('change',credentialEvent);
 field.addEventListener('animationstart',event=>{if(event.animationName==='nbAutoFill'){manualTyping=false;stableSince=Date.now();inspectCredentials()}});
 field.addEventListener('pointerdown',unlockCredentials,{capture:true});
 field.addEventListener('touchstart',unlockCredentials,{capture:true,passive:true});
 field.addEventListener('keydown',unlockCredentials,{capture:true});
 field.addEventListener('focus',()=>{if(!credentialIntent||credentialSuspended||document.visibilityState==='hidden')releaseFocus()});
}
// Polling also detects AutoFill versions that do not emit input/change events.
const credentialTimer=setInterval(inspectCredentials,150);
document.addEventListener('keydown',event=>{if(event.key==='Tab'&&!$('login').hidden)unlockCredentials(event)},{capture:true});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){credentialSuspended=true;if(welcomePending){welcomeWasSuspended=true;clearTimeout(welcomeTimer);}lockCredentials();}else{credentialSuspended=false;releaseFocus();if(welcomePending)scheduleWelcome();}});
window.addEventListener('pagehide',()=>{credentialSuspended=true;if(welcomePending)welcomeWasSuspended=true;clearTimeout(welcomeTimer);lockCredentials();clearInterval(credentialTimer)});
window.addEventListener('pageshow',event=>{if(event.persisted){credentialSuspended=document.visibilityState==='hidden';lockCredentials();if(welcomePending)scheduleWelcome();}});

$('forgot').onclick=()=>{show('recover');$('recoveremail').value=$('email').value||''};$('recoverback').onclick=()=>show('login');$('rf').onsubmit=async e=>{e.preventDefault();const b=$('recoverbtn');b.disabled=true;try{const j=await post('/auth/forgot',{email:$('recoveremail').value.trim()});$('msg').textContent=j.message||'Jeigu paskyra yra, gausite laišką.'}catch(x){$('msg').textContent=x.message}finally{b.disabled=false}};if($('setup'))$('setup').onclick=()=>{bootstrap=true;show('set');$('settitle').textContent='Administratoriaus registracija';$('secretlabel').hidden=false};$('back').onclick=()=>{bootstrap=false;show('login')};$('sf').onsubmit=async e=>{e.preventDefault();try{await post(bootstrap?'/auth/bootstrap':'/auth/set-password',bootstrap?{secret:$('secret').value,password:$('newpass').value}:{token,password:$('newpass').value});location.replace('/')}catch(x){$('msg').textContent=x.message}};</script><link rel="stylesheet" href="/version-info.css?v=12-garage-v04"><script src="/version-info.js?v=12-garage-v04" defer></script><script src="/passkeys-client.js?v=12-ui6-private-vip"></script></body></html>`;return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; img-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'}})}
function managePage(){return new Response(String.raw`<!doctype html><html lang="lt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Šefo kabinetas 😎</title><style>body{font:16px system-ui;background:#102032;color:white;max-width:520px;margin:30px auto;padding:18px}input,button{padding:12px;font:inherit;border-radius:8px;margin:6px 0}input{width:90%}button{background:#19a7a3;color:#071b22;border:1px solid #38c9c4;font-weight:700;cursor:pointer}button:hover{background:#42c9c4}button:disabled{opacity:.55;cursor:not-allowed}input{box-sizing:border-box;background:#f6fafc;color:#122537;border:2px solid #b7c9d4}input::placeholder{color:#536778;opacity:1}section{padding:16px 0;border-bottom:1px solid #526477}section button{margin:8px 8px 4px 0;background:#203d50;color:#f1fbff;border:1px solid #80b7c4}section button:hover{background:#31566a}.return-btn{display:inline-block;background:#19a7a3;color:#071b22;text-decoration:none;padding:12px 16px;border-radius:8px;border:1px solid #38c9c4;font-weight:700;margin:6px 0 16px}#f button{display:block}#msg{color:#fff2b6;font-weight:600}small{color:#b6cad9}.cabinet-tools summary,.cabinet-employees summary,#totp-section summary{cursor:pointer;font-size:21px;font-weight:700;list-style-position:inside}.cabinet-tools summary small{display:block;font-size:12px;font-weight:400;margin:8px 0 4px}.cabinet-tool-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:18px}.cabinet-tool-grid a,.cabinet-tool-grid button{box-sizing:border-box;margin:0;min-width:0;font:inherit;display:flex;align-items:center;justify-content:center;min-height:64px;padding:10px;background:#203d50;border:1px solid #80b7c4;border-radius:10px;color:#f1fbff;text-align:center;text-decoration:none;font-size:14px;font-weight:600}.cabinet-tool-grid button{font-size:14px;font-weight:600}.employee-permissions{margin:15px 0;padding:13px;border:1px solid #58778d;border-radius:12px;background:#183348}.cabinet-employees .employee-permissions summary{font-size:15px;line-height:1.5}.employee-permissions p{font-size:13px;line-height:1.6;color:#d6e5ee}.employee-permissions button{min-height:44px}.employee-permissions .permission-allow{background:#d2eee3;color:#134d3c;border-color:#8bc5af}.employee-permissions .permission-stop{background:#f2ded1;color:#6c3920;border-color:#ccad97}.cabinet-employees #employee-panel{padding-top:16px}#totp-section h3{font-size:15px;margin-top:20px}#totpchange label{display:block;font-size:13px;margin:12px 0}#totpchange input{display:block;width:100%}#totpchange-error{color:#fff2b6}#totpchange[hidden]{display:none}.cabinet-employees #users section:last-child{border-bottom:0}.cabinet-tools h3{font-size:15px;margin-bottom:6px}.boss-section summary{cursor:pointer;font-size:21px;font-weight:700;list-style-position:inside}.boss-intro{color:#c4d2e0;font-size:14px;margin:16px 0}.boss-period{display:grid;grid-template-columns:1fr 1fr;gap:12px}.boss-period label{font-size:12px;color:#bdd0e0}.boss-period select{display:block;box-sizing:border-box;width:100%;margin-top:6px;border:1px solid #688198;border-radius:9px;background:#1c3349;color:#fff;padding:10px;font:inherit;font-size:15px}.boss-cards{display:grid;gap:12px;margin-top:18px}.boss-cards article{padding:18px;background:#193247;border:1px solid #3e617c;border-radius:14px}.boss-cards article span,.boss-cards article small{display:block}.boss-cards article span{font-size:13px;color:#d0dfea}.boss-cards article strong{display:block;font-size:30px;margin:8px 0;overflow-wrap:anywhere}.boss-cards article small,.boss-fine{font-size:12px;line-height:1.55;color:#c0d0dd}.boss-cards .boss-gold{border-color:#ae9258;background:linear-gradient(125deg,#293845,#1b2c3c)}.boss-row{display:flex;justify-content:space-between;gap:16px;border-bottom:1px solid #3a5268;padding:12px 0;font-size:14px}.boss-row b{white-space:nowrap}.boss-order{border-left:3px solid #cbb075;padding:12px;background:#1b3346;line-height:1.5}#boss-missing{padding-left:20px;font-size:13px;line-height:1.6;overflow-wrap:anywhere}#boss-export{width:100%;margin-top:16px;min-height:52px;background:#d3bd8c;color:#112537;border-color:#d3bd8c;font-weight:700}#boss-loading,#boss-backup-status{font-size:13px;line-height:1.5}.boss-section [hidden]{display:none!important}.cabinet-vip-icon{display:inline-block;font-size:22px;line-height:1;vertical-align:-1px}#nb-passkey-section summary{min-height:44px;align-content:center}button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #ead8aa;outline-offset:4px}.cabinet-google{display:inline-block;width:22px;height:22px;vertical-align:-3px;margin-right:3px}.tax-section>details>summary{cursor:pointer;font-size:21px;font-weight:700;list-style-position:inside}.tax-lead{font-size:17px;font-weight:700;margin-top:20px}.tax-note{font-size:12px;line-height:1.55;color:#c2d1df}.tax-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.tax-section label{display:block;font-size:13px;margin:12px 0;color:#dbe8f2}.tax-section input,.tax-section select{display:block;box-sizing:border-box;width:100%;padding:10px;margin:6px 0 0;border:1px solid #6a859c;border-radius:8px;background:#f5f8fb;color:#122537;font:15px system-ui;min-width:0}.tax-section .tax-check{display:flex;align-items:flex-start;gap:9px;line-height:1.5}.tax-section .tax-check input{width:18px;flex:0 0 18px;margin-top:3px}.tax-result-cards{display:grid;gap:10px;margin-top:18px}.tax-result-cards article{background:#1a3348;border:1px solid #49677f;border-radius:12px;padding:14px}.tax-result-cards span{display:block;font-size:13px;color:#c5d6e5}.tax-result-cards strong{display:block;font-size:25px;margin-top:6px}.tax-deadline{padding:12px 0;border-bottom:1px solid #38516a}.tax-deadline b,.tax-deadline span{display:block}.tax-deadline span{font-size:13px;color:#c5d4e1;margin-top:5px;line-height:1.5}#tax-gaps{font-size:13px;line-height:1.6;padding-left:18px}.tax-sources{margin-top:18px}.tax-sources summary{font-size:15px;cursor:pointer}.tax-sources a{display:block;color:#d9c294;font-size:13px;margin:10px 0}.tax-section [hidden]{display:none!important}#tax-export{width:100%;min-height:52px;background:#d3bd8c;color:#112537;font-weight:700}#tax-save{width:100%;min-height:48px}@media(max-width:380px){.tax-grid{grid-template-columns:1fr}}</style><h1>Šefo kabinetas 😎</h1><a class="return-btn" href="/">Grįžti į apskaitą</a><section id="nb-passkey-section"><details><summary><span class="cabinet-vip-icon" aria-hidden="true">👑</span> VIP <span class="cabinet-vip-icon" aria-hidden="true">👑</span></summary><div id="nb-passkey-manager"></div></details></section><section id="totp-section" hidden><details><summary><svg class="cabinet-google" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.23c1.89-1.74 2.99-4.3 2.99-7.36z"/><path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.61-2.41l-3.23-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.07v2.59A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.41 13.92A6 6 0 0 1 6.1 12c0-.67.11-1.32.31-1.92V7.49H3.07A10 10 0 0 0 2 12c0 1.61.39 3.14 1.07 4.51z"/><path fill="#EA4335" d="M12 5.96c1.47 0 2.79.5 3.82 1.49l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.93 5.49l3.34 2.59A5.99 5.99 0 0 1 12 5.96z"/></svg> Google</summary><h3>Autentifikatorius</h3><p id="totpstatus">Tikrinama...</p><button id="totpretry" type="button" hidden>Bandyti dar kartą</button><button id="totpsetup" type="button" hidden>Prijungti Google Authenticator</button><div id="totp-actions" hidden><button id="totpreplace" type="button">Prijungti iš naujo</button><button id="totpdisable" type="button">Išjungti</button></div><form id="totpchange" hidden><p id="totpchange-note"></p><label>Paskyros slaptažodis<input id="totp-password" type="password" autocomplete="current-password" required maxlength="128"></label><label>Autentifikatoriaus arba atsarginis kodas<input id="totp-current-code" type="text" autocomplete="one-time-code" placeholder="6 skaitmenys arba atsarginis kodas" required maxlength="20"></label><button id="totpchange-submit" type="submit">Tęsti</button><button id="totpchange-cancel" type="button">Atšaukti</button><p id="totpchange-error" role="status"></p></form><div id="totpentry" hidden><p>Google Authenticator programėlėje pasirinkite pridėti paskyrą ir „Enter a setup key“. Paskyros pavadinimas: Nordbuild apskaita. Tipas: Time based.</p><p>Slaptas raktas (niekam neperduokite): <strong id="totpsecret" style="overflow-wrap:anywhere"></strong></p><form id="totpconfirm"><input id="totpcode" placeholder="6 skaitmenų kodas" inputmode="numeric" pattern="[0-9]{6}" required><button>Patvirtinti ir įjungti</button></form></div><div id="backup" hidden><p><strong>Išsaugokite šiuos atsarginius kodus saugioje vietoje. Jie rodomi tik vieną kartą.</strong></p><pre id="backupcodes" style="white-space:pre-wrap"></pre><button id="copybackup" type="button">Kopijuoti atsarginius kodus</button></div></details></section><section class="cabinet-tools"><details><summary>🛠️ Įrankiai</summary><div class="cabinet-tool-grid"><a href="/irankiai?tool=pdf">Atsisiųsti PDF</a><button id="download-backup" type="button">Atsisiųsti ZIP</button><a href="/irankiai?tool=bank">Banko išrašas</a><a href="/irankiai?tool=tax">Mokesčių skaičiuoklė</a></div><p id="backup-status" role="status"></p><button id="backup-share" type="button" hidden>Išsaugoti papkę į Failus</button><a id="backup-download" hidden style="display:none">Atsisiųsti papkę</a></details></section><section class="tax-section"><details id="tax-desk"><summary>🧮 Mokesčiai</summary><p class="tax-lead" id="tax-year-heading">MB „Nordbuild“ · 2026 metai</p><p class="tax-note">Deklaracijų ruošiniai pagal įvestus duomenis. EDS pateikimą ir priėmimą šefas patvirtina atskirai.</p><form id="tax-profile"><h3>Jūsų veiklos profilis</h3><div class="tax-grid"><label>Šefo rezidavimas<select name="ownerResident"><option value="unknown">Nepatvirtinta</option><option value="lt">Lietuva</option><option value="other">Kita šalis</option></select></label><label>Šefas draustas kitur<select name="otherInsurance"><option value="unknown">Nepatvirtinta</option><option value="yes">Taip</option><option value="no">Ne</option></select></label><label>Šefas gauna kitų pajamų<select name="otherIncome"><option value="unknown">Nepatvirtinta</option><option value="yes">Taip</option><option value="no">Ne</option></select></label><label>Paslaugų teikimo šalis<select name="serviceCountry"><option value="unknown">Nepatvirtinta</option><option value="lt">Lietuva</option><option value="ee">Estija</option><option value="other">Kita šalis</option></select></label><label>MB yra PVM mokėtoja<select name="vatStatus"><option value="unknown">Nepatvirtinta</option><option value="yes">Taip</option><option value="no">Ne</option></select></label><label>Yra šio laikotarpio PSD prievolė<select name="psdObligation"><option value="unknown">Nepatvirtinta</option><option value="yes">Taip</option><option value="no">Ne</option></select></label><label>Paslaugų teikėjo rezidavimas<select name="providerResident"><option value="unknown">Nepatvirtinta</option><option value="lt">Lietuva</option><option value="other">Kita šalis</option></select></label><label>Paslaugų teikėjo veiklos forma<select name="providerActivity"><option value="unknown">Nepatvirtinta</option><option value="iv">Individuali veikla</option><option value="company">Įmonė</option><option value="other">Kita</option></select></label><label>Atsiskaitymo periodiškumas<select name="paymentFrequency"><option value="unknown">Nepatvirtinta</option><option value="monthly">Kas mėnesį</option><option value="quarterly">Kas 3 mėnesius</option><option value="other">Kitas</option></select></label></div><div id="tax-annual-manual"><p class="tax-note">Kitų metų arba kitokio pajamų profilio GPM sumas įrašykite patikrinę tų metų taisykles. 2026 m. automatinis GPM skaičiavimas taikomas Lietuvos rezidentui be kitų pajamų.</p><div class="tax-grid"><label>Patikrintas vadovo atlygio GPM, €<input name="managerGpmManual" inputmode="decimal" placeholder="0,00"></label><label>Patikrintas dividendų GPM, €<input name="dividendGpmManual" inputmode="decimal" placeholder="0,00"></label><label id="psd-monthly-label">Patikrinta mėnesio PSD įmoka, €<input name="psdMonthly" inputmode="decimal" placeholder="0,00"></label></div></div><p class="tax-note">Pasirinkite faktinę situaciją. Keičiantis aplinkybėms atnaujinkite šių metų profilį.</p><div class="tax-grid"><label>MB įmonės kodas<input name="companyCode" maxlength="30" autocomplete="off"></label><label>MB įregistravimo data<input name="registrationDate" type="date" min="1900-01-01" max="2026-12-31"></label><label>Šefo vardas ir pavardė<input name="ownerName" maxlength="120"></label><label>Šefo asmens kodas<input name="ownerCode" maxlength="30" autocomplete="off"></label><label>Paslaugų teikėjo vardas ir pavardė<input name="providerName" maxlength="120"></label><label>Paslaugų teikėjo asmens kodas<input name="providerCode" maxlength="30" autocomplete="off"></label><label>Paslaugų gavėjo EE PVM kodas<input name="customerVAT" maxlength="30" placeholder="EE…"></label><label>Paslaugų teikėjo A1<select name="providerA1"><option value="unknown">Nepatvirtinta</option><option value="yes">Yra — dokumentas patikrintas</option><option value="no">Nėra</option></select></label></div><h3>MB pelno mokestis</h3><label>Pasirinktų metų pelno mokesčio tarifas<select name="profitRate"><option value="">Dar nenustatytas</option><option value="0">0 % — jei tenkinamos lengvatos sąlygos</option><option value="7">7 % — jei tenkinamos lengvatos sąlygos</option><option value="17">17 % — bendrasis tarifas</option></select></label><p class="tax-note">0 % nėra automatinis: tikrinamos pirmų dviejų laikotarpių, pajamų, susijusių vienetų ir veiklos tęstinumo sąlygos.</p><label class="tax-check"><input name="rateConfirmed" type="checkbox">Pasirinkto tarifo sąlygos patikrintos</label><label>Neleidžiami atskaitymai ir kiti pelną didinantys patikslinimai, €<input name="profitAdjustment" inputmode="decimal" placeholder="0,00"></label><label class="tax-check"><input name="accountsConfirmed" type="checkbox">Pasirinktų metų pajamos, sąnaudos ir vadovo atlygio sąnaudos pilnai įvestos, pagrįstos ir priskirtos tinkamam laikotarpiui</label><h3>Faktiškai išmokėta per pasirinktus metus</h3><p class="tax-note">Įrašykite bendras sumas prieš GPM, pagal mokėjimus. Sąskaitos data ir išmokėjimo data gali skirtis. Nulis taip pat turi būti įrašytas.</p><div class="tax-grid"><label>Šefui už vadovavimą, €<input name="managerPaid" inputmode="decimal" placeholder="0,00"></label><label>Šefui dividendų, €<input name="dividendsPaid" inputmode="decimal" placeholder="0,00"></label><label>IV paslaugų teikėjui, €<input name="providerPaid" inputmode="decimal" placeholder="0,00"></label><label>Sumokėta PSD už MB narį, €<input name="psdPaid" inputmode="decimal" placeholder="0,00"></label><label>PSD prievolės pradžios mėnuo<select name="psdStart"><option value="">Pasirinkite</option><option value="1">Sausis</option><option value="2">Vasaris</option><option value="3">Kovas</option><option value="4">Balandis</option><option value="5">Gegužė</option><option value="6">Birželis</option><option value="7">Liepa</option><option value="8">Rugpjūtis</option><option value="9">Rugsėjis</option><option value="10">Spalis</option><option value="11">Lapkritis</option><option value="12">Gruodis</option></select></label></div><label class="tax-check"><input name="paymentsConfirmed" type="checkbox">Faktinių išmokėjimų sumos ir PSD laikotarpis patikrinti</label><label class="tax-check"><input name="estoniaConfirmed" type="checkbox">Paslaugų PVM ir MB nuolatinės buveinės Estijoje klausimai įvertinti pagal sutartį ir faktinę veiklą</label><p class="tax-note">Paslaugų teikėjo mokesčiai ir tarpvalstybinės veiklos prievolės tikrinami pagal pasirinktą veiklos formą ir faktines aplinkybes.</p><button type="submit" id="tax-save">Išsaugoti ir skaičiuoti</button><p id="tax-save-status" role="status"></p></form><div id="tax-results" hidden><div class="tax-result-cards" id="tax-numbers"></div><h3>Dar reikia patikrinti</h3><ul id="tax-gaps"></ul></div><details class="tax-sources"><summary>Taisyklių šaltiniai</summary><p class="tax-note">2026 m. formulės tikrintos 2026-11-04. Kitų metų GPM ir mėnesio PSD reikšmes įrašykite patikrinę tų metų taisykles.</p><a href="https://www.vmi.lt/evmi/5724" target="_blank" rel="noopener">VMI · pelno mokestis ↗</a><a href="https://www.vmi.lt/evmi/5725" target="_blank" rel="noopener">VMI · GPM nuo 2026 m. ↗</a><a href="https://sodra.lt/imokos/esu-mazosios-bendrijos-narys" target="_blank" rel="noopener">Sodra · MB nario įmokos ↗</a><a href="https://www.emta.ee/en/business-client/registration-business/non-residents-e-residents/taxation-profit-permanent" target="_blank" rel="noopener">Estija · nuolatinė buveinė ↗</a></details></details></section><section class="boss-section"><details id="boss-minute"><summary>🔐 Šefo seifas</summary><div class="boss-intro">Visa padėtis. Be ilgų kalbų.</div><div class="boss-period"><label>Metai<select id="boss-year"><option>2026</option><option>2027</option><option>2028</option></select></label><label>Mėnuo<select id="boss-month"><option value="">Visi mėnesiai</option></select></label></div><p id="boss-loading" role="status">Išskleiskite suvestinę.</p><div id="boss-content" hidden><div class="boss-cards"><article><span>Rezultatas prieš mokesčius</span><strong id="boss-result"></strong><small>Pajamos − Išlaidos − Vadovo atlygis.</small></article><article class="boss-gold"><span>Po MB pelno mokesčio</span><strong id="boss-net"></strong><small id="boss-tax-note"></small></article></div><h3>Išmokos šefui</h3><div class="boss-row"><span>Išmokėtas vadovo atlygis</span><b id="boss-manager"></b></div><div class="boss-row"><span>Išmokėti dividendai</span><b id="boss-withdrawal"></b></div><h3>Dokumentų tvarka</h3><p id="boss-order" class="boss-order"></p><ul id="boss-missing"></ul><button type="button" id="boss-export">Buhalterei paruošta papkė ↓</button><p class="boss-fine">Pasirinkto laikotarpio PDF suvestinė ir pridėti dokumentai vienoje papkėje.</p></div><p id="boss-backup-status" role="status"></p><button id="boss-backup-share" type="button" hidden>Išsaugoti papkę į Failus</button><a id="boss-backup-download" hidden style="display:none">Atsisiųsti papkę</a></details></section><section class="cabinet-employees"><details><summary>👥 Darbuotojai</summary><div id="employee-panel"><p>Pakvieskite darbuotoją el. paštu. Jis pats susikurs slaptažodį.</p><form id="f"><input type="email" id="email" placeholder="Darbuotojo el. paštas" required><button>Pakviesti darbuotoją</button></form><p id="msg"></p></div><div id="users"></div></details></section><section class="tax-section declarations-section"><details id="declarations-desk"><summary>🏛️ Deklaracijos</summary><label for="tax-year">Mokesčių ir deklaracijų metai<select id="tax-year"><option>2026</option><option>2027</option><option>2028</option></select></label><p class="tax-note">Pasirinktų metų nustatymai saugomi atskirai.</p><p class="tax-lead" id="declaration-year-heading">2026 metų deklaracijų ruošiniai</p><p class="tax-note">Skaičiavimai ir nustatymai — skiltyje „Mokesčiai“.</p><div id="declaration-results" hidden><h3>Deklaracijų kalendorius</h3><p id="tax-calendar-note" class="tax-note"></p><div class="tax-deadline" data-calendar-2026><b>GPM312 · MB išmokos</b><span>Už 2026 m. — iki 2027-02-15.</span></div><div class="tax-deadline" data-calendar-2026><b>GPM311 · šefo pajamos</b><span>Įprastas terminas — kitų metų gegužės 1 d.; už 2026 m. dėl savaitgalio — 2027-05-03.</span></div><div class="tax-deadline" data-calendar-2026><b>PLN204 · MB pelno mokestis</b><span>Už 2026 m. — iki 2027-06-15, kai mokestiniai metai kalendoriniai.</span></div><div class="tax-deadline" data-calendar-2026><b>PSD · kas mėnesį</b><span>2026 m. minimumas — 80,48 € už prievolės mėnesį, iki mėnesio paskutinės dienos.</span></div><div class="tax-deadline" data-calendar-2026><b>Finansinės ataskaitos · Registrų centras</b><span>Patvirtinti per 4 mėn. nuo metų pabaigos, pateikti per 30 dienų nuo patvirtinimo. Šioje papkėje metinių finansinių ataskaitų rinkinio dar nėra.</span></div><p class="tax-note">GPM313 / SAV prievolės vertinamos atskirai, jei atsiranda A klasės išmokų arba lėšų asmeniniams poreikiams. Šis profilis skirtas vadovo atlygiui, dividendams ir IV paslaugoms.</p><button id="tax-export" type="button">Paruošti deklaracijų ruošinių papkę ↓</button><p class="tax-note">PDF skaičiavimai, GPM312 / GPM311 / PLN204 duomenų lentelės, dokumentai ir šaltiniai. CSV bei PDF nėra oficialios EDS importo formos; automatiškai niekas nepateikiama.</p></div><p id="tax-backup-status" role="status"></p><button id="tax-backup-share" type="button" hidden>Išsaugoti papkę į Failus</button><a id="tax-backup-download" hidden style="display:none">Atsisiųsti papkę</a></details></section>

<link rel="stylesheet" href="/version-info.css?v=12-garage-v04"><script src="/version-info.js?v=12-garage-v04" defer></script><script src="/passkeys-client.js?v=12-ui6-private-vip" defer></script><link rel="stylesheet" href="/vault.css?v=20261106-psd-balansas-1"><script src="/vault-crypto.js?v=20261112-v12-years"></script><script src="/vault-client.js?v=20261111-v12-ui2"></script><script src="/document-reader.js"></script><script>async function api(path,data={}){const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);try{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify(data),signal:controller.signal});const raw=await r.text();let j;try{j=JSON.parse(raw)}catch{throw Error('Serveris grąžino netinkamą atsakymą (HTTP '+r.status+'). Patikrinkite Cloudflare Worker ir D1 duomenų bazę.')}if(!r.ok)throw Error((j.error||'Serverio klaida')+' (HTTP '+r.status+')');return j}catch(e){if(e.name==='AbortError')throw Error('Serveris neatsakė per 12 sekundžių. Bandykite dar kartą.');throw e}finally{clearTimeout(timeout)}}async function totpStatus(){const j=await api('/auth/totp/status');document.querySelector('#totpstatus').textContent=j.enabled?'Google Authenticator įjungtas.':'Dar neprijungtas. Dabartinis prisijungimas veikia įprastai.';document.querySelector('#totpsetup').hidden=j.enabled;document.querySelector('#totp-actions').hidden=!j.enabled}document.querySelector('#totpsetup').onclick=async()=>{try{const j=await api('/auth/totp/setup');document.querySelector('#totpsecret').textContent=j.secret;document.querySelector('#totpentry').hidden=false;document.querySelector('#totpstatus').textContent='Pridėkite raktą į Google Authenticator ir patvirtinkite kodu.'}catch(e){document.querySelector('#totpstatus').textContent=e.message}};document.querySelector('#totpconfirm').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button');if(button.disabled)return;button.disabled=true;try{const j=await api('/auth/totp/enable',{code:document.querySelector('#totpcode').value});document.querySelector('#totpentry').hidden=true;document.querySelector('#totpsecret').textContent='';document.querySelector('#totpcode').value='';document.querySelector('#backup').hidden=false;document.querySelector('#backupcodes').textContent=j.backup_codes.join('\n');await totpStatus()}catch(e){document.querySelector('#totpstatus').textContent=e.message}finally{button.disabled=false}};document.querySelector('#copybackup').onclick=()=>navigator.clipboard.writeText(document.querySelector('#backupcodes').textContent);let totpAction='';
function showTotpChange(action){totpAction=action;const form=document.querySelector('#totpchange');form.reset();form.hidden=false;document.querySelector('#totpchange-error').textContent='';document.querySelector('#totp-actions').hidden=true;document.querySelector('#totpentry').hidden=true;document.querySelector('#backup').hidden=true;document.querySelector('#totpchange-note').textContent=action==='replace'?'Norėdami perkelti į kitą telefoną ar autentifikatoriaus paskyrą, patvirtinkite dabartinius prisijungimo duomenis. Senasis autentifikatorius veiks, kol patvirtinsite naująjį.':'Patvirtinkite autentifikatoriaus išjungimą. Toliau prisijungsite paskyros slaptažodžiu.';document.querySelector('#totpchange-submit').textContent=action==='replace'?'Prijungti iš naujo':'Patvirtinti išjungimą'}
document.querySelector('#totpreplace').onclick=()=>showTotpChange('replace');document.querySelector('#totpdisable').onclick=()=>showTotpChange('disable');
document.querySelector('#totpchange-cancel').onclick=()=>{document.querySelector('#totpchange').reset();document.querySelector('#totpchange').hidden=true;document.querySelector('#totp-actions').hidden=false};
document.querySelector('#totpchange').onsubmit=async e=>{e.preventDefault();const button=document.querySelector('#totpchange-submit');if(button.disabled)return;button.disabled=true;document.querySelector('#totpchange-error').textContent='';try{const j=await api('/auth/totp/change',{action:totpAction,password:document.querySelector('#totp-password').value,code:document.querySelector('#totp-current-code').value.trim()});document.querySelector('#totpchange').reset();document.querySelector('#totpchange').hidden=true;if(totpAction==='replace'){document.querySelector('#totpsecret').textContent=j.secret;document.querySelector('#totpentry').hidden=false;document.querySelector('#totpstatus').textContent='Pridėkite naują raktą Google Authenticator ir patvirtinkite jo kodu per 10 minučių. Iki patvirtinimo galioja senasis autentifikatorius.';}else{document.querySelector('#totpentry').hidden=true;document.querySelector('#totpsecret').textContent='';document.querySelector('#backupcodes').textContent='';await totpStatus();}}catch(error){document.querySelector('#totpchange-error').textContent=error.message}finally{button.disabled=false}};
totpStatus().catch(e=>{document.querySelector('#totpstatus').textContent='Nepavyko patikrinti: '+e.message;document.querySelector('#totpsetup').hidden=true;document.querySelector('#totpretry').hidden=false});document.querySelector('#totpretry').onclick=()=>{document.querySelector('#totpretry').hidden=true;document.querySelector('#totpstatus').textContent='Tikrinama...';totpStatus().catch(e=>{document.querySelector('#totpstatus').textContent='Nepavyko patikrinti: '+e.message;document.querySelector('#totpretry').hidden=false})};async function load(){const j=await api('/auth/users');document.querySelector('#users').replaceChildren(...j.users.map(u=>{
 const s=document.createElement('section'),p=document.createElement('p');const nick={'ilgauskas77@gmail.com':'Ilgas','dkelmelis@gmail.com':'Darius','ilgauskas@mail.ru':'Tomas','alionakovalionok@gmail.com':'Funtia'}[String(u.email).toLowerCase()];p.textContent=(nick?nick+' · ':'')+u.email+' – '+(u.enabled?'Aktyvus':'Užblokuotas');s.append(p);
 const permissions=document.createElement('details');permissions.className='employee-permissions';const summary=document.createElement('summary');summary.textContent='📄 Dokumentų išrašymo leidimas';permissions.append(summary);
 const note=document.createElement('p');note.textContent='Leidimas galioja sąskaitoms ir darbų aktams. Pakeitimas taikomas ir jau prisijungusiam darbuotojui.';permissions.append(note);
 const status=document.createElement('p');status.setAttribute('role','status');const toggle=document.createElement('button');toggle.type='button';let permission=u.documentPermission;function paint(){status.textContent=permission.allowed?'Išrašymas leidžiamas.':'Išrašymas sustabdytas. Darbuotojui rodoma informacinė žinutė.';toggle.textContent=permission.allowed?'Sustabdyti išrašymą':'Leisti išrašyti dokumentus';toggle.className=permission.allowed?'permission-stop':'permission-allow';toggle.setAttribute('aria-pressed',String(permission.allowed))}paint();
 toggle.onclick=async()=>{if(toggle.disabled)return;toggle.disabled=true;try{const result=await api('/auth/document-permission',{email:u.email,allowed:!permission.allowed});permission=result.permission;paint();status.textContent+=' ✓ Išsaugota.'}catch(e){status.textContent='Nepavyko pakeisti: '+e.message}finally{toggle.disabled=false}};permissions.append(status,toggle);s.append(permissions);
 for(const [label,path] of [['Nauja slaptažodžio nuoroda','/auth/reset-user'],['Blokuoti','/auth/disable']]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=async()=>{if(b.disabled||path==='/auth/disable'&&!confirm('Blokuoti?'))return;b.disabled=true;try{await api(path,{email:u.email});document.querySelector('#msg').textContent='Atlikta';await load()}catch(e){document.querySelector('#msg').textContent=e.message}finally{b.disabled=false}};s.append(b)}return s}))}
document.querySelector('#f').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button');if(button.disabled)return;button.disabled=true;try{await api('/auth/invite',{email:document.querySelector('#email').value.trim()});document.querySelector('#msg').textContent='Pakvietimas išsiųstas';await load()}catch(e){document.querySelector('#msg').textContent=e.message}finally{button.disabled=false}};load().catch(e=>document.querySelector('#msg').textContent=e.message)</script><script>function todayLT(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Vilnius',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}async function backupApi(path){const r=await fetch(path,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}const zipCRC=(()=>{const table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0}return bytes=>{let crc=0xffffffff;for(const b of bytes)crc=table[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0}})();
function zipStore(entries){
 const parts=[],central=[];let offset=0,centralSize=0;const encode=new TextEncoder(),stamp=new Date(),dosTime=(stamp.getHours()<<11)|(stamp.getMinutes()<<5)|(stamp.getSeconds()>>1),dosDate=((stamp.getFullYear()-1980)<<9)|((stamp.getMonth()+1)<<5)|stamp.getDate();
 if(entries.length>65535)throw Error('Per daug failų vienam ZIP archyvui.');
 for(const entry of entries){const name=encode.encode(entry.name),bytes=entry.bytes,crc=zipCRC(bytes),local=new Uint8Array(30),v=new DataView(local.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(10,dosTime,true);v.setUint16(12,dosDate,true);v.setUint32(14,crc,true);v.setUint32(18,bytes.length,true);v.setUint32(22,bytes.length,true);v.setUint16(26,name.length,true);
 const head=new Uint8Array(46),c=new DataView(head.buffer);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint16(12,dosTime,true);c.setUint16(14,dosDate,true);c.setUint32(16,crc,true);c.setUint32(20,bytes.length,true);c.setUint32(24,bytes.length,true);c.setUint16(28,name.length,true);c.setUint32(42,offset,true);parts.push(local,name,bytes);central.push(head,name);offset+=30+name.length+bytes.length;centralSize+=46+name.length;
 }
 const end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);return new Blob([...parts,...central,end],{type:'application/zip'});
}
async function allRecords(year=''){
 const rows=[];for(let offset=0;;offset+=25){const batch=await backupApi('/api/records?offset='+offset+(year?'&year='+encodeURIComponent(year):''));rows.push(...batch);if(batch.length<25)break}return rows;
}
let backupURL=null;
function safeFilename(name){return String(name||'dokumentas').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+/,'_').slice(0,140)||'dokumentas'}

function documentDownloadName(row,kind,original){
 const types={income:'Saskaita',expense:'Islaidos',manager:'Vadovo_atlygis',psd:'Vadovo_PSD',withdrawal:'Dividendai',act:'Darbu_aktas',bank_in:'Banko_iplauka',bank_out:'Banko_ismoka'};
 const label=kind==='act'?'Darbu_aktas':kind==='other'?'Kitas_dokumentas':kind==='bank'?'Banko_duomenys':types[row.type]||'Dokumentas';
 const ext=kind==='bank'?'json':((String(original||'').match(/\.([a-z0-9]{1,8})$/i)||[])[1]||'pdf').toLowerCase();
 const clean=value=>safeFilename(String(value||'').normalize('NFKC')).replace(/\s+/g,'_').replace(/[. ]+$/g,'').slice(0,64);
 const own=kind==='act',name=String(original||'');
 let number=row[kind+'_document_number']||'';
 if(!number&&own){number=row.act_number||(row.type==='act'&&!/^NBP[-_]/i.test(row.number||'')?row.number:'')||((name.match(/\bADA[-_](20\d{2}[-_]\d{2}[-_]\d{2})[_/]([0-9]+)/i)||[]).slice(1).join('/'));if(!number){const m=name.match(/(?:aktas|aktas\s+Nr\.?|Nr\.?)\s*([0-9]+)(?:\.pdf|$)/i);if(m)number=m[1]}if(/^NBP[-_]/i.test(number))number='';}
 if(own&&/^20\d{2}[-_]\d{2}[-_]\d{2}\//.test(number))number='ADA-'+number;
 if(!number&&!own)number=row.number||'';
 let date=row[kind+'_document_date']||row.document_date||'';
 if(!date&&own){const m=String(number).match(/^ADA[-_](20\d{2}[-_]\d{2}[-_]\d{2})/i);if(m)date=m[1].replace(/_/g,'-');}
 if(!['file','act'].includes(kind))date=date||row.date||'';
 return [clean(date||'Be_datos'),label,clean(row.title||'NORDBUILD'),number?clean(number):'Be_numerio'].join('_')+'.'+ext;
}
function backupDocumentPath(row,kind,filename,entries){
 const name=documentDownloadName(row,kind,filename),dot=name.lastIndexOf('.');let path='Dokumentai/'+name,n=2;
 while(entries.some(entry=>entry.name.toLowerCase()===path.toLowerCase()))path='Dokumentai/'+name.slice(0,dot)+'_'+n+++name.slice(dot);
 return path;
}

async function createBackup(options={}){
 const prefix=options.tax?'tax-backup':options.accountant?'boss-backup':'backup';const button=document.querySelector(options.tax?'#tax-export':options.accountant?'#boss-export':'#download-backup'),status=document.querySelector('#'+prefix+'-status'),link=document.querySelector('#'+prefix+'-download');if(!button||button.disabled)return;button.disabled=true;link.hidden=true;link.style.display='none';document.querySelector('#'+prefix+'-share').hidden=true;if(backupURL){URL.revokeObjectURL(backupURL);backupURL=null}for(const id of ['backup-download','boss-backup-download','backup-share','boss-backup-share','tax-backup-share','tax-backup-download']){const el=document.querySelector('#'+id);if(el)el.hidden=true}status.textContent=options.accountant?'Ruošiama kopija buhalterei…':'Ruošiama visų metų kopija…';
 try{
  const periodRows=rows=>rows.filter(row=>!options.month||String(row.date).slice(5,7)===options.month);const snapshot=periodRows(await allRecords(options.year||'')),entries=[],encoder=new TextEncoder(),manifest={format:'nordbuild-backup',version:1,created_at:new Date().toISOString(),records:snapshot,attachments:[],features:await backupApi('/api/backup-metadata')};let totalBytes=0;
  const add=(name,bytes)=>{totalBytes+=bytes.length;if(totalBytes>250*1024*1024)throw Error('Kopija viršija 250 MB naršyklės ribą. Kopija nesukurta; dokumentus atsisiųskite atskirai.');entries.push({name,bytes})};
  for(let i=0;i<snapshot.length;i++){
   const row=snapshot[i];status.textContent='Renkami dokumentai: '+(i+1)+' / '+snapshot.length+' įrašų…';
   for(const [kind,filename,exists] of [['file',row.file_name,!!row.file_key],['act',row.act_name,!!row.act_name],['other',row.other_name,!!row.other_name],['bank','banko-duomenys.json',!!row.bank_data]]){
    if(!exists)continue;const response=await fetch('/api/records/'+encodeURIComponent(row.id)+'/'+kind);if(!response.ok)throw Error('Nepavyko įtraukti dokumento: '+(filename||row.title)+'. Kopija nesukurta.');
    const bytes=new Uint8Array(await response.arrayBuffer());const namedRow=await NBReader.apply({...row},kind,bytes,filename);const path=backupDocumentPath(namedRow,kind,filename,entries);const digest=await crypto.subtle.digest('SHA-256',bytes);const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');add(path,bytes);manifest.attachments.push({record_id:row.id,kind,filename:filename||null,document_date:namedRow[kind+'_document_date']||null,document_number:namedRow[kind+'_document_number']||null,path,size:bytes.length,sha256});
   }
  }
  // Detect concurrent record edits; never label an incomplete or mixed snapshot as complete.
  const latest=periodRows(await allRecords(options.year||''));if(JSON.stringify(snapshot)!==JSON.stringify(latest))throw Error('Kuriant kopiją įrašai pasikeitė. Bandykite dar kartą.');
  if(options.tax){for(const entry of await taxPackageEntries(snapshot,options.profile))add(entry.name,entry.bytes)}
  if(options.accountant)add('Suvestine_buhalterei_'+options.year+(options.month?'-'+options.month:'')+'.pdf',await bossReportPDF(snapshot,options.year,options.month));
  add('apskaita.json',encoder.encode(JSON.stringify(manifest,null,2)));add('APIE_KOPIJA.txt',encoder.encode('NORDBUILD atsarginė kopija\n\nTai programėlės sukurtas kopijos paaiškinimas, ne telefono pridėtas failas.\n\napskaita.json – pasirinktos kopijos apskaitos įrašai ir dokumentų sąrašas.\nDokumentai/ – visi dokumentai viename aplanke. Failo pavadinime: data, rūšis, partneris ir numeris. Dokumentų turinys nepakeistas.\nSumos JSON faile nurodytos euro centais.\nKopijoje nėra prisijungimo duomenų ir serverio konfigūracijos.\nKiekvieno dokumento SHA-256 kontrolinė suma pateikta apskaita.json faile, attachments sąraše.\nAutomatinio atkūrimo svetainėje nėra; duomenys skirti išsaugojimui ir atkūrimui su technine pagalba.\n'));
  const blob=zipStore(entries);backupURL=URL.createObjectURL(blob);link.href=backupURL;link.download=options.tax?'NORDBUILD-deklaraciju-ruosiniai-'+options.year+'.zip':options.accountant?'NORDBUILD-buhalterei-'+options.year+(options.month?'-'+options.month:'')+'.zip':'NORDBUILD-atsargine-kopija-'+todayLT()+'.zip';link.hidden=false;const share=document.querySelector('#'+prefix+'-share');const file=new File([blob],link.download,{type:'application/zip'});if(navigator.canShare&&navigator.canShare({files:[file]})){share.hidden=false;share.onclick=async()=>{try{await navigator.share({files:[file]});status.textContent='ZIP perduotas iPhone išsaugojimo langui.'}catch(e){if(e.name!=='AbortError')status.textContent='Bendrinimas nepavyko. Bandykite nuorodą „Atsisiųsti ZIP failą“.'}};status.textContent='Kopija paruošta: '+snapshot.length+' įrašų, '+manifest.attachments.length+' dokumentų. Spauskite „Išsaugoti papkę į Failus“.'}else{link.style.display='inline-block';status.textContent='Kopija paruošta: '+snapshot.length+' įrašų, '+manifest.attachments.length+' dokumentų. Spauskite „Atsisiųsti ZIP failą“.';}
 }catch(e){status.textContent='Nepavyko paruošti kopijos: '+e.message}finally{button.disabled=false}
}
document.querySelector('#download-backup').onclick=createBackup;
window.addEventListener('pagehide',()=>{if(backupURL){URL.revokeObjectURL(backupURL);backupURL=null;for(const id of ['backup-download','boss-backup-download','backup-share','boss-backup-share','tax-backup-share','tax-backup-download']){const el=document.querySelector('#'+id);if(el)el.hidden=true}}});

</script><script src="/pdf-lib.js"></script><script>const bossYear=document.querySelector('#boss-year'),bossMonth=document.querySelector('#boss-month');
const bossMonths=['Sausis','Vasaris','Kovas','Balandis','Gegužė','Birželis','Liepa','Rugpjūtis','Rugsėjis','Spalis','Lapkritis','Gruodis'];
bossMonths.forEach((name,i)=>bossMonth.add(new Option(name,String(i+1).padStart(2,'0'))));
bossYear.value=String(Math.max(2026,Math.min(2028,Number(todayLT().slice(0,4)))));
let bossRequest=0;
function bossSummary(rows,year,month,profile=null){
 const sum=(type,paidOnly=false)=>rows.filter(r=>r.type===type&&(!paidOnly||r.paid===true||Number(r.paid)===1)).reduce((n,r)=>n+(Number(r.amount)||0),0);
 const net=type=>rows.filter(r=>r.type===type).reduce((n,r)=>n+(Number(r.amount)||0)-(Number(r.vat)||0),0);
 const result=sum('income',true)-sum('expense')-sum('manager')-sum('psd');
 // Use the app's existing 2026 forecast scenario; no new tax assumptions.
 const forecast=calculatePreliminaryTax(rows,profile||{}),configured=profile;const rate=configured&&configured.rateConfirmed&&['0','7','17'].includes(configured.profitRate)?Number(configured.profitRate):null;const available=!month&&rows.length>0&&rate!==null&&configured.accountsConfirmed&&configured.vatStatus==='no'&&!(rate<17&&sum('income')>30000000);const companyTax=available?Math.round(Math.max(0,result+(taxAmount(configured.profitAdjustment||'0')||0))*rate/100):null;
 const missing=rows.filter(r=>['income','expense'].includes(r.type)&&!r.file_key);
 const unsigned=rows.filter(r=>['income','act'].includes(r.type)&&['prepared','sent'].includes(r.document_state));
 const unknown=rows.filter(r=>['income','act'].includes(r.type)&&!r.document_state);
 return {rows,result,forecast,available,after:available?result-companyTax:null,manager:sum('manager',true),withdrawal:sum('withdrawal',true),unpaid:sum('manager')-sum('manager',true)+sum('withdrawal')-sum('withdrawal',true),missing,unsigned,unknown,period:year+(month?'-'+month:' metai')};
}
function bossMoney(cents){return new Intl.NumberFormat('lt-LT',{style:'currency',currency:'EUR'}).format(cents/100)}
async function loadBossMinute(){
 const request=++bossRequest,year=bossYear.value,month=bossMonth.value,status=document.querySelector('#boss-loading');status.textContent='Atidaromas šefo seifas…';document.querySelector('#boss-content').hidden=true;
 try{const [all,settings]=await Promise.all([allRecords(year),backupApi('/api/tax-profile?year='+year)]);const rows=all.filter(r=>!month||String(r.date).slice(5,7)===month);if(request!==bossRequest)return;const summary=bossSummary(rows,year,month,{...settings.profile,year});
 const put=(id,text)=>document.querySelector('#boss-'+id).textContent=text;
 put('result',bossMoney(summary.result));put('net',summary.after===null?'Skaičiuoti atskirai':bossMoney(summary.after));
 put('tax-note',summary.available?'Pagal deklaracijų skiltyje pasirinktą MB pelno mokesčio tarifą.':'Šiam laikotarpiui pilnas mokesčių scenarijus nesukonfigūruotas.');
 
 put('manager',bossMoney(summary.manager));put('withdrawal',bossMoney(summary.withdrawal));
 const list=document.querySelector('#boss-missing');list.replaceChildren();
 for(const [records,label] of [[summary.missing,'Trūksta sąskaitos priedo'],[summary.unsigned,'Dar nepažymėta pasirašytu'],[summary.unknown,'Nenurodyta pasirašymo būsena']])for(const row of records){const li=document.createElement('li');li.textContent=label+': '+row.date+' · '+row.title+(row.number?' · '+row.number:'');list.append(li)}
 put('order',!rows.length?'Šefe, šiam laikotarpiui dar nėra įrašų.':list.children.length?'Šefe, dar keli dalykai laukia dėmesio.':'Šefe, patikrintų dokumentų priedai ir būsenos tvarkoje. Kavos? ☕');
 status.textContent=rows.length+' įrašų · '+summary.period;document.querySelector('#boss-content').hidden=false;
 }catch(e){if(request===bossRequest)status.textContent='Nepavyko įkelti: '+e.message}
}
document.querySelector('#boss-minute').addEventListener('toggle',e=>{if(e.currentTarget.open)loadBossMinute()});
for(const select of [bossYear,bossMonth])select.addEventListener('change',()=>{document.querySelector('#boss-backup-share').hidden=true;document.querySelector('#boss-backup-download').hidden=true;document.querySelector('#boss-backup-status').textContent='';loadBossMinute()});
document.querySelector('#boss-export').onclick=()=>createBackup({accountant:true,year:bossYear.value,month:bossMonth.value});
async function bossReportPDF(rows,year,month){
 if(!window.PDFLib)throw Error('PDF įrankis dar neįkeltas. Bandykite dar kartą.');
 const summary=bossSummary(rows,year,month),pdf=await PDFLib.PDFDocument.create(),font=await pdf.embedFont(PDFLib.StandardFonts.Helvetica);let page,y;
 const ascii=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[–−]/g,'-').replace(/[^\x20-\x7e]/g,'');
 function line(text,size=11){const words=ascii(text).split(' ');let part='';for(const word of words){const candidate=part?part+' '+word:word;if(font.widthOfTextAtSize(candidate,size)>490&&part){draw(part,size);part=word}else part=candidate}if(part)draw(part,size)}
 function draw(text,size){if(!page||y<55){page=pdf.addPage([595.28,841.89]);y=790}page.drawText(text,{x:48,y,size,font,color:PDFLib.rgb(.07,.14,.22)});y-=size+9}
 line('NORDBUILD | Suvestine buhalterei',20);line('Laikotarpis: '+summary.period);line('Parengta: '+todayLT());line('Irasu: '+rows.length);line('');
 for(const type of ['income','expense','manager','psd','withdrawal']){const names={income:'Pajamos',expense:'Islaidos',manager:'Vadovo atlygis',psd:'Vadovo PSD',withdrawal:'Dividendai'};line(names[type]+': '+(rows.filter(r=>r.type===type).reduce((n,r)=>n+(Number(r.amount)||0),0)/100).toFixed(2)+' EUR')}
 line('Rezultatas pries mokescius: '+(summary.result/100).toFixed(2)+' EUR');line('Truksta saskaitos priedo: '+summary.missing.length);line('Neuzbaigtos pasirasymo busenos: '+(summary.unsigned.length+summary.unknown.length));line('Sumos pagal ivestus irasus. Tai ne banko likutis. Mokescius patikrina buhalteris.');
 line('Dokumentu sarasas',15);for(const row of rows)line([row.date,({income:'Pajamos',expense:'Islaidos',manager:'Vadovo atlygis',psd:'Vadovo PSD',withdrawal:'Dividendai',act:'Darbu aktas',bank_in:'Banko iplauka',bank_out:'Banko ismoka'})[row.type]||row.type,row.title,row.number||'',((Number(row.amount)||0)/100).toFixed(2)+' EUR'].join(' | '));
 return pdf.save();
}
</script><script src="/tax-calculations.js?v=20261112-v12-years"></script><script>const taxYear=document.querySelector('#tax-year');let taxLoadedYear='',taxLoadRequest=0,taxSaving=false;const taxForm=document.querySelector('#tax-profile');let taxSaved=null,taxDirty=false,taxRows=[];
function taxReadProfile(){const values={year:taxYear.value};for(const field of taxForm.elements){if(!field.name)continue;values[field.name]=field.type==='checkbox'?field.checked:field.value.trim()}return values}
function renderTaxDraft(){updateTaxYearLabels();const p=taxReadProfile(),d=calculatePreliminaryTax(taxRows,p),psdField=taxForm.elements.namedItem('psdPaid');psdField.readOnly=d.psdSource==='ledger';if(psdField.readOnly)psdField.value=(d.psdPaid/100).toFixed(2);psdField.title=psdField.readOnly?'Automatiškai iš apmokėtų Vadovo PSD įrašų. Įrašykite visus šių metų PSD mokėjimus į žurnalą.':'Rankinė suma, kol nėra Vadovo PSD įrašų.';const managerField=taxForm.elements.namedItem('managerPaid');managerField.readOnly=d.managerSource==='ledger';if(managerField.readOnly)managerField.value=(d.managerPaid/100).toFixed(2);let managerNote=document.querySelector('#manager-source-note');if(!managerNote){managerNote=document.createElement('p');managerNote.id='manager-source-note';managerNote.className='tax-note';managerField.parentElement.append(managerNote)}managerNote.textContent=d.managerSource==='ledger'?'Automatiškai iš apmokėtų vadovo atlygio įrašų žurnale. Ankstesnes išmokas taip pat įrašykite į žurnalą.':'Rankinė ankstesnių išmokų suma, nes žurnale nėra vadovo atlygio įrašų.';const container=document.querySelector('#tax-numbers');container.replaceChildren();for(const [label,value] of [['Preliminarūs skaičiavimai · apmokėtos sąskaitos',d.total],['MB rezultatas prieš pelno mokestį',d.result],['MB pelno mokesčio skaičiavimas',d.profitTax],['Šefo GPM · vadovo atlygis',d.managerGpm],['Šefo GPM · dividendai',d.dividendGpm],['PSD už pasirinktus mėnesius',d.psd],['Sumokėta PSD',d.psdPaid],['PSD likutis pagal įvestus mokėjimus',d.psdRemaining]]){const card=document.createElement('article'),caption=document.createElement('span'),amount=document.createElement('strong');caption.textContent=label;amount.textContent=value===null?'Trūksta duomenų':bossMoney(value);card.append(caption,amount);container.append(card)}const gaps=document.querySelector('#tax-gaps');gaps.replaceChildren();for(const text of d.gaps.length?d.gaps:['Duomenys pažymėti patikrintais. Patikrinkite juos EDS prieš pateikimą.']){const li=document.createElement('li');li.textContent=text;gaps.append(li)}document.querySelector('#tax-results').hidden=false;document.querySelector('#declaration-results').hidden=false;return d}
async function loadTaxDesk(){const request=++taxLoadRequest,year=taxYear.value;const status=document.querySelector('#tax-save-status');status.textContent='Įkeliami nustatymai…';try{const [saved,rows]=await Promise.all([backupApi('/api/tax-profile?year='+taxYear.value),allRecords(taxYear.value)]);if(request!==taxLoadRequest||year!==taxYear.value)return;taxLoadedYear=year;if(!taxDirty){taxSaved=saved.profile||{};for(const field of taxForm.elements){if(!field.name)continue;const value=taxSaved[field.name];if(field.type==='checkbox')field.checked=!!value;else field.value=value??(['providerA1','ownerResident','otherInsurance','otherIncome','serviceCountry','vatStatus','psdObligation','providerResident','providerActivity','paymentFrequency'].includes(field.name)?'unknown':'')}}taxRows=rows;renderTaxDraft();status.textContent=taxDirty?'Yra neišsaugotų pakeitimų.':saved.updatedAt?'Išsaugota · '+new Date(saved.updatedAt).toLocaleString('lt-LT',{timeZone:'Europe/Vilnius'}):'Užpildykite trūkstamus duomenis.'}catch(e){if(request===taxLoadRequest)status.textContent='Nepavyko įkelti: '+e.message}}
document.querySelector('#tax-desk').addEventListener('toggle',e=>{if(e.currentTarget.open)loadTaxDesk()});
document.querySelector('#declarations-desk').addEventListener('toggle',e=>{if(e.currentTarget.open)loadTaxDesk()});
taxForm.addEventListener('input',()=>{taxDirty=true;document.querySelector('#tax-save-status').textContent='Neišsaugoti pakeitimai';for(const id of ['tax-backup-share','tax-backup-download'])document.querySelector('#'+id).hidden=true;renderTaxDraft()});
taxForm.addEventListener('change',()=>{taxDirty=true;renderTaxDraft()});
taxForm.onsubmit=async e=>{e.preventDefault();const button=document.querySelector('#tax-save'),status=document.querySelector('#tax-save-status');if(taxSaving||taxLoadedYear!==taxYear.value)return;taxSaving=true;taxYear.disabled=true;button.disabled=true;status.textContent='Išsaugoma…';const profile=taxReadProfile();try{const saved=await api('/api/tax-profile?year='+profile.year,{profile});taxSaved=profile;taxDirty=JSON.stringify(taxReadProfile())!==JSON.stringify(profile);taxRows=await allRecords(taxYear.value);renderTaxDraft();status.textContent=taxDirty?'Ankstesnės reikšmės išsaugotos; yra naujų neišsaugotų pakeitimų.':'✓ Išsaugota · '+new Date(saved.updatedAt).toLocaleTimeString('lt-LT',{timeZone:'Europe/Vilnius',hour:'2-digit',minute:'2-digit'})}catch(e){status.textContent='Nepavyko užbaigti: '+e.message}finally{taxSaving=false;taxYear.disabled=false;button.disabled=false}};
document.querySelector('#tax-export').onclick=()=>{if(taxDirty||taxLoadedYear!==taxYear.value){document.querySelector('#tax-desk').open=true;document.querySelector('#tax-save-status').textContent='Pirmiausia paspauskite „Išsaugoti ir skaičiuoti“.';return}createBackup({tax:true,year:taxYear.value,profile:taxReadProfile()})};
function taxCSV(rows){const value=v=>{const s=String(v??''),safe=/^[=+\-@\t\r]/.test(s)?"'"+s:s;return '"'+safe.replace(/"/g,'""')+'"'};return '\ufeff'+rows.map(row=>row.map(value).join(';')).join('\r\n')}
async function taxPackageEntries(rows,p){
 const d=calculateTaxDraft(rows,p),encoder=new TextEncoder(),money=v=>v===null?'':(v/100).toFixed(2),entries=[];
 const add=(name,text)=>entries.push({name:'Deklaraciju_ruosiniai/'+name,bytes:encoder.encode(text)});
 add('GPM312_duomenys_NE_EDS_IMPORTAS.csv',taxCSV([['Metai','Gavejas','Kodas','Pajamu_rusies_kodas','Klase','Faktiskai_ismoketa_EUR'],[String(d.year),p.ownerName,p.ownerCode,'77','B',money(d.managerPaid)],[String(d.year),p.ownerName,p.ownerCode,'26','B',money(d.dividendsPaid)],[String(d.year),p.providerName,p.providerCode,p.providerActivity==='iv'&&p.providerResident==='lt'?'93':'','B',money(d.providerPaid)]]));
 add('GPM311_sefo_duomenys_NE_EDS_IMPORTAS.csv',taxCSV([['Pajamos','Faktiskai_gauta_EUR','Apskaiciuotas_GPM_EUR'],['Vadovavimas_77',money(d.managerPaid),money(d.managerGpm)],['Dividendai_26',money(d.dividendsPaid),money(d.dividendGpm)]]));
 add('PLN204_skaiciavimai_NE_EDS_IMPORTAS.csv',taxCSV([['Rodiklis','Reiksme'],['MB_kodas',p.companyCode],['Metai',String(d.year)],['Pajamos_EUR',money(d.income)],['Islaidos_EUR',money(d.expenses)],['Vadovo_atlygio_sanaudos_EUR',money(d.managerCosts)],['Is_ju_Vadovo_PSD_sanaudos_EUR',money(d.psdCosts)],['Sumoketa_PSD_EUR',money(d.psdPaid)],['Rezultatas_EUR',money(d.result)],['Pelnas_po_ivestu_koregavimu_EUR',money(d.taxable)],['Pasirinktas_tarifas_proc',d.rate===null?'':d.rate],['Pelno_mokestis_EUR',money(d.profitTax)]]));
 add('Sodra_PSD_skaiciavimai.csv',taxCSV([['Rodiklis','EUR'],['PSD_prievole_pagal_pasirinktus_menesius',money(d.psd)],['Sumoketa_pagal_ivestus_duomenis',money(d.psdPaid)],['Likutis',money(d.psdRemaining)]]));
 add('RUOSINIO_BUSENA.json',JSON.stringify({profile:p,calculations:d,officialEDSSchema:false,submitted:false},null,2));
 add('PRIES_PATEIKIANT.txt','NORDBUILD · '+d.year+' m. deklaracijų ruošiniai\n\n'+d.status+'\n\n'+d.gaps.map(g=>'• '+g).join('\n')+'\n\nCSV ir PDF yra duomenų ruošiniai, ne oficialios EDS formos. Juos naudokite pildydami ir tikrindami aktualias EDS formas. Nė viena deklaracija nepateikta.\nTerminai: patikrinkite pasirinktų metų EDS ir Sodros kalendoriuje.\nDividendai nemažina apmokestinamojo pelno. Pelno paskirstymo sprendimai ir finansinės ataskaitos turi būti parengti atskirai.\nŠioje papkėje nėra JAR finansinių ataskaitų rinkinio ar oficialių Sodros pranešimų.\n\nŠaltiniai (tikrinta 2026-11-04):\nhttps://www.vmi.lt/evmi/5724\nhttps://www.vmi.lt/evmi/5725\nhttps://www.vmi.lt/evmi/ma%C5%BEosios-bendrijos-nario/vadovo-pajamos1\nhttps://sodra.lt/imokos/esu-mazosios-bendrijos-narys\nhttps://www.emta.ee/en/business-client/registration-business/non-residents-e-residents/taxation-profit-permanent\n');
 const pdf=await taxDraftPDF(d);entries.push({name:'Deklaraciju_ruosiniai/Mokesciu_skaiciavimai_'+d.year+'.pdf',bytes:pdf});return entries;
}
async function taxDraftPDF(d){if(!window.PDFLib)throw Error('PDF įrankis dar neįkeltas. Bandykite dar kartą.');const pdf=await PDFLib.PDFDocument.create(),font=await pdf.embedFont(PDFLib.StandardFonts.Helvetica);let page,y;const ascii=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[–−]/g,'-').replace(/[^\x20-\x7e]/g,'');function draw(text,size){if(!page||y<55){page=pdf.addPage([595.28,841.89]);y=790}page.drawText(text,{x:48,y,size,font});y-=size+9}function line(text,size=11){let part='';for(const char of ascii(text)){if(font.widthOfTextAtSize(part+char,size)>490){draw(part,size);part=''}part+=char}if(part)draw(part,size)}const amount=v=>v===null?'Truksta duomenu':(v/100).toFixed(2)+' EUR';line('NORDBUILD | Mokesciu ruosinys '+d.year,19);line(d.status);for(const [label,value] of [['MB rezultatas pries pelno mokesti',d.result],['MB pelno mokestis',d.profitTax],['Sefo GPM: vadovavimas',d.managerGpm],['Sefo GPM: dividendai',d.dividendGpm],['PSD pagal pasirinktus menesius',d.psd],['PSD likutis pagal ivestus mokejimus',d.psdRemaining]])line(label+': '+amount(value));line('Dar patikrinti',14);for(const gap of d.gaps)line('- '+gap);line('Ne EDS importo forma. Deklaracijos nepateiktos.');return pdf.save()}

if(location.hash==='#tax-desk')document.querySelector('#tax-desk').open=true;

function updateTaxYearLabels(){const year=taxYear.value;document.querySelector('#tax-year-heading').textContent='MB „Nordbuild“ · '+year+' metai';document.querySelector('#declaration-year-heading').textContent=year+' metų deklaracijų ruošiniai';taxForm.elements.namedItem('registrationDate').max=year+'-12-31';document.querySelectorAll('[data-calendar-2026]').forEach(el=>el.hidden=year!=='2026');document.querySelector('#tax-calendar-note').textContent=year==='2026'?'2026 metų kalendorius.':'Šių metų pateikimo terminus patikrinkite EDS ir Sodros kalendoriuje.';const standard=year==='2026'&&taxForm.elements.namedItem('ownerResident').value==='lt'&&taxForm.elements.namedItem('otherIncome').value==='no';for(const name of ['managerGpmManual','dividendGpmManual'])taxForm.elements.namedItem(name).parentElement.hidden=standard;document.querySelector('#psd-monthly-label').hidden=year==='2026';}
taxYear.addEventListener('change',()=>{if(taxSaving){taxYear.value=taxLoadedYear;return}if(taxDirty&&!confirm('Yra neišsaugotų pakeitimų. Pakeisti metus ir jų atsisakyti?')){taxYear.value=taxLoadedYear;return}taxDirty=false;taxLoadedYear='';taxForm.reset();taxSaved=null;taxRows=[];document.querySelector('#tax-results').hidden=true;document.querySelector('#declaration-results').hidden=true;for(const id of ['tax-backup-share','tax-backup-download'])document.querySelector('#'+id).hidden=true;updateTaxYearLabels();loadTaxDesk()});
window.addEventListener('beforeunload',event=>{if(taxDirty||taxSaving){event.preventDefault();event.returnValue=''}});
document.addEventListener('click',event=>{const link=event.target.closest('a[href]');if(link&&link.target!=='_blank'&&(taxDirty||taxSaving)&&!confirm('Yra neišsaugotų pakeitimų. Išeiti iš šio puslapio?'))event.preventDefault()});
updateTaxYearLabels();
</script></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}})}

function safeFilename(name){return String(name||'dokumentas').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+/,'_').slice(0,140)||'dokumentas'}

function documentDownloadName(row,kind,original){
 const types={income:'Saskaita',expense:'Islaidos',manager:'Vadovo_atlygis',psd:'Vadovo_PSD',withdrawal:'Dividendai',act:'Darbu_aktas',bank_in:'Banko_iplauka',bank_out:'Banko_ismoka'};
 const label=kind==='act'?'Darbu_aktas':kind==='other'?'Kitas_dokumentas':kind==='bank'?'Banko_duomenys':types[row.type]||'Dokumentas';
 const ext=kind==='bank'?'json':((String(original||'').match(/\.([a-z0-9]{1,8})$/i)||[])[1]||'pdf').toLowerCase();
 const clean=value=>safeFilename(String(value||'').normalize('NFKC')).replace(/\s+/g,'_').replace(/[. ]+$/g,'').slice(0,64);
 const own=kind==='act',name=String(original||'');
 let number=row[kind+'_document_number']||'';
 if(!number&&own){number=row.act_number||(row.type==='act'&&!/^NBP[-_]/i.test(row.number||'')?row.number:'')||((name.match(/\bADA[-_](20\d{2}[-_]\d{2}[-_]\d{2})[_/]([0-9]+)/i)||[]).slice(1).join('/'));if(!number){const m=name.match(/(?:aktas|aktas\s+Nr\.?|Nr\.?)\s*([0-9]+)(?:\.pdf|$)/i);if(m)number=m[1]}if(/^NBP[-_]/i.test(number))number='';}
 if(own&&/^20\d{2}[-_]\d{2}[-_]\d{2}\//.test(number))number='ADA-'+number;
 if(!number&&!own)number=row.number||'';
 let date=row[kind+'_document_date']||row.document_date||'';
 if(!date&&own){const m=String(number).match(/^ADA[-_](20\d{2}[-_]\d{2}[-_]\d{2})/i);if(m)date=m[1].replace(/_/g,'-');}
 if(!['file','act'].includes(kind))date=date||row.date||'';
 return [clean(date||'Be_datos'),label,clean(row.title||'NORDBUILD'),number?clean(number):'Be_numerio'].join('_')+'.'+ext;
}

async function saveAttachmentIdentity(env,id,kind,form){
 const date=String(form.get('document_date')||''),number=String(form.get('document_number')||'').trim();
 if(date&&!validDate(date)||number.length>100||kind==='act'&&/^NBP[-_]/i.test(number))throw Error('Patikrinkite priedo datą ir numerį.');
 await env.DB.prepare('INSERT INTO document_attachment_details(record_id,kind,document_date,document_number) VALUES(?,?,?,?) ON CONFLICT(record_id,kind) DO UPDATE SET document_date=excluded.document_date,document_number=excluded.document_number').bind(id,kind,date,number).run();
}
async function attachmentIdentity(env,row,kind){
 const detail=await env.DB.prepare('SELECT document_date,document_number FROM document_attachment_details WHERE record_id=? AND kind=?').bind(row.id,kind).first();
 if(detail?.document_date&&detail?.document_number)return {...row,[kind+'_document_date']:detail.document_date,[kind+'_document_number']:detail.document_number};
 const issued=await env.DB.prepare('SELECT kind,date,seq FROM monthly_document_issues WHERE record_id=?').bind(row.id).first();
 const isOwn=issued&&(kind==='act'?issued.kind==='act':issued.kind==='invoice');
 return {...row,[kind+'_document_date']:detail?.document_date||(isOwn?issued.date:''),[kind+'_document_number']:detail?.document_number||(isOwn?(issued.kind==='act'?newActNumber(issued.date,issued.seq):documentNumber('invoice',issued.date,issued.seq)):'')};
}

async function employeeDocumentReceipt(env,draft,label){
 try{
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS employee_document_receipts (draft_id TEXT PRIMARY KEY,payload TEXT NOT NULL,sent_at TEXT)').run();
  const alaus=String(draft.issued_by).trim().toLowerCase()==='dkelmelis@gmail.com';
  const text=(alaus?'Alau, ramiai — dokumentas jau išsiųstas šefui! 🍵':'Dokumentas išsiųstas šefui pasirašyti!')+'\n\n'+label+'\n\nDokumentą sėkmingai perdavėme siuntimui į šefo el. paštą. Pakartotinai siųsti nereikia. Šefas gal dar posėdyje ar ieško rašiklio — papildomas mygtuko paspaudimas jo greičiau neprisišauks. 😎\n\nAtpalaiduok pečius, išgerk bokalą arbatos. Neskubėk ir būsi pirmas! Kai reikės, šefas susisieks.\n\nTai išsiuntimo patvirtinimas, o ne patvirtinimas, kad šefas jau perskaitė ar pasirašė.\n\nNORDBUILD apskaita';
  const payload={from:env.NOTIFY_FROM||'Nordbuild apskaita <apskaita@pranesimai.nordbuild.org>',to:[draft.issued_by],subject:'Išsiųsta šefui: '+label,text};
  await env.DB.prepare('INSERT OR IGNORE INTO employee_document_receipts(draft_id,payload) VALUES(?,?)').bind(draft.id,JSON.stringify(payload)).run();
  const saved=await env.DB.prepare('SELECT payload,sent_at FROM employee_document_receipts WHERE draft_id=?').bind(draft.id).first();if(saved?.sent_at)return true;if(!saved)return false;
  const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'employee-receipt/'+draft.id},body:saved.payload,signal:AbortSignal.timeout(15000)});
  const result=await response.json();if(!response.ok||!result.id)return false;
  await env.DB.prepare('UPDATE employee_document_receipts SET sent_at=? WHERE draft_id=?').bind(new Date().toISOString(),draft.id).run();return true;
 }catch(error){console.error('Employee receipt could not be completed');return false}
}
// NordBuild V12: document identity, atomic writes and reconciled bank payments.
const nbIntegrityInitializations=new WeakMap();
async function nbIntegritySchema(env){
 let task=nbIntegrityInitializations.get(env.DB);if(!task){task=(async()=>{await ensureEmployeeDrafts(env);await env.DB.batch([
  env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_write_guards(ok INTEGER NOT NULL CHECK(ok=1))'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_attachment_keys(record_id TEXT NOT NULL,kind TEXT NOT NULL,object_key TEXT NOT NULL,filename TEXT,PRIMARY KEY(record_id,kind))'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_bank_imports(import_id TEXT PRIMARY KEY,record_id TEXT NOT NULL UNIQUE,operation_ref TEXT NOT NULL,amount INTEGER NOT NULL,operation_date TEXT NOT NULL,created_at TEXT NOT NULL)'),
  env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS nb_bank_operation_identity ON nb_bank_imports(operation_ref,operation_date)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_act_sources(token TEXT PRIMARY KEY,source_snapshot TEXT NOT NULL)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_record_requests(email TEXT NOT NULL,request_id TEXT NOT NULL,record_id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(email,request_id))')
 ]);
 // Backfill only unambiguous legacy links; ambiguous documents remain explicitly flagged.
 const legacy=(await env.DB.prepare("SELECT d.token,d.amount,m.date,m.issued_by FROM act_document_details d JOIN monthly_document_issues m ON m.token=d.token WHERE d.invoice_ref='' AND m.kind='act'").all()).results;
 for(const d of legacy){const matches=(await env.DB.prepare("SELECT * FROM records WHERE type='income' AND date=? AND amount=? AND (lower(title) LIKE '%caverion%' OR number LIKE 'NBP-%')").bind(d.date,d.amount).all()).results;if(matches.length===1){const row=matches[0];await env.DB.batch([env.DB.prepare("UPDATE act_document_details SET invoice_ref=?,invoice_number=? WHERE token=? AND invoice_ref=''").bind(row.id,row.number,d.token),env.DB.prepare('INSERT OR IGNORE INTO nb_act_sources(token,source_snapshot) VALUES(?,?)').bind(d.token,nbSourceSnapshot(row))]);}}
 })().catch(e=>{nbIntegrityInitializations.delete(env.DB);throw e});nbIntegrityInitializations.set(env.DB,task)}await task;
}
function nbGuard(env,condition,...args){return env.DB.prepare('INSERT INTO nb_write_guards(ok) SELECT 0 WHERE NOT ('+condition+')').bind(...args)}
function nbSourceSnapshot(r){return JSON.stringify([r.type||'income',r.date,r.title||'',r.number||'',r.amount,r.vat||0])}
function nbStamp(old){return new Date(Math.max(Date.now(),(Date.parse(old)||0)+1)).toISOString()}
async function nbAttachmentKey(env,id,kind){const row=await env.DB.prepare('SELECT object_key FROM nb_attachment_keys WHERE record_id=? AND kind=?').bind(id,kind).first();return row?.object_key||kind+'/'+id}
async function nbInvoiceSource(env,user,date){
 await ensureEmployeeDrafts(env);
 if(user.role==='viewer'){
  const draft=await env.DB.prepare("SELECT * FROM employee_document_preparations WHERE kind='invoice' AND issued_by=? AND date=? AND amount>0 ORDER BY rowid DESC LIMIT 1").bind(user.email,date).first();
  if(draft)return {...draft,type:'income',title:'',number:documentNumber('invoice',date,draft.seq),vat:0,draft:true};
 }
 const rows=(await env.DB.prepare("SELECT * FROM records WHERE type='income' AND date=? AND amount>0 AND (lower(title) LIKE '%caverion%' OR number LIKE 'NBP-%') ORDER BY updated_at DESC LIMIT 2").bind(date).all()).results;
 return rows.length===1?rows[0]:null;
}
async function nbSourceById(env,id){let row=await env.DB.prepare("SELECT * FROM records WHERE id=? AND type='income'").bind(id).first();if(row)return row;const d=await env.DB.prepare("SELECT * FROM employee_document_preparations WHERE id=? AND kind='invoice'").bind(id).first();return d?{...d,type:'income',title:'',number:documentNumber('invoice',d.date,d.seq),vat:0,draft:true}:null}
async function nbLinkWarning(env,id){const act=await env.DB.prepare("SELECT d.invoice_ref,d.invoice_number,d.amount,s.source_snapshot FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token LEFT JOIN nb_act_sources s ON s.token=d.token WHERE m.record_id=? AND m.kind='act'").bind(id).first();if(!act)return '';if(!act.invoice_ref)return 'Patikrinkite akto ryšį su sąskaita.';const invoice=await nbSourceById(env,act.invoice_ref);return !invoice?'Susieta sąskaita pašalinta. Patikrinkite aktą.':invoice.amount!==act.amount||invoice.number!==act.invoice_number||act.source_snapshot&&act.source_snapshot!==nbSourceSnapshot(invoice)?'Sąskaita pakeista. Patikrinkite ir atnaujinkite aktą.':''}
function nbStateWrite(env,id,state){return state?env.DB.prepare('INSERT INTO document_states(record_id,state) VALUES(?,?) ON CONFLICT(record_id) DO UPDATE SET state=excluded.state').bind(id,state):env.DB.prepare('DELETE FROM document_states WHERE record_id=?').bind(id)}
function nbRelatedInvalidations(env,id){return [env.DB.prepare("UPDATE document_states SET state='prepared' WHERE record_id IN (SELECT m.record_id FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token WHERE d.invoice_ref=?)").bind(id),env.DB.prepare("UPDATE document_states SET state='prepared' WHERE record_id IN (SELECT d.invoice_ref FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token WHERE m.record_id=?)").bind(id)]}
async function nbDeleteFiles(env,keys){for(const key of new Set(keys.filter(Boolean)))try{await env.FILES.delete(key)}catch{console.error('Deferred document cleanup required')}}
async function nbIntegrityRoute(request,env,user,path,url){
 if(path==='/api/bank-import'&&request.method==='POST')return nbImportBank(request,env,user);
 const sourceMatch=path.match(/^\/api\/act-source\/([0-9a-f-]{36})$/);
 if(sourceMatch&&request.method==='GET'){
  if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
  const detail=await env.DB.prepare("SELECT d.*,m.date,m.record_id FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token WHERE m.record_id=? AND m.kind='act'").bind(sourceMatch[1]).first();
  if(!detail||!detail.invoice_ref)return json({error:'Šiam aktui nėra patvirtinto sąskaitos ryšio.'},409);
  const invoice=await nbSourceById(env,detail.invoice_ref);if(!invoice)return json({error:'Susieta sąskaita pašalinta.'},409);
  return json({invoiceId:invoice.id,invoiceNumber:invoice.number,amount:invoice.amount,sourceSnapshot:nbSourceSnapshot(invoice),number:detail.act_number,date:detail.date,periodFrom:detail.period_from,periodTo:detail.period_to});
 }

 const match=path.match(/^\/api\/records(?:\/([0-9a-f-]{36})(?:\/(file|act|other|bank))?)?$/);
 if(!match||!['POST','PUT','DELETE'].includes(request.method))return null;
 if(user.role!=='admin')return json({error:'Tik administratoriui.'},403);
 const id=match[1],kind=match[2];
 if(!id&&request.method==='POST')return nbCreateRecord(request,env,user);
 if(!id)return json({error:'Neleistinas veiksmas.'},405);
 const rec=await env.DB.prepare('SELECT * FROM records WHERE id=?').bind(id).first();if(!rec)return json({error:'Įrašas nerastas.'},404);
 if(request.headers.get('X-Record-Version')&&request.headers.get('X-Record-Version')!==rec.updated_at)return json({error:'Įrašas pasikeitė. Atnaujinkite sąrašą.'},409);
 if(kind&&request.method==='POST'&&kind!=='bank')return nbUploadAttachment(request,env,rec,kind);
 if(kind&&request.method==='DELETE')return nbRemoveAttachment(env,rec,kind);
 if(!kind&&request.method==='PUT')return nbUpdateRecord(request,env,rec,user);
 if(!kind&&request.method==='DELETE')return nbDeleteRecord(env,rec,user);
 return json({error:'Neleistinas veiksmas.'},405);
}
async function nbCreateRecord(request,env,user){
 const raw=await request.json(),d=clean(raw),state=nbRequestedState(raw),requestId=String(raw.request_id||'');
 if(!/^[0-9a-f-]{36}$/.test(requestId))return json({error:'Atidarykite naujo įrašo formą iš naujo.'},400);
 const payload=JSON.stringify({...d,document_state:state});
 const existing=await env.DB.prepare('SELECT * FROM nb_record_requests WHERE email=? AND request_id=?').bind(user.email,requestId).first();
 if(existing){const found=await env.DB.prepare('SELECT id FROM records WHERE id=?').bind(existing.record_id).first();if(!found)return json({error:'Šis įrašas jau pašalintas. Atidarykite naują formą.'},409);return existing.payload===payload?json({id:existing.record_id,repeated:true,updated_at:(await env.DB.prepare('SELECT updated_at FROM records WHERE id=?').bind(existing.record_id).first()).updated_at},200):json({error:'Įrašas jau išsaugotas. Atnaujinkite sąrašą ir redaguokite jį.'},409)}
 const id=crypto.randomUUID(),stamp=nbStamp();
 try{await env.DB.batch([
  env.DB.prepare('INSERT INTO nb_record_requests(email,request_id,record_id,payload) VALUES(?,?,?,?)').bind(user.email,requestId,id,payload),
  env.DB.prepare('INSERT INTO records(id,type,date,title,number,amount,vat,paid,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,d.type,d.date,d.title,d.number,d.amount,d.vat,d.paid,stamp,stamp),
  env.DB.prepare('INSERT INTO record_terms(record_id,due_date) VALUES(?,?)').bind(id,d.due_date),nbStateWrite(env,id,state)
 ])}catch(e){const saved=await env.DB.prepare('SELECT * FROM nb_record_requests WHERE email=? AND request_id=?').bind(user.email,requestId).first();if(saved?.payload===payload)return json({id:saved.record_id,repeated:true});throw e}
 await nbWriteAudit(env,user.email,'record_created',d.number||d.title,`${d.type} ${(d.amount/100).toFixed(2)} EUR`);return json({id,updated_at:stamp},201);
}
function nbRequestedState(raw){const state=raw.document_state||null;if(state!==null&&!['prepared','sent','signed'].includes(state))throw Error('Netinkama dokumento būsena.');return state}
async function nbUpdateRecord(request,env,rec,user){
 const raw=await request.json(),d=clean(raw);let state=nbRequestedState(raw);
 if(raw.expected_updated_at&&raw.expected_updated_at!==rec.updated_at)return json({error:'Įrašas pasikeitė kitame lange. Atnaujinkite sąrašą.'},409);
 const monthly=await env.DB.prepare('SELECT * FROM monthly_document_issues WHERE record_id=?').bind(rec.id).first();
 if(monthly&&(d.date.slice(0,7)!==monthly.period||d.number!==rec.number||d.type!==rec.type))return json({error:'Išrašyto dokumento mėnesio, tipo ir numerio keisti negalima.'},409);
 const changed=nbSourceSnapshot(rec)!==nbSourceSnapshot(d),previous=await env.DB.prepare('SELECT state FROM document_states WHERE record_id=?').bind(rec.id).first();
 if(changed&&(['signed','sent'].includes(previous?.state)||state==='signed'))state='prepared';
 if(state==='signed'&&await nbLinkWarning(env,rec.id))return json({error:'Pirmiausia atnaujinkite aktą pagal pakeistą sąskaitą.'},409);
 const stamp=nbStamp(rec.updated_at),writes=[nbGuard(env,'EXISTS(SELECT 1 FROM records WHERE id=? AND updated_at=?)',rec.id,rec.updated_at),env.DB.prepare('UPDATE records SET type=?,date=?,title=?,number=?,amount=?,vat=?,paid=?,updated_at=? WHERE id=?').bind(d.type,d.date,d.title,d.number,d.amount,d.vat,d.paid,stamp,rec.id),env.DB.prepare('INSERT INTO record_terms(record_id,due_date) VALUES(?,?) ON CONFLICT(record_id) DO UPDATE SET due_date=excluded.due_date').bind(rec.id,d.due_date),nbStateWrite(env,rec.id,state),env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(rec.id)];
 if(monthly)writes.push(env.DB.prepare("UPDATE monthly_document_issues SET date=?,amount=CASE WHEN kind='invoice' THEN ? ELSE amount END WHERE record_id=?").bind(d.date,d.amount,rec.id));
 if(changed)writes.push(...nbRelatedInvalidations(env,rec.id));
 if(changed&&rec.type==='income')writes.push(env.DB.prepare('DELETE FROM document_invoice_amounts WHERE date IN (?,?)').bind(rec.date,d.date),env.DB.prepare('DELETE FROM document_amount_defaults WHERE period IN (?,?)').bind(rec.date,d.date));
  await env.DB.batch(writes);await nbWriteAudit(env,user.email,'record_updated',d.number||d.title,`${d.type} ${(d.amount/100).toFixed(2)} EUR`);return json({ok:true,updated_at:stamp,document_state:state,reviewRequired:changed&&state==='prepared'});
}
async function nbDeleteRecord(env,rec,user){
 const keys=[rec.file_key,...await Promise.all(['act','other','bank'].map(k=>nbAttachmentKey(env,rec.id,k)))];
 const monthly=await env.DB.prepare('SELECT token,kind FROM monthly_document_issues WHERE record_id=?').bind(rec.id).first();
 const writes=[nbGuard(env,'EXISTS(SELECT 1 FROM records WHERE id=? AND updated_at=?)',rec.id,rec.updated_at),...nbRelatedInvalidations(env,rec.id),env.DB.prepare('DELETE FROM document_attachment_details WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM document_states WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM record_terms WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM nb_attachment_keys WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM nb_bank_imports WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM monthly_document_issues WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM document_issues WHERE record_id=?').bind(rec.id),env.DB.prepare('DELETE FROM records WHERE id=?').bind(rec.id)];
 if(rec.type==='income')writes.push(env.DB.prepare('DELETE FROM document_invoice_amounts WHERE date=?').bind(rec.date),env.DB.prepare('DELETE FROM document_amount_defaults WHERE period=?').bind(rec.date));
 if(monthly?.kind==='act')writes.push(env.DB.prepare('DELETE FROM act_document_details WHERE token=?').bind(monthly.token),env.DB.prepare('DELETE FROM nb_act_sources WHERE token=?').bind(monthly.token));
 await env.DB.batch(writes);await nbDeleteFiles(env,keys);await nbWriteAudit(env,user?.email||'admin','record_deleted',rec.number||rec.title,`${rec.type} ${(rec.amount/100).toFixed(2)} EUR`);return json({ok:true});
}
function nbAttachmentIdentity(form,kind){const date=String(form.get('document_date')||''),number=String(form.get('document_number')||'').trim();if(date&&!validDate(date)||number.length>100||kind==='act'&&/^NBP[-_]/i.test(number))throw Error('Patikrinkite priedo datą ir numerį.');return {date,number}}
async function nbUploadAttachment(request,env,rec,kind){
 const form=await request.formData(),file=form.get('file');if(!(file instanceof File)||!file.size||file.size>16*1024*1024||!(/\.(pdf|jpg|jpeg|png)$/i.test(file.name)))return json({error:'Leidžiami PDF, JPG arba PNG failai iki 10 MB.'},400);
 if(form.get('expected_updated_at')&&form.get('expected_updated_at')!==rec.updated_at)return json({error:'Įrašas pasikeitė. Atnaujinkite sąrašą.'},409);
 const detail=nbAttachmentIdentity(form,kind);await validateAttachment(file);
 let relink=null;
 if(kind==='act'&&form.get('invoice_id')){
  const linked=await env.DB.prepare("SELECT d.token,d.invoice_ref FROM monthly_document_issues m JOIN act_document_details d ON d.token=m.token WHERE m.record_id=? AND m.kind='act'").bind(rec.id).first();
  const invoice=linked?await nbSourceById(env,linked.invoice_ref):null;
  if(!linked||!invoice||form.get('invoice_id')!==invoice.id||form.get('source_snapshot')!==nbSourceSnapshot(invoice))return json({error:'Sąskaita pasikeitė. Paruoškite aktą dar kartą.'},409);
  relink={linked,invoice};
 }

 const key=kind+'/'+rec.id+'/'+crypto.randomUUID(),old=kind==='file'?rec.file_key:await nbAttachmentKey(env,rec.id,kind),stamp=nbStamp(rec.updated_at);
 await env.FILES.put(key,file.stream(),{customMetadata:{filename:file.name.slice(0,200),...(file.nbVault?{nbVault:'1'}:{})}});
 try{
  const writes=[nbGuard(env,'EXISTS(SELECT 1 FROM records WHERE id=? AND updated_at=?)',rec.id,rec.updated_at)];
  if(kind==='file')writes.push(env.DB.prepare('UPDATE records SET file_key=?,file_name=?,updated_at=? WHERE id=?').bind(key,file.name.slice(0,200),stamp,rec.id));
  else writes.push(env.DB.prepare('INSERT INTO nb_attachment_keys(record_id,kind,object_key,filename) VALUES(?,?,?,?) ON CONFLICT(record_id,kind) DO UPDATE SET object_key=excluded.object_key,filename=excluded.filename').bind(rec.id,kind,key,file.name.slice(0,200)),env.DB.prepare('UPDATE records SET updated_at=? WHERE id=?').bind(stamp,rec.id));
  if(['file','act'].includes(kind))writes.push(env.DB.prepare('INSERT INTO document_attachment_details(record_id,kind,document_date,document_number) VALUES(?,?,?,?) ON CONFLICT(record_id,kind) DO UPDATE SET document_date=excluded.document_date,document_number=excluded.document_number').bind(rec.id,kind,detail.date,detail.number),env.DB.prepare("UPDATE document_states SET state='prepared' WHERE record_id=?").bind(rec.id),...nbRelatedInvalidations(env,rec.id));
  if(relink){
   const inv=relink.invoice;
   writes.push(nbGuard(env,"EXISTS(SELECT 1 FROM records WHERE id=? AND type='income' AND amount=? AND updated_at=?)",inv.id,inv.amount,inv.updated_at),env.DB.prepare('UPDATE act_document_details SET amount=?,invoice_number=? WHERE token=?').bind(inv.amount,inv.number,relink.linked.token),env.DB.prepare('INSERT INTO nb_act_sources(token,source_snapshot) VALUES(?,?) ON CONFLICT(token) DO UPDATE SET source_snapshot=excluded.source_snapshot').bind(relink.linked.token,nbSourceSnapshot(inv)),env.DB.prepare('UPDATE monthly_document_issues SET amount=? WHERE record_id=?').bind(inv.amount,rec.id));
  }
  writes.push(env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(rec.id));await env.DB.batch(writes);
 }catch(e){await nbDeleteFiles(env,[key]);throw e}
 await nbDeleteFiles(env,[old]);return json({ok:true,updated_at:stamp,reviewRequired:['file','act'].includes(kind)});
}
async function nbRemoveAttachment(env,rec,kind){
 const stamp=nbStamp(rec.updated_at),key=kind==='file'?rec.file_key:await nbAttachmentKey(env,rec.id,kind),writes=[nbGuard(env,'EXISTS(SELECT 1 FROM records WHERE id=? AND updated_at=?)',rec.id,rec.updated_at),env.DB.prepare('UPDATE records SET updated_at=? WHERE id=?').bind(stamp,rec.id),env.DB.prepare('DELETE FROM nb_attachment_keys WHERE record_id=? AND kind=?').bind(rec.id,kind),env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(rec.id)];
 if(kind==='file')writes.push(env.DB.prepare('UPDATE records SET file_key=NULL,file_name=NULL WHERE id=?').bind(rec.id));
 if(['file','act'].includes(kind))writes.push(env.DB.prepare('DELETE FROM document_attachment_details WHERE record_id=? AND kind=?').bind(rec.id,kind),nbStateWrite(env,rec.id,'prepared'),...nbRelatedInvalidations(env,rec.id));
 // Keep the import identity even if raw bank data is removed: re-import must not count it again.
 await env.DB.batch(writes);await nbDeleteFiles(env,[key]);return json({ok:true,updated_at:stamp,document_state:['file','act'].includes(kind)?'prepared':undefined});
}
async function nbIssueDocument(request,env,user){
 const permission=await nbDocumentPermission(env,user);if(!permission.allowed)return nbIssuePermissionError(permission);
 const d=await request.json(),kind=d.kind,date=String(d.date||''),amount=Number(d.amount),token=String(d.token||'');
 if(!['invoice','act'].includes(kind)||!validDate(date)||date<'2026-09-01'||!Number.isSafeInteger(amount)||amount<=0||amount>100000000000||!/^[0-9a-f-]{36}$/.test(token))return json({error:'Patikrinkite laukus ir sumas.'},400);
 const seq=d.sequence===undefined?monthlySequence(date):Number(d.sequence),period=date.slice(0,7);if(!Number.isSafeInteger(seq)||seq<1||seq>999999)return json({error:'Patikrinkite eilės numerį.'},400);
 const number=kind==='act'?newActNumber(date,seq):documentNumber(kind,date,seq),table=user.role==='viewer'?'employee_document_preparations':'monthly_document_issues';
 const previous=await env.DB.prepare('SELECT * FROM '+table+' WHERE token=?').bind(token).first();
 if(previous&&(previous.issued_by!==user.email||previous.kind!==kind||previous.date!==date||previous.amount!==amount||previous.seq!==seq))return json({error:'Užklausa jau panaudota kitam dokumentui.'},409);
 const source=kind==='act'?await nbInvoiceSource(env,user,date):null;
 if(kind==='act'&&(!source||source.amount!==amount||d.invoiceId&&d.invoiceId!==source.id))return json({error:'Pirmiausia parenkite sąskaitą. Akto suma turi sutapti su susieta sąskaita.'},409);
 if(kind==='act'&&(!validDate(d.periodFrom)||!validDate(d.periodTo)||d.periodFrom>d.periodTo))return json({error:'Patikrinkite darbų laikotarpį.'},400);
 if(previous){
  if(kind==='act'){const detail=await env.DB.prepare('SELECT * FROM act_document_details WHERE token=?').bind(token).first();if(!detail||detail.invoice_ref!==source.id||detail.amount!==amount||detail.act_number!==number||detail.period_from!==d.periodFrom||detail.period_to!==d.periodTo)return json({error:'Akto duomenys pasikeitė. Atidarykite formą iš naujo.'},409)}
  return json({id:previous.id||previous.record_id,number,draft:user.role==='viewer'},200);
 }
 const id=crypto.randomUUID(),stamp=nbStamp(),writes=[];
 if(kind==='act'){
  const sourceTable=source.draft?'employee_document_preparations':'records';
  writes.push(nbGuard(env,'EXISTS(SELECT 1 FROM '+sourceTable+' WHERE id=? AND date=? AND amount=?'+(source.draft?" AND kind='invoice' AND issued_by=?":" AND type='income' AND number=? AND updated_at=?")+')',source.id,source.date,source.amount,...(source.draft?[user.email]:[source.number,source.updated_at])));
 }
 if(user.role==='viewer')writes.push(env.DB.prepare('INSERT INTO employee_document_preparations(token,id,kind,seq,date,amount,issued_by) VALUES(?,?,?,?,?,?,?)').bind(token,id,kind,seq,date,amount,user.email));
 else{
  const type=kind==='invoice'?'income':'act';
  const duplicate=await env.DB.prepare('SELECT id FROM records WHERE type=? AND substr(date,1,4)=? AND number=? LIMIT 1').bind(type,date.slice(0,4),number).first();if(duplicate)return json({error:'Toks dokumento numeris jau naudojamas.'},409);
  const title=kind==='invoice'?'Caverion Lietuva · Projekto valdymo paslaugos':'Caverion Lietuva · Priėmimo-perdavimo aktas';
  writes.push(env.DB.prepare('INSERT INTO monthly_document_issues(token,kind,period,seq,record_id,date,amount,issued_by) VALUES(?,?,?,?,?,?,?,?)').bind(token,kind,period,seq,id,date,amount,user.email),env.DB.prepare('INSERT INTO records(id,type,date,title,number,amount,vat,paid,created_at,updated_at) VALUES(?,?,?,?,?,?,0,0,?,?)').bind(id,type,date,title,number,kind==='invoice'?amount:0,stamp,stamp),env.DB.prepare('INSERT INTO record_terms(record_id,due_date) VALUES(?,?)').bind(id,''),nbStateWrite(env,id,'prepared'));
 }
 if(kind==='invoice')writes.push(env.DB.prepare('INSERT INTO document_amount_defaults(issued_by,period,amount) VALUES(?,?,?) ON CONFLICT(issued_by,period) DO UPDATE SET amount=excluded.amount').bind(user.email,date,amount));
 if(kind==='act')writes.push(env.DB.prepare('INSERT INTO act_document_details(token,invoice_ref,invoice_number,amount,act_number,period_from,period_to) VALUES(?,?,?,?,?,?,?)').bind(token,source.id,source.number,amount,number,d.periodFrom,d.periodTo),env.DB.prepare('INSERT INTO nb_act_sources(token,source_snapshot) VALUES(?,?)').bind(token,nbSourceSnapshot(source)));
 if(user.role!=='admin')writes.unshift(nbGuard(env,'COALESCE((SELECT allowed FROM nb_document_permissions WHERE email=?),?)=1',normalizedEmail(user.email),nbDefaultIssueAllowed(user.email)?1:0));
 try{await env.DB.batch(writes)}catch(e){const saved=await env.DB.prepare('SELECT * FROM '+table+' WHERE token=?').bind(token).first();if(saved&&saved.issued_by===user.email&&saved.kind===kind&&saved.date===date&&saved.amount===amount&&saved.seq===seq){if(kind==='act'){const a=await env.DB.prepare('SELECT * FROM act_document_details WHERE token=?').bind(token).first();if(!a||a.invoice_ref!==source.id||a.period_from!==d.periodFrom||a.period_to!==d.periodTo)return json({error:'Akto duomenys nesutampa.'},409)}return json({id:saved.id||saved.record_id,number,draft:user.role==='viewer'})}if(/constraint|CHECK/i.test(e.message))return json({error:'Dokumentas arba jo sąskaita pasikeitė. Atnaujinkite sąrašą.'},409);throw e}
 return json({id,number,draft:user.role==='viewer'},201);
}
async function nbImportBank(request,env,user){
 const payload=await request.json(),d=clean(payload.record||{}),raw=payload.raw;
 if(!['bank_in','bank_out'].includes(d.type)||!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length>60||JSON.stringify(raw).length>20000)return json({error:'Netinkami banko duomenys.'},400);
 const ref=String(raw['Operacijos eilutė (identifikatorius)']||'').trim();if(!ref)return json({error:'Trūksta banko operacijos identifikatoriaus.'},400);
 const fingerprint=['luminor',ref,d.date,d.type,String(d.amount)].join('|'),h=await sha(fingerprint),id=h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
 const old=await env.DB.prepare('SELECT import_id FROM nb_bank_imports WHERE import_id=? OR (operation_ref=? AND operation_date=?)').bind(id,ref,d.date).first(),legacy=await env.DB.prepare('SELECT id FROM records WHERE id=?').bind(id).first();if(old||legacy)return json({error:'Ši banko operacija jau importuota.'},409);
 const types=d.type==='bank_in'?['income']:['expense','manager','psd','withdrawal'];
 const targetId=String(payload.targetId||''),target=targetId?await env.DB.prepare('SELECT * FROM records WHERE id=?').bind(targetId).first():null;
 if(targetId&&(!target||!types.includes(target.type)||target.amount!==d.amount))return json({error:'Mokėjimas neatitinka pasirinktos sąskaitos ar išmokos.'},409);
 if(target&&await env.DB.prepare('SELECT import_id FROM nb_bank_imports WHERE record_id=?').bind(target.id).first())return json({error:'Šis įrašas jau susietas su banko mokėjimu. Patikrinkite, ar tai ne dublikatas.'},409);
 const candidates=(await env.DB.prepare('SELECT id,date,title,number,paid FROM records WHERE amount=? AND type IN ('+types.map(()=>'?').join(',')+') LIMIT 30').bind(d.amount,...types).all()).results;
 if(!target&&candidates.length&&payload.confirmNew!==true)return json({error:'Rastas galimas mokėjimo atitikmuo. Susiekite jį arba aiškiai pasirinkite naują operaciją.',needs_match:true,candidates},409);
 const recordId=target?.id||id,key='bank/'+recordId+'/'+id+'/'+crypto.randomUUID(),stamp=nbStamp(target?.updated_at);
 await env.FILES.put(key,JSON.stringify(raw),{httpMetadata:{contentType:'application/json'}});
 try{
  const writes=[];if(target)writes.push(nbGuard(env,'EXISTS(SELECT 1 FROM records WHERE id=? AND updated_at=? AND amount=?)',target.id,target.updated_at,d.amount),env.DB.prepare('UPDATE records SET paid=1,updated_at=? WHERE id=?').bind(stamp,target.id));
  else writes.push(env.DB.prepare('INSERT INTO records(id,type,date,title,number,amount,vat,paid,created_at,updated_at) VALUES(?,?,?,?,?,?,0,1,?,?)').bind(id,d.type,d.date,d.title,d.number,d.amount,stamp,stamp));
  writes.push(env.DB.prepare('INSERT INTO nb_bank_imports(import_id,record_id,operation_ref,amount,operation_date,created_at) VALUES(?,?,?,?,?,?)').bind(id,recordId,ref,d.amount,d.date,stamp),env.DB.prepare("INSERT INTO nb_attachment_keys(record_id,kind,object_key,filename) VALUES(?,'bank',?,'banko-duomenys.json') ON CONFLICT(record_id,kind) DO UPDATE SET object_key=excluded.object_key,filename=excluded.filename").bind(recordId,key),env.DB.prepare('DELETE FROM attachment_metadata WHERE record_id=?').bind(recordId));await env.DB.batch(writes);
 }catch(e){await nbDeleteFiles(env,[key]);if(await env.DB.prepare('SELECT import_id FROM nb_bank_imports WHERE import_id=?').bind(id).first())return json({error:'Ši banko operacija jau importuota.'},409);if(/constraint|CHECK/i.test(e.message))return json({error:'Įrašas pasikeitė arba jau susietas. Atnaujinkite sąrašą.'},409);throw e}
 return json({id:recordId,reconciled:!!target},201);
}
// NordBuild: WebAuthn helpers adapted from the approved SPV implementation.
function pkRandom(n=32){return crypto.getRandomValues(new Uint8Array(n))}
function pkB64(b){return btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}
function pkDecode(s,max=32768){if(typeof s!=='string'||!s||s.length>max*4/3+8||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('Invalid credential encoding');const a=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));if(a.length>max||pkB64(a)!==s)throw Error('Invalid credential encoding');return a}
function pkEq(a,b){if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a[i]^b[i];return x===0}
function pkU32(b,at){return ((b[at]*0x1000000)+(b[at+1]<<16)+(b[at+2]<<8)+b[at+3])>>>0}
// Strict, size-limited CBOR reader for WebAuthn attestation and COSE public keys.
function pkCBOR(b,offset=0,depth=0){if(depth>12||offset>=b.length)throw Error('Invalid CBOR');let p=offset;const first=b[p++],major=first>>5,additional=first&31;let len=additional;
 if(additional>=24){if(additional===24){if(p+1>b.length)throw Error('Invalid CBOR');len=b[p++]}else if(additional===25){if(p+2>b.length)throw Error('Invalid CBOR');len=(b[p++]<<8)|b[p++]}else if(additional===26){if(p+4>b.length)throw Error('Invalid CBOR');len=pkU32(b,p);p+=4}else throw Error('Unsupported CBOR length')}
 if(len>32768)throw Error('CBOR size limit exceeded');
 if(major===0||major===1)return {value:major===0?len:-1-len,end:p};
 if(major===2||major===3){if(p+len>b.length)throw Error('Invalid CBOR');const raw=b.slice(p,p+len);return {value:major===2?raw:new TextDecoder('utf-8',{fatal:true}).decode(raw),end:p+len}}
 if(major===4){if(len>128)throw Error('Invalid CBOR array');const list=[];for(let i=0;i<len;i++){const v=pkCBOR(b,p,depth+1);list.push(v.value);p=v.end}return {value:list,end:p}}
 if(major===5){if(len>128)throw Error('Invalid CBOR map');const map=new Map();for(let i=0;i<len;i++){const key=pkCBOR(b,p,depth+1);p=key.end;const val=pkCBOR(b,p,depth+1);p=val.end;if(map.has(key.value))throw Error('Duplicate CBOR field');map.set(key.value,val.value)}return {value:map,end:p}}
 if(major===7&&additional===20)return {value:false,end:p};if(major===7&&additional===21)return {value:true,end:p};if(major===7&&additional===22)return {value:null,end:p};throw Error('Unsupported CBOR value')
}
function pkClient(response,expectedType,challenge,origin){if(!response||typeof response!=='object')throw Error('Invalid WebAuthn response');const raw=pkDecode(response.clientDataJSON,8192);const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));if(!data||data.type!==expectedType||data.challenge!==challenge||data.origin!==origin||data.crossOrigin===true||(data.topOrigin&&data.topOrigin!==origin))throw Error('Passkey origin or challenge mismatch');return raw}
async function pkRp(authData,host,attested){if(authData.length<(attested?55:37))throw Error('Invalid authenticator data');const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(host)));if(!pkEq(authData.slice(0,32),hash))throw Error('Wrong passkey website');const flags=authData[32];if(!(flags&0x01)||!(flags&0x04))throw Error('Passkey requires user verification');if(attested&&!(flags&0x40))throw Error('Missing credential data');if(!attested&&(flags&0x40))throw Error('Unexpected credential data');return {flags,count:pkU32(authData,33)}}
function pkKey(cose){if(!(cose instanceof Map)||cose.get(1)!==2||cose.get(3)!==-7||cose.get(-1)!==1)throw Error('Only ES256 P-256 passkeys are supported');const x=cose.get(-2),y=cose.get(-3);if(!(x instanceof Uint8Array)||!(y instanceof Uint8Array)||x.length!==32||y.length!==32)throw Error('Invalid passkey public key');return {kty:'EC',crv:'P-256',x:pkB64(x),y:pkB64(y)}}
function pkDerToRaw(der){let at=0;if(der[at++]!==0x30)throw Error('Invalid signature');let length=der[at++];if(length===0x81){length=der[at++];if(length<128)throw Error('Invalid DER length')}if(length!==der.length-at)throw Error('Invalid signature length');const out=new Uint8Array(64);for(let i=0;i<2;i++){if(der[at++]!==2)throw Error('Invalid ECDSA signature');const n=der[at++];if(n<1||n>33||at+n>der.length)throw Error('Invalid signature integer');let chunk=der.slice(at,at+n);at+=n;if(chunk[0]===0&&chunk.length>1){if(!(chunk[1]&0x80))throw Error('Noncanonical signature');chunk=chunk.slice(1)}else if(chunk[0]&0x80)throw Error('Negative signature');if(chunk.length>32)throw Error('Signature integer too large');out.set(chunk,32*i+32-chunk.length)}if(at!==der.length)throw Error('Invalid signature');return out}
async function pkVerifySignature(jwk,authenticatorData,clientJson,signature){const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);const clientHash=new Uint8Array(await crypto.subtle.digest('SHA-256',clientJson));const signed=new Uint8Array(authenticatorData.length+clientHash.length);signed.set(authenticatorData);signed.set(clientHash,authenticatorData.length);const ok=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,pkDerToRaw(signature),signed);if(!ok)throw Error('Invalid passkey signature')}
const nbPasskeyInitializations=new WeakMap();
async function nbPasskeySchema(env){let task=nbPasskeyInitializations.get(env.DB);if(!task){task=env.DB.batch([
 env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_passkeys(credential_id TEXT PRIMARY KEY,email TEXT NOT NULL,rp_id TEXT NOT NULL,public_jwk TEXT NOT NULL,sign_count INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,last_used_at INTEGER NOT NULL DEFAULT 0)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_passkey_challenges(id TEXT PRIMARY KEY,email TEXT NOT NULL,kind TEXT NOT NULL,challenge TEXT NOT NULL,origin TEXT NOT NULL,expires INTEGER NOT NULL,session_hash TEXT NOT NULL)'),
 env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_passkey_settings(email TEXT PRIMARY KEY,hide_password INTEGER NOT NULL DEFAULT 0)')
 ]).catch(e=>{nbPasskeyInitializations.delete(env.DB);throw e});nbPasskeyInitializations.set(env.DB,task)}await task}
async function nbPasskeyChallenge(env,email,kind,origin,sid=''){const id=pkB64(pkRandom(18)),challenge=pkB64(pkRandom());await env.DB.batch([env.DB.prepare('DELETE FROM nb_passkey_challenges WHERE expires<=?').bind(now()),env.DB.prepare('INSERT INTO nb_passkey_challenges(id,email,kind,challenge,origin,expires,session_hash) VALUES(?,?,?,?,?,?,?)').bind(id,email,kind,challenge,origin,now()+300000,sid)]);return {id,challenge}}
async function nbPasskeyConsume(env,id,email,kind,origin,sid){if(typeof id!=='string'||id.length>50)throw Error('Užklausa nebegalioja. Bandykite dar kartą.');const row=await env.DB.prepare('DELETE FROM nb_passkey_challenges WHERE id=? AND email=? AND kind=? AND origin=? AND session_hash=? AND expires>? RETURNING challenge').bind(id,email,kind,origin,sid,now()).first();if(!row)throw Error('Užklausa nebegalioja arba jau panaudota.');return row.challenge}
async function nbAccountPassword(env,user,password,request){
 if(typeof password!=='string'||password.length>128||password.length<12)throw Error('Įveskite paskyros slaptažodį.');
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';if(!await rateLimit(env,'passkey-password:'+user.email+':'+ip,8))throw Error('Per daug bandymų. Bandykite po 15 minučių.');
 const row=await env.DB.prepare('SELECT salt,password_hash FROM auth_users WHERE email=? AND enabled=1').bind(user.email).first();
 if(!row)throw Error('Paskyra nerasta arba išjungta.');const ph=await passwordHash(password,row.salt);if(ph!==row.password_hash&&await passwordHash(password,row.salt,310000).catch(()=>null)!==row.password_hash)throw Error('Neteisingas paskyros slaptažodis.');
}
async function nbPasskeyRoute(request,env,path){
 const url=new URL(request.url),origin=url.origin,host=url.hostname;
 if(url.protocol!=='https:'||request.method!=='GET'&&request.headers.get('Origin')!==origin||request.method==='GET'&&request.headers.get('Origin')&&request.headers.get('Origin')!==origin)return authJson({error:'Reikia saugaus prisijungimo iš šios svetainės.'},403);
 try{
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS nb_write_guards(ok INTEGER NOT NULL CHECK(ok=1))').run();await nbPasskeySchema(env);const adminEmail=normalizedEmail(env.ADMIN_EMAIL);
 const admin=validEmail(adminEmail)?await env.DB.prepare("SELECT email FROM auth_users WHERE email=? AND role='admin' AND enabled=1").bind(adminEmail).first():null;
 if(path==='/auth/passkey/status'&&request.method==='GET'){
  const anyKey=await env.DB.prepare('SELECT 1 FROM nb_passkeys p JOIN auth_users u ON u.email=p.email WHERE p.rp_id=? AND u.enabled=1 LIMIT 1').bind(host).first();
  const adminHasKey=admin?!!(await env.DB.prepare('SELECT 1 FROM nb_passkeys WHERE email=? AND rp_id=? LIMIT 1').bind(adminEmail,host).first()):false;
  const setting=adminHasKey?await env.DB.prepare('SELECT hide_password FROM nb_passkey_settings WHERE email=?').bind(adminEmail).first():null;
  return authJson({registered:!!anyKey,adminRegistered:adminHasKey,passwordHidden:adminHasKey&&!!setting?.hide_password});
 }
 const publicLogin=['/auth/passkey/login/options','/auth/passkey/login/verify'].includes(path);
 const user=publicLogin?null:await currentUser(request,env);
 if(!publicLogin&&!user)return authJson({error:'Reikia prisijungti.'},401);
 const targetEmail=user?normalizedEmail(user.email):'';
 const isAdmin=!!(user&&user.role==='admin'&&targetEmail===adminEmail);
 const userKeys=user?(await env.DB.prepare('SELECT credential_id,created_at,last_used_at FROM nb_passkeys WHERE email=? AND rp_id=? ORDER BY created_at DESC').bind(targetEmail,host).all()).results:[];
 if(path==='/auth/passkey/list'&&request.method==='GET'){const pref=isAdmin?await env.DB.prepare('SELECT hide_password FROM nb_passkey_settings WHERE email=?').bind(targetEmail).first():null;return authJson({keys:userKeys.map(k=>({id:k.credential_id,createdAt:k.created_at,lastUsedAt:k.last_used_at})),passwordHidden:isAdmin&&userKeys.length>0&&!!pref?.hide_password})}
 if(request.method!=='POST')return authJson({error:'Neleistinas veiksmas.'},405);
 const body=await nbPasskeyBody(request);
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';if(!await rateLimit(env,'passkey:'+ip,45))return authJson({error:'Per daug bandymų. Bandykite vėliau.'},429);
 if(path==='/auth/passkey/register/options'){
  await nbAccountPassword(env,user,body.password,request);if(userKeys.length>=5)return authJson({error:'Galima turėti iki 5 prieigos raktų.'},409);
  const issued=await nbPasskeyChallenge(env,targetEmail,'register',origin,await sha(cookie(request)));
  const userIdSeed=(isAdmin?'NordBuild admin passkey:':'NordBuild passkey:')+targetEmail;
  const userId=await crypto.subtle.digest('SHA-256',enc.encode(userIdSeed));
  const displayName=isAdmin?'Šefo kabinetas':'Darbuotojas · '+targetEmail;
  return authJson({requestId:issued.id,publicKey:{challenge:issued.challenge,rp:{id:host,name:'NordBuild apskaita'},user:{id:pkB64(new Uint8Array(userId)),name:targetEmail,displayName},pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:60000,attestation:'none',authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},excludeCredentials:userKeys.map(k=>({type:'public-key',id:k.credential_id}))}});
 }
 if(path==='/auth/passkey/register/verify'){
  const challenge=await nbPasskeyConsume(env,body.requestId,targetEmail,'register',origin,await sha(cookie(request))),credential=body.credential;
  if(!credential||credential.type!=='public-key'||!credential.response)throw Error('Netinkamas prieigos raktas.');const rawId=pkDecode(credential.id,1024);if(credential.rawId&&!pkEq(rawId,pkDecode(credential.rawId,1024)))throw Error('Nesutampa prieigos rakto ID.');
  pkClient(credential.response,'webauthn.create',challenge,origin);const bytes=pkDecode(credential.response.attestationObject,24576),decoded=pkCBOR(bytes);
  if(decoded.end!==bytes.length||!(decoded.value instanceof Map))throw Error('Netinkami prieigos rakto duomenys.');const att=decoded.value;if(att.get('fmt')!=='none'||!(att.get('attStmt') instanceof Map)||att.get('attStmt').size)throw Error('Nepalaikomas patvirtinimo formatas.');
  const auth=att.get('authData');if(!(auth instanceof Uint8Array))throw Error('Netinkami įrenginio duomenys.');const parsed=await pkRp(auth,host,true),length=(auth[53]<<8)|auth[54];if(length<16||length>1024||auth.length<55+length||!pkEq(rawId,auth.slice(55,55+length)))throw Error('Netinkamas prieigos rakto ID.');
  const cose=pkCBOR(auth,55+length);if(parsed.flags&0x80){const ext=pkCBOR(auth,cose.end);if(ext.end!==auth.length||!(ext.value instanceof Map))throw Error('Netinkami rakto plėtiniai.')}else if(cose.end!==auth.length)throw Error('Netinkamas rakto ilgis.');
  if((parsed.flags&0x10)&&!(parsed.flags&0x08))throw Error('Netinkamos rakto būsenos žymės.');const jwk=pkKey(cose.value);await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const writes=[
   nbGuard(env,'(SELECT COUNT(*) FROM nb_passkeys WHERE email=? AND rp_id=?)<5',targetEmail,host),
   env.DB.prepare('INSERT INTO nb_passkeys(credential_id,email,rp_id,public_jwk,sign_count,created_at,last_used_at) VALUES(?,?,?,?,?,?,0)').bind(credential.id,targetEmail,host,JSON.stringify(jwk),parsed.count,now())
  ];
  if(isAdmin){
   // The verified admin passkey replaces the authenticator only after successful registration.
   writes.push(env.DB.prepare('DELETE FROM auth_totp WHERE email=?').bind(targetEmail),env.DB.prepare('DELETE FROM auth_totp_pending WHERE email=?').bind(targetEmail),env.DB.prepare('DELETE FROM auth_totp_backup WHERE email=?').bind(targetEmail),env.DB.prepare('DELETE FROM auth_totp_challenges WHERE email=?').bind(targetEmail));
  }
  await env.DB.batch(writes);return authJson({ok:true});
 }
 if(path==='/auth/passkey/password-visibility'){
  if(!isAdmin)return authJson({error:'Tik administratoriui.'},403);
  if(typeof body.hidden!=='boolean')throw Error('Netinkamas pasirinkimas.');if(body.hidden&&!userKeys.length)return authJson({error:'Pirmiausia sukurkite Face ID prieigos raktą.'},409);
  await env.DB.prepare('INSERT INTO nb_passkey_settings(email,hide_password) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET hide_password=excluded.hide_password').bind(targetEmail,body.hidden?1:0).run();return authJson({ok:true,passwordHidden:body.hidden});
 }
 if(path==='/auth/passkey/revoke'){
  await nbAccountPassword(env,user,body.password,request);pkDecode(body.id,1024);await env.DB.batch([env.DB.prepare('DELETE FROM nb_passkeys WHERE credential_id=? AND email=? AND rp_id=?').bind(body.id,targetEmail,host),env.DB.prepare('DELETE FROM nb_passkey_challenges WHERE email=?').bind(targetEmail),env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND token_hash<>?').bind(targetEmail,await sha(cookie(request)))]);
  if(isAdmin){const left=await env.DB.prepare('SELECT COUNT(*) n FROM nb_passkeys WHERE email=? AND rp_id=?').bind(targetEmail,host).first();if(!left.n)await env.DB.prepare('UPDATE nb_passkey_settings SET hide_password=0 WHERE email=?').bind(targetEmail).run();}
  return authJson({ok:true});
 }
 if(path==='/auth/passkey/login/options'){
  const anyKey=await env.DB.prepare('SELECT 1 FROM nb_passkeys p JOIN auth_users u ON u.email=p.email WHERE p.rp_id=? AND u.enabled=1 LIMIT 1').bind(host).first();
  if(!anyKey)return authJson({error:'Pirmiausia prisijunkite slaptažodžiu ir kabinete sukurkite Face ID raktą.'},404);
  const issued=await nbPasskeyChallenge(env,'*','login',origin);return authJson({requestId:issued.id,publicKey:{challenge:issued.challenge,rpId:host,userVerification:'required',timeout:60000}});
 }
 if(path==='/auth/passkey/login/verify'){
  if(!await rateLimit(env,'passkey-verify:'+ip,15))return authJson({error:'Per daug bandymų. Bandykite vėliau.'},429);
  const challenge=await nbPasskeyConsume(env,body.requestId,'*','login',origin,''),credential=body.credential;
  if(!credential||credential.type!=='public-key'||!credential.response)throw Error('Netinkamas prieigos raktas.');const rawId=pkDecode(credential.id,1024);if(credential.rawId&&!pkEq(rawId,pkDecode(credential.rawId,1024)))throw Error('Nesutampa prieigos rakto ID.');
  const row=await env.DB.prepare('SELECT p.email,p.public_jwk,p.sign_count,u.role FROM nb_passkeys p JOIN auth_users u ON u.email=p.email WHERE p.credential_id=? AND p.rp_id=? AND u.enabled=1').bind(credential.id,host).first();if(!row)throw Error('Šis raktas nerastas arba paskyra išjungta.');
  const client=pkClient(credential.response,'webauthn.get',challenge,origin),auth=pkDecode(credential.response.authenticatorData,8192),signature=pkDecode(credential.response.signature,512),verified=await pkRp(auth,host,false);
  if((verified.flags&0x10)&&!(verified.flags&0x08))throw Error('Netinkama rakto būsena.');if(verified.flags&0x80){const ext=pkCBOR(auth,37);if(ext.end!==auth.length||!(ext.value instanceof Map))throw Error('Netinkami rakto plėtiniai.')}else if(auth.length!==37)throw Error('Netinkamas patvirtinimo ilgis.');
  const handle=credential.response.userHandle;if(handle){const expectedPrimary=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('NordBuild passkey:'+row.email)));const expectedAdmin=row.role==='admin'?new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('NordBuild admin passkey:'+row.email))):null;const actualHandle=pkDecode(handle,64);if(!pkEq(actualHandle,expectedPrimary)&&!(expectedAdmin&&pkEq(actualHandle,expectedAdmin)))throw Error('Nesutampa paskyra.');}
  if((verified.count!==0||row.sign_count!==0)&&verified.count<=row.sign_count)throw Error('Patvirtinimas jau panaudotas.');await pkVerifySignature(JSON.parse(row.public_jwk),auth,client,signature);
  const token=randomToken(),old=cookie(request);await env.DB.batch([
   nbGuard(env,'EXISTS(SELECT 1 FROM auth_users WHERE email=? AND enabled=1 AND role=?)',row.email,row.role),
   nbGuard(env,'EXISTS(SELECT 1 FROM nb_passkeys WHERE credential_id=? AND email=? AND rp_id=? AND sign_count=?)',credential.id,row.email,host,row.sign_count),
   env.DB.prepare('UPDATE nb_passkeys SET sign_count=?,last_used_at=? WHERE credential_id=?').bind(verified.count,now(),credential.id),env.DB.prepare('INSERT INTO auth_sessions(token_hash,email,expires) VALUES(?,?,?)').bind(await sha(token),row.email,now()+SESSION_IDLE_MS),...(old?[env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await sha(old))]:[])
  ]);return new Response(JSON.stringify({ok:true,role:row.role}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookieSet(token,86400)}});
 }
 return authJson({error:'Nerasta.'},404);
 }catch(e){console.error('Passkey request failed',String(e.message).slice(0,180));const message=String(e.message);return authJson({error:/Per daug/.test(message)?message:/slaptažod|Tik administratoriui|Reikia prisijungti|Paskyra|Užklausa|panaudot|negalioja|priklauso|nerastas|išjungta|Pirmiausia|Galima|Netinkam/.test(message)?message:'Face ID patikra nepavyko. Bandykite dar kartą arba prisijunkite slaptažodžiu.'},/constraint/i.test(message)?409:400)}
}

async function nbPasskeyBody(request){
 const declared=Number(request.headers.get('Content-Length')||0);if(declared>40000)throw Error('Netinkama užklausa: per didelė apimtis.');
 const reader=request.body?.getReader();if(!reader)throw Error('Netinkama užklausa.');let total=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>40000){await reader.cancel();throw Error('Netinkama užklausa: per didelė apimtis.')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!body||typeof body!=='object'||Array.isArray(body))throw Error('Netinkama užklausa.');return body;
}
