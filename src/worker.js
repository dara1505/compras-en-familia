// Servidor de la app de compras
import PAGINA from './pagina.html';
import APP from './app.js.txt';
import NUBE from './nube.js.txt';
import SW from './sw.js.txt';
import{ICONO180,ICONO512}from'./iconos.js';
import{INICIO}from'./inicio.js';
// Necesita: base de datos D1 con nombre DB, Workers AI con nombre AI y un secreto CLAVE (10 letras o más).
const MODELOS=['@cf/google/gemma-4-26b-a4b-it','@cf/mistralai/mistral-small-3.1-24b-instruct'];
const RUTA=/^(items|listas|personas|pagos)\/[A-Za-z0-9_-]{1,80}$/;
const json=(d,status=200)=>Response.json(d,{status,headers:{'cache-control':'no-store'}});
const huella=async t=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)));
// la clave no distingue mayúsculas ni espacios al inicio o al final: el iPhone los agrega solo
const limpia=t=>String(t||'').normalize('NFC').trim().toLowerCase();
const falta=env=>!env.DB?'Falta conectar la base de datos con el nombre DB.':!limpia(env.CLAVE)?'Todavía no llega la clave a la app. Revisa que esté en Variables and Secrets con el nombre CLAVE.':limpia(env.CLAVE).length<10?'La clave guardada en Cloudflare es muy corta. Cámbiala por una de 10 letras o más.':'';
async function claveOk(req,env){let c='';try{c=decodeURIComponent(req.headers.get('x-clave')||'')}catch{}const[a,b]=await Promise.all([huella(limpia(c)),huella(limpia(env.CLAVE))]);let d=0;for(let i=0;i<a.length;i++)d|=a[i]^b[i];return d===0}
let lista=false;
async function prepara(env){if(lista)return;await env.DB.batch([
  env.DB.prepare('CREATE TABLE IF NOT EXISTS docs(r TEXT PRIMARY KEY,d TEXT NOT NULL,v INTEGER NOT NULL,x INTEGER NOT NULL DEFAULT 0)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS docs_v ON docs(v)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS meta(id INTEGER PRIMARY KEY,n INTEGER NOT NULL)'),
  env.DB.prepare("INSERT INTO docs(r,d,v) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),1 FROM json_each(?) WHERE NOT EXISTS(SELECT 1 FROM meta)").bind(JSON.stringify(INICIO)),
  env.DB.prepare('INSERT OR IGNORE INTO meta VALUES(1,1)')]);lista=true}
async function sync(req,env){
  const b=await req.json().catch(()=>null),ops=b?.ops,desde=Number(b?.desde)||0;
  if(!Array.isArray(ops)||ops.length>30)return json({e:'pedido inválido'},400);
  await prepara(env);const q=[],N='(SELECT n FROM meta WHERE id=1)';
  if(ops.length)q.push(env.DB.prepare('UPDATE meta SET n=n+1 WHERE id=1'));
  for(const o of ops){
    const d=JSON.stringify(o?.d??{});
    if(!RUTA.test(o?.r)||!['set','update','del'].includes(o.k)||d.length>4000||d[0]!=='{')return json({e:'cambio inválido'},400);
    q.push(o.k==='set'?env.DB.prepare(`INSERT INTO docs(r,d,v,x) VALUES(?,?,${N},0) ON CONFLICT(r) DO UPDATE SET d=excluded.d,v=excluded.v,x=0`).bind(o.r,d)
      :o.k==='update'?env.DB.prepare(`UPDATE docs SET d=json_patch(d,?),v=${N} WHERE r=? AND x=0`).bind(d,o.r)
      :env.DB.prepare(`UPDATE docs SET d='{}',x=1,v=${N} WHERE r=?`).bind(o.r));
  }
  q.push(env.DB.prepare('SELECT r,d,x FROM docs WHERE v>?').bind(desde),env.DB.prepare('SELECT n FROM meta WHERE id=1'));
  const z=await env.DB.batch(q);
  return json({ver:z.at(-1).results[0].n,docs:z.at(-2).results.map(f=>[f.r,f.x?null:JSON.parse(f.d)])});
}
async function ia(req,env){
  if(!env.AI)return json({e:'Falta conectar Workers AI con el nombre AI.'},500);
  if(Number(req.headers.get('content-length'))>6e6)return json({e:'foto muy pesada'},413);
  const b=await req.json().catch(()=>null);
  if(typeof b?.texto!=='string'||b.texto.length>40000||!Array.isArray(b.imagenes)||b.imagenes.length>3||b.imagenes.some(i=>typeof i!=='string'||!i.startsWith('data:image/jpeg;base64,')))return json({e:'pedido inválido'},400);
  const messages=[{role:'user',content:[...b.imagenes.map(url=>({type:'image_url',image_url:{url}})),{type:'text',text:b.texto}]}];let error='';
  for(const m of MODELOS)try{
    const r=await env.AI.run(m,{messages,max_tokens:6000,temperature:0,chat_template_kwargs:{enable_thinking:false}}),t=r?.choices?.[0]?.message?.content??r?.response;
    if(t)return json({t:typeof t==='string'?t:JSON.stringify(t)});
  }catch(e){error=String(e?.message||e);console.log('IA',m,error);if(/neuron|daily|allocation/i.test(error))return json({e:'límite diario'},429)}
  return json({e:'la IA no respondió'},502);
}
const CSP="default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;font-src https://fonts.gstatic.com;img-src 'self' blob: data:;frame-ancestors 'none';base-uri 'none';form-action 'self'";
const sirve=(c,t)=>new Response(c,{headers:{'content-type':t,'cache-control':'no-cache','content-security-policy':CSP,'x-robots-tag':'noindex','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}});
const png=b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0));
export default{async fetch(req,env){
  const p=new URL(req.url).pathname;
  if(req.method==='GET')switch(p){
    case'/':return sirve(PAGINA,'text/html; charset=utf-8');
    case'/app.js':return sirve(APP,'text/javascript; charset=utf-8');
    case'/nube.js':return sirve(NUBE,'text/javascript; charset=utf-8');
    case'/sw.js':return sirve(SW,'text/javascript; charset=utf-8');
    case'/manifest.webmanifest':return sirve(JSON.stringify({name:'Compras en familia',short_name:'Compras',lang:'es',start_url:'/',display:'standalone',background_color:'#5e3a68',theme_color:'#5e3a68',icons:[{src:'/icono-180.png',sizes:'180x180',type:'image/png'},{src:'/icono-512.png',sizes:'512x512',type:'image/png'}]}),'application/manifest+json');
    case'/icono-180.png':return sirve(png(ICONO180),'image/png');
    case'/icono-512.png':return sirve(png(ICONO512),'image/png');
    case'/api/estado':return json({falta:falta(env)});
    default:return new Response('No existe',{status:404});
  }
  if(req.method!=='POST'||(p!=='/api/sync'&&p!=='/api/ia'))return new Response('No existe',{status:404});
  const f=falta(env);if(f)return json({e:f},503);
  if(!await claveOk(req,env))return json({e:'clave'},401);
  try{return await(p==='/api/sync'?sync:ia)(req,env)}catch(e){console.log('error',p,String(e?.message||e));return json({e:'error'},500)}
}};
