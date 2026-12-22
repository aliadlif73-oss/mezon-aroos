import {appHTML} from './ui.js';
import {customerHTML} from './customer.js';
import {api,errorResponse,tick,botOnlyManagement} from './server.js';
import {must,hash} from './domain.js';
import {setting,setSetting} from './alerts.js';
import {fontResponse} from './fonts.js';
import {webhook,baleWebhook,setWebhook} from './telegram.js';
import {processSoon} from './onboarding.js';
import {aiCheck} from './support.js';
import {favicon,baseCSS} from './design.js';
import {sharePage} from './share.js';
import {postPage} from './social.js';
import {resultPage,resultImage} from './resultlinks.js';
import {pairPage,pairUpload} from './pairing.js';
import {landingFor} from './landing.js';
import {referenceLandingFor} from './landing-reference.js';
import {legalHTML} from './legal.js';
import {panelPage} from './credits.js';
import {subOf} from './manager.js';
import {registerHTML} from './register.js';
import {salesApi} from './sales.js';
import {salesAudioFile} from './sales-call-ai.js';
import {transcribeAcademyAudio,gradeAcademyTranscript} from './sales-academy.js';
import {salesHTML} from './sales-ui.js';
import {salesLeadsAdminHTML} from './sales-leads-ui.js';
import {owner} from './server.js';
const htmlHeaders={'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",'Permissions-Policy':'camera=(self), geolocation=(), microphone=()'};
// Only real pages are served the app shell; everything else is a 404, never a blank app page.
const pages=[/^\/admin\/?$/,/^\/admin\/[a-z0-9-]{1,64}\/?$/,/^\/s\/[a-z0-9-]{1,64}\/?$/,/^\/i\/[a-z0-9-]{1,64}\/?$/,/^\/p\/[a-f0-9]{32}\/?$/,/^\/m\/[a-f0-9]{32}\/?$/,/^\/signin-with-chatgpt(\/.*)?$/];
const notFound='<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#e8edeb"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="robots" content="noindex"><title>صفحه پیدا نشد | مزون آینه</title><style>'+baseCSS+'.nf{min-height:100vh;display:grid;place-items:center;padding:32px 20px;text-align:center}.nf main{display:grid;justify-items:center;gap:18px;max-width:420px}.nf .mirror{width:150px}.nf .mirror__glass{aspect-ratio:3/4}.nf h1{font-family:var(--display);font-weight:800;font-size:32px}.nf p{color:var(--muted);line-height:2}</style></head><body class="nf"><main><div class="mirror"><div class="mirror__glass"></div></div><h1>این صفحه پیدا نشد</h1><p>نشانی اشتباه است یا صفحهٔ مزون برداشته شده. لینک اختصاصی مزون را دوباره باز کنید.</p><a class="btn btn--primary" href="/">صفحهٔ اصلی مزون آینه</a></main></body></html>';
// Link previews (Telegram, WhatsApp, Instagram, iMessage) read these tags, so each salon page
// carries its own name, description and cover instead of generic ones.
const attr=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function salonPage(u,env){
 const slug=u.pathname.split('/')[2];let salon=null;
 const themeIfDemo=html=>slug==='demo'?html.replace('<body>','<body class="is-public-demo">'):html;
 let failed=!env.DB;try{salon=env.DB?await env.DB.prepare('SELECT slug,name,profile FROM salons WHERE slug=?').bind(slug).first():null}catch{failed=true}
 // A database hiccup still serves the page (it shows its own error); only a missing salon is a 404.
 if(!salon)return failed||slug==='demo'?themeIfDemo(customerHTML):null;
 let p={};try{p=JSON.parse(salon.profile||'{}')}catch{}
 const origin=env.APP_ORIGIN||u.origin,url=origin+'/s/'+salon.slug;
 const title=salon.name+' | لباس عروس را روی اندام خودت ببین';
 const desc=(p.bio?String(p.bio).slice(0,150)+' ':'')+'لباس عروس را روی عکس تمام‌قد خودت امتحان کن؛ سایز و فرم بدنت همان می‌ماند. بعد برای مزون بفرست.';
 const img=p.cover||p.logo?origin+'/api/s/'+salon.slug+'/media/'+(p.cover||p.logo):'';
 const tags='<title>'+attr(title)+'</title>\n<meta name="description" content="'+attr(desc)+'">\n<meta property="og:title" content="'+attr(title)+'">\n<meta property="og:description" content="'+attr(desc)+'">\n<meta property="og:type" content="website">\n<meta property="og:url" content="'+attr(url)+'">\n<meta property="og:site_name" content="مزون آینه">\n<meta property="og:locale" content="fa_IR">\n'+(img?'<meta property="og:image" content="'+attr(img)+'">\n<meta property="og:image:alt" content="'+attr(salon.name)+'">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="'+attr(img)+'">\n':'<meta property="og:image" content="'+attr(origin)+'/og.jpg">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="'+attr(origin)+'/og.jpg">\n')+'<link rel="canonical" href="'+attr(url)+'">';
 const pre=p.cover?'<link rel="preload" as="image" href="/api/s/'+attr(salon.slug)+'/media/'+attr(p.cover)+'">\n':'';
 const skelName='<h1 class="salon-brand__name">'+attr(salon.name)+'</h1>';
 return themeIfDemo(customerHTML.replace('<div class="salon-brand__name skel" style="width:55%;height:28px"></div>',()=>skelName).replace(/<meta name="description"[^>]*>\n?/,'').replace(/<meta property="og:[a-z:]+"[^>]*>\n?/g,'').replace(/<title>[^<]*<\/title>/,()=>pre+tags));
}
// Registers the bot webhook once per (origin, secret, token) so a fresh deploy or rotated secret
// needs no manual step. Failures are swallowed; the admin button and /api/internal/webhook still work.
async function ensureWebhook(env,origin){try{
 if(!env.DB||!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_WEBHOOK_SECRET)return;
 const sig=await hash((env.APP_ORIGIN||origin)+'|'+env.TELEGRAM_WEBHOOK_SECRET+'|'+env.TELEGRAM_BOT_TOKEN);
 if(await setting(env.DB,'webhook_sig')===sig)return;
 await setWebhook(env,env.APP_ORIGIN||origin);
 await setSetting(env.DB,'webhook_sig',sig);
}catch{}}
export default {
 async fetch(request,env,ctx){try{const u=new URL(request.url);
  if(u.pathname==='/api/health'){try{await env.DB.prepare('SELECT 1').first();return Response.json({ok:true})}catch(e){console.error('health',e&&e.message);return Response.json({ok:false},{status:503})}}
  // Temporary, revocable one-file export links for owner-requested Academy audio recovery.
  // Token must have been pre-authorized in D1 and expires automatically.
  {
   const match=/^\/api\/internal\/academy-voice-export\/([a-f0-9]{64})$/.exec(u.pathname);
   if(match){
    must(request.method==='GET','متد مجاز نیست',405);
    const link=await env.DB.prepare("SELECT a.chapter_no,a.question_idx,a.rubric_scores FROM academy_voice_export_tokens t JOIN sales_academy_answers a ON a.id=t.answer_id WHERE t.token=? AND t.expires_at>?").bind(match[1],Date.now()).first();
    must(link,'لینک صوت منقضی یا نامعتبر است',404);
    let meta={};try{meta=JSON.parse(link.rubric_scores||'{}')}catch{}
    const fileId=meta.file_id;must(typeof fileId==='string'&&fileId.length>10,'فایل صوتی برای بازیابی ثبت نشده',404);
    must(env.TELEGRAM_BOT_TOKEN,'اتصال تلگرام فعال نیست',503);
    const telegram=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/getFile?file_id='+encodeURIComponent(fileId),{signal:AbortSignal.timeout(15000)});
    must(telegram.ok,'تلگرام فایل را ارائه نکرد',502);
    const info=await telegram.json();
    must(info.ok&&info.result?.file_path,'شناسه فایل در تلگرام معتبر نیست',502);
    must(Number(info.result.file_size||0)<=8*1024*1024,'فایل بزرگ‌تر از حد بازیابی است',413);
    const p=String(info.result.file_path);
    must(/^[A-Za-z0-9_./-]+$/.test(p)&&!p.includes('..'),'مسیر فایل معتبر نیست',502);
    const audio=await fetch('https://api.telegram.org/file/bot'+env.TELEGRAM_BOT_TOKEN+'/'+p,{signal:AbortSignal.timeout(25000)});
    must(audio.ok,'دریافت ویس از تلگرام ناموفق بود',502);
    const ext=/\.([A-Za-z0-9]{2,5})$/.exec(p)?.[1]?.toLowerCase()||'ogg';
    const safeExt=['ogg','oga','opus','mp3','m4a','wav'].includes(ext)?ext:'ogg';
    return new Response(audio.body,{headers:{'Content-Type':audio.headers.get('Content-Type')||'application/octet-stream','Content-Disposition':'attachment; filename="academy-chapter-'+link.chapter_no+'-question-'+(link.question_idx+1)+'.'+safeExt+'"','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
   }
  }
  if(u.pathname==='/api/internal/webhook'){must(request.method==='POST','متد مجاز نیست',405);must(env.JOB_TOKEN&&request.headers.get('Authorization')==='Bearer '+env.JOB_TOKEN,'دسترسی مجاز نیست',403);return Response.json(await setWebhook(env,env.APP_ORIGIN||u.origin));}
  if(u.pathname==='/api/internal/academy-check'){
   must(request.method==='POST','متد مجاز نیست',405);
   must(env.JOB_TOKEN&&request.headers.get('Authorization')==='Bearer '+env.JOB_TOKEN,'دسترسی مجاز نیست',403);
   must(Number(request.headers.get('Content-Length'))>0&&Number(request.headers.get('Content-Length'))<=512*1024,'حجم تست نامعتبر است',413);
   const bytes=new Uint8Array(await request.arrayBuffer());must(bytes.length<=512*1024,'حجم تست نامعتبر است',413);
   const transcript=await transcribeAcademyAudio(env,bytes);
   const grade=await gradeAcademyTranscript(env,transcript,'این تست فنی با صوت مصنوعی است. بررسی کن گوینده سلام و وقت بخیر می‌گوید. فقط JSON با transcript,score (عدد ۰ تا ۱۰۰),feedback,missed,better_answer بده.');
   return Response.json({ok:true,transcript,score:grade.score},{headers:{'Cache-Control':'no-store'}});
  }
  if(u.pathname==='/api/internal/ai-check'){must(request.method==='POST','متد مجاز نیست',405);must(env.JOB_TOKEN&&request.headers.get('Authorization')==='Bearer '+env.JOB_TOKEN,'دسترسی مجاز نیست',403);return Response.json(await aiCheck(env),{headers:{'Cache-Control':'no-store'}});}
  if(u.pathname==='/api/internal/tick'){must(request.method==='POST','متد مجاز نیست',405);must(env.JOB_TOKEN&&request.headers.get('Authorization')==='Bearer '+env.JOB_TOKEN,'دسترسی مجاز نیست',403);return Response.json(await tick(env,u.origin));}
  if(u.pathname==='/api/telegram/webhook'){const r=await webhook(request,env,ctx);processSoon(env,env.APP_ORIGIN||u.origin,ctx);return r}
  if(u.pathname.startsWith('/api/bale/webhook/')){const r=await baleWebhook(request,env,decodeURIComponent(u.pathname.slice(18)),ctx);processSoon(env,env.APP_ORIGIN||u.origin,ctx);return r}
  {const match=/^\/api\/sales-audio\/([a-f0-9]{64})$/.exec(u.pathname);if(match)return await salesAudioFile(request,env,match[1]);}
  if(u.pathname.startsWith('/api/sales/'))return await salesApi(request,env);
  if(u.pathname.startsWith('/api/'))return await api(request,env);
  if(u.pathname==='/sales/leads'||u.pathname==='/sales/leads/'){await owner(request,env);return new Response(salesLeadsAdminHTML,{headers:htmlHeaders});}
  if(u.pathname==='/sales'||u.pathname==='/sales/')return new Response(salesHTML,{headers:htmlHeaders});
  if(u.pathname==='/favicon.svg')return new Response(favicon,{headers:{'Content-Type':'image/svg+xml','Cache-Control':'public,max-age=86400'}});
  if(u.pathname.startsWith('/fonts/')){const f=fontResponse(u.pathname.slice(7));if(f)return f;}
  {const sub=subOf(u,env);if(sub&&(u.pathname==='/'||/^\/manager\/?$/.test(u.pathname))){
   const sl=env.DB?await env.DB.prepare('SELECT slug,approved FROM salons WHERE subdomain=?').bind(sub).first().catch(()=>null):null;
   if(!sl||!sl.approved)return new Response(notFound,{status:404,headers:htmlHeaders});
   const tag=v=>'<head><script>window.__'+v+'='+JSON.stringify(sl.slug)+'</script>';
   if(u.pathname==='/'){const html=await salonPage(new URL('/s/'+sl.slug,u),{...env,APP_ORIGIN:u.origin});return new Response((html||customerHTML).replace('<head>',()=>tag('SLUG')),{headers:htmlHeaders});}
   if(botOnlyManagement(env))return new Response(notFound,{status:404,headers:htmlHeaders});
   return new Response(appHTML.replace('<head>',()=>tag('MGR')),{headers:htmlHeaders});
  }}
  if((u.pathname==='/register'||u.pathname==='/register/')&&botOnlyManagement(env))return new Response(null,{status:302,headers:{Location:'/', 'Cache-Control':'no-store'}});
  if(u.pathname==='/register'||u.pathname==='/register/')return new Response(registerHTML,{headers:{...htmlHeaders,'Cache-Control':'public,max-age=300'}});
  if(u.pathname==='/privacy'||u.pathname==='/terms')return new Response(legalHTML,{headers:{...htmlHeaders,'Cache-Control':'public,max-age=3600'}});
  if(u.pathname==='/robots.txt'){const o=env.APP_ORIGIN||u.origin;return new Response('User-agent: *\nAllow: /\nAllow: /s/\nDisallow: /api/\nDisallow: /admin\nDisallow: /sales\nDisallow: /manager\nDisallow: /register\nDisallow: /r/\n\nSitemap: '+o+'/sitemap.xml\n',{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public,max-age=3600'}})}
  if(u.pathname==='/sitemap.xml'){const o=env.APP_ORIGIN||u.origin;return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+['/','/s/demo'].map(p=>'<url><loc>'+o+p+'</loc></url>').join('')+'</urlset>',{headers:{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public,max-age=3600'}})}
  if(u.pathname==='/'){ctx?.waitUntil(ensureWebhook(env,u.origin));processSoon(env,env.APP_ORIGIN||u.origin,ctx);return new Response(referenceLandingFor(env.APP_ORIGIN||u.origin),{headers:{...htmlHeaders,'Cache-Control':'public,max-age=300'}})}
  {const m=/^\/u\/([a-f0-9]{12})(\/photo)?$/.exec(u.pathname);if(m){if(m[2]){if(request.method!=='POST')return new Response('Method not allowed',{status:405});return await pairUpload(env,request,m[1])}return await pairPage(env,m[1],notFound)}}
  {const m=/^\/r\/([a-f0-9]{48})(\/img(?:\/([1-3]))?)?$/.exec(u.pathname);if(m){if(m[2]){return (await resultImage(env,m[1],request,Number(m[3]||0)))||new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}})}return await resultPage(env,m[1],notFound)}}
  if(!pages.some(r=>r.test(u.pathname)))return new Response(notFound,{status:404,headers:htmlHeaders});
  {const m=/^\/m\/([a-f0-9]{32})\/?$/.exec(u.pathname);if(m)return botOnlyManagement(env)?new Response(notFound,{status:404,headers:htmlHeaders}):await panelPage(env,m[1],notFound,htmlHeaders,u);}
  if(/^\/p\/[a-f0-9]{32}\/?$/.test(u.pathname)){const html=await postPage(u,env);return new Response(html||notFound,{status:html?200:404,headers:htmlHeaders});}
  if(/^\/i\/[a-z0-9-]{1,64}\/?$/.test(u.pathname)){const html=await sharePage(u,env);return new Response(html||notFound,{status:html?200:404,headers:htmlHeaders});}
  if(/^\/s\/[a-z0-9-]{1,64}\/?$/.test(u.pathname)){const html=await salonPage(u,env);return html?new Response(html,{headers:htmlHeaders}):new Response(notFound,{status:404,headers:htmlHeaders});}
  return new Response(appHTML,{headers:htmlHeaders});
 }catch(e){return errorResponse(e)}},
 async scheduled(event,env,ctx){ctx.waitUntil(tick(env,env.APP_ORIGIN||''))}
};
