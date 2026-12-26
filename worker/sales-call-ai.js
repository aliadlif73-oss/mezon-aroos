
import {hash,token,uid,must} from './domain.js';
import {call} from './telegram.js';
import {notifyOwner} from './alerts.js';
import {activeForBot,recordReceived,receiveNext,saveLeadNote,handleFollowupText,keyboard,recordedKeyboard} from './sales-leads.js';
import {showFollowupQueue,showCurrentHistory,followupStats} from './sales-followups.js';
import {academyGate,academyStart,academyMessage} from './sales-academy.js';
import {salesBotMessage} from './sales-telegram.js';
const one=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const all=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results;
const audioOf=m=>m.voice||m.audio||(m.document&&(/^(audio\/)/.test(m.document.mime_type||'')||/\.(m4a|mp3|wav|ogg)$/i.test(m.document.file_name||''))?m.document:null);
const crop=(s,n)=>String(s||'').slice(0,n);
const fa=n=>Number(n||0).toLocaleString('fa-IR');
export const SALES_AUDIO_PROMPT=[
 'تو گزارشگر دقیق تماس‌های تلفنی فروش B2B پلتفرم آینه، مخصوص مزون‌های لباس عروس ایران هستی.',
 'مکالمه فارسی فایل صوتی را کامل و تا حد امکان کلمه به کلمه تبدیل به متن کن. برچسب بازاریاب: و مشتری: بگذار؛ اگر گوینده مشخص نیست از گوینده نامشخص: استفاده کن.',
 'فقط بر اساس صدای موجود، خلاصه فروش و اعتراض‌ها و درخواست دمو و اقدام بعدی و بازخورد محترمانه برای بازاریاب استخراج کن.',
 'اطلاعات ناموجود مانند شماره تلفن، اسم، قیمت یا زمان تماس مجدد را اختراع نکن. قسمت‌های نامفهوم را با [نامفهوم] مشخص کن.',
 'فقط JSON معتبر بدون Markdown با کلیدهای transcript,summary,status,objections,needs,next_action,follow_up,marketer_feedback,demo_requested,uncertain بده.',
 'status فقط یکی از گرم، پیگیری، سرد، نامرتبط، نامشخص باشد؛ objections و needs آرایه رشته هستند.'
].join('\n');
export async function makeSalesVoiceLink(db,rep,env){
 must(env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_BOT_USERNAME,'توکن یا شناسه ربات تلگرام تنظیم نشده',503);
 const raw=token().slice(0,24),expires=Date.now()+86400000;
 await run(db,'INSERT INTO sales_call_bot_links(marketer_id,code_hash,expires_at) VALUES(?,?,?) ON CONFLICT(marketer_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at',rep.id,await hash(raw),expires);
 return {link:'https://t.me/'+env.TELEGRAM_BOT_USERNAME.replace(/^@/,'')+'?start=v_'+raw,expires_at:expires};
}
export async function voiceLinkState(db,rep){
 const a=await one(db,'SELECT chat_id,linked_at FROM sales_call_bot_links WHERE marketer_id=?',rep.id);
 return {connected:!!a?.chat_id,linked_at:a?.linked_at||null};
}
async function pair(ctx,s){
 must(/^[a-f0-9]{24}$/.test(s),'لینک اتصال نامعتبر است');
 const h=await hash(s);
 const a=await one(ctx.db,'SELECT l.marketer_id,m.name FROM sales_call_bot_links l JOIN marketers m ON m.id=l.marketer_id WHERE l.code_hash=? AND l.expires_at>? AND m.active=1',h,Date.now());
 must(a,'لینک اتصال منقضی یا استفاده شده است',403);
 const another=await one(ctx.db,'SELECT marketer_id FROM sales_call_bot_links WHERE chat_id=?',ctx.chat);
 must(!another||another.marketer_id===a.marketer_id,'این تلگرام به حساب دیگری وصل است',403);
 await run(ctx.db,'UPDATE sales_call_bot_links SET chat_id=?,linked_at=?,code_hash=NULL,expires_at=NULL WHERE marketer_id=? AND code_hash=?',ctx.chat,Date.now(),a.marketer_id,h);
 await ctx.say('✅ حساب فروش آینه وصل شد. برای دریافت مشتری روی دکمه زیر بزن؛ کارت نام و شماره مزون می‌آید و می‌توانی تماس بگیری. بعد فایل ضبط و گزارش کوتاه را بفرست.\n\n/calls تماس‌های اخیر\n/daily گزارش روزانه\n/transcript شناسه متن کامل\n\nقبل از ضبط، مشتری را مطلع کنید و مجوز قانونی لازم را بگیرید.',{reply_markup:keyboard(false)});
}
export function normalizeAI(raw){
 const s=String(raw||'').replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'').trim();
 let o;try{o=JSON.parse(s)}catch{const a=s.indexOf('{'),b=s.lastIndexOf('}');must(a>=0&&b>a,'پاسخ مدل JSON معتبر نبود',502);o=JSON.parse(s.slice(a,b+1));}
 must(typeof o.transcript==='string'&&o.transcript.trim().length>20,'صدای قابل تبدیل به متن شناسایی نشد',502);
 const list=x=>Array.isArray(x)?x.slice(0,8).map(s=>crop(s,150)):[];
 return {transcript:crop(o.transcript,48000),analysis:{summary:crop(o.summary,2500),status:['گرم','پیگیری','سرد','نامرتبط','نامشخص'].includes(o.status)?o.status:'نامشخص',objections:list(o.objections),needs:list(o.needs),next_action:crop(o.next_action,450),follow_up:crop(o.follow_up,200),marketer_feedback:crop(o.marketer_feedback,700),demo_requested:o.demo_requested===true,uncertain:o.uncertain===true}};
}
async function kie(env,url){
 must(env.KIE_API_KEY,'KIE در سرور تنظیم نیست',503);
 const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),24000);
 try{
  const res=await fetch('https://api.kie.ai/gemini-3-7-flash-openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+env.KIE_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({stream:false,reasoning_effort:'low',messages:[{role:'user',content:[{type:'text',text:SALES_AUDIO_PROMPT},{type:'image_url',image_url:{url}}]}]}),signal:ac.signal});
  const obj=await res.json().catch(()=>({}));
  must(res.ok&&!obj.error&&(obj.code===undefined||obj.code===200),'خطای KIE: '+String(obj.code||res.status),502);
  const c=obj.choices?.[0]?.message?.content;
  return {...normalizeAI(typeof c==='string'?c:Array.isArray(c)?c.map(x=>x.text||'').join(''):''),credits:Number(obj.credits_consumed)||0};
 }finally{clearTimeout(timer)}
}
async function getBytes(env,media){
 must(media.file_size===undefined||media.file_size<=8*1024*1024,'حداکثر حجم فایل هشت مگابایت است',413);
 const f=await call(env,'telegram','getFile',{file_id:media.file_id});
 must(f.file_size===undefined||f.file_size<=8*1024*1024,'فایل بیش از حد بزرگ است',413);
 const r=await fetch('https://api.telegram.org/file/bot'+env.TELEGRAM_BOT_TOKEN+'/'+f.file_path,{signal:AbortSignal.timeout(16000)});
 must(r.ok,'دانلود فایل تلگرام ناموفق بود',502);
 const bytes=new Uint8Array(await r.arrayBuffer());
 must(bytes.length>=1000&&bytes.length<=8*1024*1024,'حجم فایل صوتی مجاز نیست',413);
 return bytes;
}
async function processFile(ctx,entry,media){
 const {env,db}=ctx;let key=null,submitted=false;
 try{
  must(env.KV,'فضای نگهداری موقت فایل صوتی تنظیم نشده است',503);
  must(env.KIE_API_KEY,'کلید تحلیل صوت KIE تنظیم نشده است',503);
  const bytes=await getBytes(env,media);
  const mime=(media.mime_type||'audio/mpeg').toLowerCase().split(';')[0];
  const ok=['audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/m4a','audio/ogg','audio/wav','audio/x-wav','audio/aac','audio/webm','application/octet-stream'];
  must(ok.includes(mime),'فایل MP3 یا M4A یا OGG یا WAV بفرستید',415);
  key='sales-call-temp:'+token();
  await env.KV.put(key,bytes,{expirationTtl:1800,metadata:{mime:mime==='application/octet-stream'?'audio/mp4':mime}});
  // Commit submitted BEFORE paid call: never retry on timeout / unknown provider outcome.
  await run(db,"UPDATE sales_call_reports SET status='submitted' WHERE id=? AND status='received'",entry.id);
  submitted=true;
  const url=(env.APP_ORIGIN||ctx.origin)+'/api/sales-audio/'+key.slice(16);
  const response=await kie(env,url);
  await run(db,"UPDATE sales_call_reports SET status='success',transcript=?,analysis=?,credits_consumed=?,finished_at=? WHERE id=?",response.transcript,JSON.stringify(response.analysis),response.credits,Date.now(),entry.id);
  const a=response.analysis;
  await ctx.say(('✅ تحلیل تماس: '+(entry.salon_name||'مزون نامشخص')+'\nمخاطب: '+(entry.contact_name||'نامشخص')+'\nشماره تماس: '+(entry.phone||'نامشخص')+'\nشناسه گزارش: '+entry.id.slice(0,8)+'\nوضعیت: '+a.status+'\nخلاصه: '+a.summary+'\nاعتراض‌ها: '+a.objections.join('، ')+'\nاقدام: '+a.next_action+'\nزمان پیگیری: '+a.follow_up+'\nبازخورد بازاریاب: '+a.marketer_feedback+'\n\nمتن کامل: /transcript '+entry.id.slice(0,8)).slice(0,3900)).catch(()=>{});
  await notifyOwner(env,{kind:'sales',level:'good',text:'🎧 تماس فروش «'+crop(entry.salon_name||'نامشخص',70)+'»\nمخاطب: '+crop(entry.contact_name||'نامشخص',70)+'\nشماره: '+crop(entry.phone||'نامشخص',20)+'\nبازاریاب: '+crop(entry.marketer_name,90)+'\nوضعیت: '+a.status+'\n'+crop(a.summary,650)+'\nاقدام: '+crop(a.next_action,180)}).catch(()=>{});
 }catch(e){
  const reason=crop(e.message||'ERROR',120);
  await run(db,"UPDATE sales_call_reports SET status=?,error_code=?,finished_at=? WHERE id=?",submitted?'uncertain':'failed',reason,Date.now(),entry.id).catch(()=>{});
  await ctx.say((submitted?'⚠️ وضعیت درخواست KIE نامشخص است؛ برای جلوگیری از هزینه اضافه ارسال مجدد خودکار ممنوع است.':'⚠️ پردازش قبل از ارسال پولی به KIE متوقف شد.')+'\nشناسه: '+entry.id.slice(0,8)+'\nعلت: '+reason).catch(()=>{});
 }finally{if(key)await env.KV.delete(key).catch(()=>{})}
}
async function receive(ctx,m,rep){
 const media=audioOf(m);if(!media)return;
 must(Number(media.duration||0)<=1800,'حداکثر طول فایل ۳۰ دقیقه است',413);
 const fileUnique=media.file_unique_id||media.file_id;
 must(fileUnique,'شناسه فایل موجود نیست');
 const old=await one(ctx.db,'SELECT id,status FROM sales_call_reports WHERE marketer_id=? AND telegram_file_unique_id=?',rep.marketer_id,fileUnique);
 if(old){await ctx.say('♻️ فایل تکراری است. ارسال مجدد به KIE انجام نمی‌شود.\nشناسه: '+old.id.slice(0,8)+' | وضعیت: '+old.status);return}
 const now=Date.now();
 const day=(await one(ctx.db,'SELECT COUNT(*) n FROM sales_call_reports WHERE marketer_id=? AND created_at>=?',rep.marketer_id,now-86400000)).n;
 const month=(await one(ctx.db,'SELECT COUNT(*) n FROM sales_call_reports WHERE marketer_id=? AND created_at>=?',rep.marketer_id,now-30*86400000)).n;
 const maxDay=Math.min(100,Math.max(1,Number(ctx.env.SALES_CALL_DAILY_LIMIT)||40));
 const maxMonth=Math.min(1500,Math.max(1,Number(ctx.env.SALES_CALL_MONTH_LIMIT)||500));
 must(day<maxDay&&month<maxMonth,'سقف تحلیل تماس پر شده است؛ فقط مدیر آینه می‌تواند سقف را افزایش دهد',429);
 const active=await activeForBot(ctx,rep.marketer_id);
 must(active,'اول «دریافت شماره» را بزن و پرونده مزون را باز کن؛ فایل بدون پرونده قابل ثبت نیست',409);
 const name=active.salon_name;
 const entry={id:uid(),marketer_id:rep.marketer_id,marketer_name:rep.name,salon_name:name,phone_lead_id:active.id,phone:active.phone,contact_name:active.contact_name};
 const inserted=await run(ctx.db,"INSERT OR IGNORE INTO sales_call_reports(id,marketer_id,chat_id,telegram_message_id,telegram_file_unique_id,status,duration_seconds,salon_name,phone_lead_id,created_at) VALUES(?,?,?,?,?,'received',?,?,?,?)",entry.id,rep.marketer_id,ctx.chat,m.message_id,fileUnique,Math.round(Number(media.duration)||0),name,active.id,now);
 if(!inserted.meta.changes){await ctx.say('فایل تکراری ثبت نشد.');return}
 await recordReceived(ctx.db,rep.marketer_id,active.id);
 await ctx.say('📋 فایل برای «'+active.salon_name+'» ثبت شد. حالا نتیجه تماس را انتخاب کن؛ اگر پیگیری لازم است، تاریخ و ساعت را مشخص کن. بدون ثبت نتیجه شماره بعدی داده نمی‌شود.',{reply_markup:recordedKeyboard(active.id)});
 await ctx.say('🎙 فایل ثبت شد: '+entry.id.slice(0,8)+'\nدر حال تبدیل گفتار به متن و تحلیل. برای هر فایل فقط یک درخواست پولی مجاز است.');
 if(ctx.hasExec)ctx.wait(processFile(ctx,entry,media));else await processFile(ctx,entry,media);
}
async function recent(ctx,rep){
 const data=await all(ctx.db,'SELECT id,status,salon_name,created_at,analysis FROM sales_call_reports WHERE marketer_id=? ORDER BY created_at DESC LIMIT 5',rep.marketer_id);
 await ctx.say(data.length?'📋 آخرین تماس‌ها:\n'+data.map(x=>x.id.slice(0,8)+' | '+(x.salon_name||'بدون نام')+' | '+x.status).join('\n'):'هنوز فایلی ثبت نشده است.');
}
async function daily(ctx,rep){
 const d=await all(ctx.db,'SELECT status,COUNT(*) n,COALESCE(SUM(duration_seconds),0) secs FROM sales_call_reports WHERE marketer_id=? AND created_at>=? GROUP BY status',rep.marketer_id,Date.now()-86400000);
 const fstats=await followupStats(ctx.db,rep.marketer_id);
 const analyzed=await all(ctx.db,"SELECT analysis FROM sales_call_reports WHERE marketer_id=? AND status='success' AND created_at>=?",rep.marketer_id,Date.now()-86400000);
 const scores={warm:0,follow:0,demo:0},problems=new Map();
 for(const row of analyzed){let t={};try{t=JSON.parse(row.analysis||'{}')}catch{}if(t.status==='گرم')scores.warm++;if(t.status==='پیگیری')scores.follow++;if(t.demo_requested)scores.demo++;for(const ob of t.objections||[]){const key=crop(ob,90);problems.set(key,(problems.get(key)||0)+1)}}
 const common=[...problems.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,v])=>k+' ('+fa(v)+')').join('، ');
 await ctx.say('📊 آمار ۲۴ ساعت اخیر\nفایل‌های ارسال‌شده: '+fa(d.reduce((n,x)=>n+x.n,0))+'\nتحلیل کامل: '+fa(d.find(x=>x.status==='success')?.n||0)+'\nمدت فایل‌ها: '+fa(Math.round(d.reduce((n,x)=>n+x.secs,0)/60))+' دقیقه\nمشتری گرم: '+fa(scores.warm)+'\nنیازمند پیگیری: '+fa(scores.follow)+'\nدرخواست دمو: '+fa(scores.demo)+(common?'\nاعتراض‌های پرتکرار: '+common:'')+'\n\n📅 پیگیری‌های باز: '+fa(fstats.total)+' | معوق: '+fa(fstats.overdue)+' | ۲۴ ساعت آینده: '+fa(fstats.next_day)+'\n\nتوجه: این آمار تعداد شماره‌گیری واقعی و تماس بی‌پاسخ نیست.');
}
async function transcript(ctx,rep,id){
 must(/^[a-f0-9]{8}$/.test(id),'شناسه گزارش معتبر نیست');
 const x=await one(ctx.db,'SELECT transcript,status,salon_name FROM sales_call_reports WHERE marketer_id=? AND substr(id,1,8)=?',rep.marketer_id,id);
 must(x,'گزارش پیدا نشد',404);
 if(x.status!=='success'){await ctx.say('این گزارش متن کامل ندارد. وضعیت: '+x.status);return}
 for(let i=0;i<Math.min(x.transcript.length,45000);i+=3500)await ctx.say((i?'ادامه:\n':'📝 '+(x.salon_name||'مکالمه')+'\n')+x.transcript.slice(i,i+3500));
}
export async function salesVoiceMessage(ctx,m,textIn){
 if(ctx.p!=='telegram')return false;
 const match=/^\/start(?:@\w+)?\s+v_([a-f0-9]{24})$/i.exec(textIn);
 if(match){await pair(ctx,match[1]);return true}
 const rep=await one(ctx.db,'SELECT l.marketer_id,m.name FROM sales_call_bot_links l JOIN marketers m ON m.id=l.marketer_id WHERE l.chat_id=? AND m.active=1',ctx.chat);
 if(!rep)return false;
 if(ctx.hasExec)ctx.wait(maintainSalesCalls(ctx.db).catch(()=>{}));
 if(textIn==='/start'||textIn==='/help'){await ctx.say('🏬 مرکز فروش آینه\n/academy آموزش و آزمون صوتی\nاز دکمه دریافت شماره، مخاطب را انتخاب کن؛ کارت مخاطب برای تماس می‌آید. بعد فایل صوتی و گزارش کوتاه را ثبت کن.\n/next دریافت شماره\n/followups فهرست پیگیری‌ها\n/history تاریخچه پرونده فعلی\n/calls گزارش‌های اخیر\n/daily آمار امروز\n/transcript شناسه نمایش متن کامل\n\nقبل از ضبط، مشتری را مطلع کن.\n\nبرای مدیریت کامل فروش /menu را بزن.',{reply_markup:keyboard(false)});return true}
 if(await academyMessage(ctx,m,textIn,rep.marketer_id))return true;
 if(await salesBotMessage(ctx,m,textIn,{id:rep.marketer_id,name:rep.name}))return true;
 if(textIn==='/next'){const gate=await academyGate(ctx.db,rep.marketer_id);if(gate.required&&!gate.passed){await ctx.say('🔒 قبل از شروع تماس باید آکادمی فروش را کامل با نمره حداقل ۷۰ بگذرانی.');await academyStart(ctx,rep.marketer_id);return true}await receiveNext(ctx,rep.marketer_id);return true}
 if(textIn==='/followups'){await showFollowupQueue(ctx,rep.marketer_id);return true}
 if(textIn==='/history'){await showCurrentHistory(ctx,rep.marketer_id);return true}
 if(textIn==='/calls'){await recent(ctx,rep);return true}
 if(textIn==='/daily'){await daily(ctx,rep);return true}
 if(textIn.startsWith('/transcript')){await transcript(ctx,rep,textIn.split(/\s+/)[1]||'');return true}
 if(audioOf(m)){await receive(ctx,m,rep);return true}
 if(textIn&&!textIn.startsWith('/')&&await handleFollowupText(ctx,rep,textIn))return true;
 if(textIn&&!textIn.startsWith('/')&&await saveLeadNote(ctx,rep,textIn))return true;
 await ctx.say('برای شروع «دریافت شماره» را بزن. بعد از تماس، فایل صوتی و گزارش دستی را بفرست.',{reply_markup:keyboard(false)});
 return true;
}
export async function ownerSalesReport(ctx){
 const followups=await followupStats(ctx.db);
 const data=await all(ctx.db,"SELECT m.name marketer,COUNT(c.id) n,SUM(CASE WHEN c.status='success' THEN 1 ELSE 0 END) completed FROM marketers m LEFT JOIN sales_call_reports c ON c.marketer_id=m.id AND c.created_at>=? WHERE m.active=1 GROUP BY m.id ORDER BY n DESC LIMIT 15",Date.now()-86400000);
 await ctx.say('📊 فروش تلفنی — ۲۴ ساعت اخیر\n'+data.map(x=>x.marketer+': '+fa(x.n)+' فایل، '+fa(x.completed)+' تحلیل').join('\n')+'\n\n📅 پیگیری‌های باز: '+fa(followups.total)+' | معوق: '+fa(followups.overdue)+' | فردا: '+fa(followups.next_day)+'\n\nآمار فایل‌های ارسال‌شده است؛ نه کل تماس‌ها.');
}
export async function salesAudioFile(req,env,opaque){
 must(req.method==='GET'&&/^[a-f0-9]{64}$/.test(opaque),'فایل وجود ندارد',404);
 must(env.KV,'فضای صوتی در دسترس نیست',503);
 const o=await env.KV.getWithMetadata('sales-call-temp:'+opaque,{type:'arrayBuffer'});
 must(o.value,'لینک فایل صوتی منقضی شده است',404);
 return new Response(o.value,{headers:{'Content-Type':o.metadata?.mime||'audio/mpeg','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'}});
}
export async function maintainSalesCalls(db,now=Date.now()){
 // Never silently re-submit tasks whose provider outcome is uncertain; preserve evidence.
 await run(db,"UPDATE sales_call_reports SET status='uncertain',error_code='stale_processing',finished_at=? WHERE status IN ('received','submitted') AND created_at<?",now,now-20*60000);
 await run(db,'DELETE FROM sales_call_reports WHERE created_at<?',now-30*86400000);
}
export const adminCalls=(db,limit=60)=>all(db,'SELECT c.id,c.created_at,c.status,c.salon_name,c.duration_seconds,c.transcript,c.analysis,c.error_code,c.credits_consumed,m.name marketer,l.phone,l.contact_name,l.city,l.short_report,l.last_outcome FROM sales_call_reports c JOIN marketers m ON m.id=c.marketer_id LEFT JOIN sales_phone_leads l ON l.id=c.phone_lead_id ORDER BY c.created_at DESC LIMIT ?',Math.min(100,limit));
export const repCalls=(db,rep)=>all(db,'SELECT c.id,c.created_at,c.status,c.salon_name,c.duration_seconds,c.analysis,c.error_code,l.phone,l.contact_name,l.city,l.short_report,l.last_outcome FROM sales_call_reports c LEFT JOIN sales_phone_leads l ON l.id=c.phone_lead_id WHERE c.marketer_id=? ORDER BY c.created_at DESC LIMIT 40',rep.id);
