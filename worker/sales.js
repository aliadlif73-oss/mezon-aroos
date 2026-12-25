// Independent field-sales workspace. No administrator cookie or owner endpoints are used here.
import {Problem,must,uid,token,hash,text,digits,safeLink,limited} from './domain.js';
import {same} from './auth.js';
import {owner} from './server.js';
import {putImage,maxUpload} from './storage.js';
import {creditsOf} from './credits.js';
import {newLinkCode,call} from './telegram.js';
import {salonPayments,submitPayment,resendPayment,saveRemoteSetup,remoteSetup} from './sales-checkout.js';
import {normalizeDressSizes} from './dress-sizes.js';
import {normalizeDressPhoto} from './dress-background.js';
import {makeSalesVoiceLink,voiceLinkState,adminCalls,repCalls} from './sales-call-ai.js';
import {importPhoneLeads,adminLeadList,leadCounts,canonicalPhone} from './sales-leads.js';
import {followupStats,leadHistory} from './sales-followups.js';
import {saveChapter,setChapterAudio,adminChapters,adminAcademyReport,academyGate,draftChapterQuestions} from './sales-academy.js';
import {mp4DurationSeconds} from './audio-duration.js';
import {PLAN_MONTHS,addPlanMonths,subscriptionState,trialState} from './subscriptions.js';

const enc=new TextEncoder();
const J=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const exec=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const many=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const clean=(v,n)=>text(String(v??''),n);
const allowedStages=['new','visited','demo','negotiation','won','lost'];
const DEFAULT_PLANS={
 campaign:'بلک فرایدی',campaign_end:Date.parse('2026-11-24T20:29:59Z'),
 plans:[
  {id:'one',name:'پلن ۱ ماهه',base:25000000,promo:15000000,gift:20,features:['دسترسی به آینه','صفحه اختصاصی مزون','ثبت و مدیریت مدل‌های لباس','پرو مجازی روی عکس مشتری','پشتیبانی آنلاین','آموزش اولیه']},
  {id:'three',name:'پلن ۳ ماهه',base:60000000,promo:30000000,gift:100,features:['تمام امکانات پلن ۱ ماهه','پشتیبانی سه‌ماهه','مدیریت نمونه‌کار و سایزبندی','آموزش راه‌اندازی']},
  {id:'six',name:'پلن ۶ ماهه',base:80000000,promo:40000000,gift:200,features:['تمام امکانات پلن ۳ ماهه','پشتیبانی اولویت‌دار','گزارش استفاده ماهانه','امکان شخصی‌سازی برند مزون','آموزش تکمیلی تیم مزون']}
 ]
};
async function priceConfig(db){
 const row=await first(db,'SELECT value FROM app_settings WHERE key=?','sales_plans');
 return row?parse(row.value):DEFAULT_PLANS;
}
function displayPricing(data){
 const now=Date.now(),campaignActive=Boolean(data.campaign)&&Number(data.campaign_end)>now;
 return {campaign:campaignActive?data.campaign:'',campaign_end:campaignActive?data.campaign_end:null,plans:data.plans.map(p=>({...p,features:['three','six'].includes(p.id)&&!(p.features||[]).some(x=>String(x).includes('طراحی ترکیبی'))?[...(p.features||[]),'طراحی ترکیبی لباس عروس (لباس انتخابی من)']:p.features,price:campaignActive&&p.promo!==null?p.promo:p.base,discount_active:campaignActive&&p.promo!==null}))};
}
function validatePricing(b){
 must(b&&Array.isArray(b.plans)&&b.plans.length===3,'سه پلن قیمت‌گذاری لازم است');
 const ids=['one','three','six'],plans=b.plans.map((p,i)=>{
  must(p.id===ids[i],'شناسه و ترتیب پلن نادرست است');
  const name=clean(p.name,65);
  const base=Number(p.base),promo=p.promo===null||p.promo===''?null:Number(p.promo);
  const gift=p.gift===null||p.gift===''?null:Number(p.gift);
  must(name.length>=3&&Number.isInteger(base)&&base>0&&base<=1000000000,'قیمت پایه معتبر نیست');
  must(promo===null||(Number.isInteger(promo)&&promo>0&&promo<=base),'قیمت کمپین معتبر نیست');
  must(gift===null||(Number.isInteger(gift)&&gift>=0&&gift<=100000),'تعداد عکس هدیه معتبر نیست');
  must(Array.isArray(p.features)&&p.features.length>0&&p.features.length<=12,'حداقل یک و حداکثر ۱۲ ویژگی برای هر پلن');
  const features=p.features.map(f=>clean(f,110)).filter(Boolean);
  must(features.length>0,'ویژگی پلن خالی است');
  return {id:p.id,name,base,promo,gift,features};
 });
 const campaign=clean(b.campaign||'',60);
 const end=b.campaign_end===null||b.campaign_end===''?null:Number(b.campaign_end);
 must(end===null||(Number.isInteger(end)&&end>0&&end<4102444800000),'زمان پایان کمپین معتبر نیست');
 return {campaign,campaign_end:end,plans};
}
const salt=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const bytes=h=>new Uint8Array(h.match(/../g).map(x=>parseInt(x,16)));
async function passHash(password,s){
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 const buf=await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(s),iterations:100000,hash:'SHA-256'},key,256);
 return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
}
const secure=u=>u.protocol==='https:';
const salesCookie=(raw,u)=>'ayneh_sales='+raw+'; HttpOnly; SameSite=Strict; Path=/api/sales; Max-Age=43200'+(secure(u)?'; Secure':'');
const clearCookie=u=>'ayneh_sales=; HttpOnly; SameSite=Strict; Path=/api/sales; Max-Age=0'+(secure(u)?'; Secure':'');
const ip=req=>req.headers.get('cf-connecting-ip')||req.headers.get('x-real-ip')||(req.headers.get('x-forwarded-for')||'').split(',')[0].trim()||'unknown';
async function actor(req,env){
 const raw=(req.headers.get('cookie')||'').match(/(?:^|;\s*)ayneh_sales=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(!raw)return null;
 return first(env.DB,'SELECT m.id,m.name,m.username FROM marketer_sessions s JOIN marketers m ON m.id=s.marketer_id WHERE s.token_hash=? AND s.expires_at>? AND m.active=1',await hash(raw),Date.now());
}
const requireActor=async(req,env)=>{const a=await actor(req,env);must(a,'برای ادامه وارد پنل بازاریاب شوید',401);return a};
const validSlug=v=>{
 const x=String(v||'').trim().toLowerCase().replace(/[\s_]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'');
 must(/^[a-z][a-z0-9-]{2,45}$/.test(x),'شناسه انگلیسی صفحه باید ۳ تا ۴۶ نویسه و با حرف شروع شود');
 must(x!=='demo','شناسه صفحه رزرو شده است');
 return x;
};
function normalizePhone(v){
 const x=digits(String(v||'')).replace(/[\s()-]/g,'');
 must(!x||/^\+?\d{7,15}$/.test(x),'شماره تماس معتبر نیست');
 return x;
}
const publicFields=['bio','address','hours','manager','city','phone'];
const linkFields=['instagram','website','telegram','map'];
function updatedProfile(old,input){
 const next={...old};
 if(!input||typeof input!=='object'||Array.isArray(input))return next;
 for(const k of publicFields)if(Object.hasOwn(input,k))next[k]=k==='phone'?normalizePhone(input[k]):clean(input[k],k==='bio'?800:250);
 for(const k of linkFields)if(Object.hasOwn(input,k))next[k]=safeLink(String(input[k]||''));
 return next;
}
const parse=s=>{try{return JSON.parse(s||'{}')}catch{return {}}};
async function ownSalon(db,rep,slug){
 const row=await first(db,'SELECT s.*,ms.stage,ms.bot_link_approved,ms.contact_name,ms.contact_phone,ms.note,ms.next_followup_at,ms.updated_at AS sales_updated_at FROM marketer_salons ms JOIN salons s ON s.id=ms.salon_id WHERE ms.marketer_id=? AND s.slug=?',rep.id,slug);
 must(row,'این مزون در فهرست شما نیست',404);
 return row;
}
const showSalon=s=>({id:s.id,slug:s.slug,name:s.name,profile:parse(s.profile),stage:s.stage,approved:!!s.approved,bot_link_approved:!!s.bot_link_approved,trial:trialState(parse(s.settings)),contact_name:s.contact_name,contact_phone:s.contact_phone,note:s.note,next_followup_at:s.next_followup_at,updated_at:s.sales_updated_at,created_at:s.created_at,telegram:!!s.telegram_chat_id,bale:!!s.bale_chat_id});
const links=(env,slug)=>(env.APP_ORIGIN||'https://ayneh-mezon.site')+'/s/'+slug;

export async function salesApi(req,env){
 must(env.DB,'پایگاه داده هنوز آماده نیست',503);
 const db=env.DB,u=new URL(req.url),p=u.pathname,post=req.method==='POST';
 must(req.method==='GET'||post,'متد مجاز نیست',405);
 if(post){
  must(req.headers.get('origin')===u.origin,'نشانی درخواست مجاز نیست',403);
  must(Number(req.headers.get('content-length')||0)<(p==='/api/sales/admin/academy/audio'?22000000:6000000),'فایل یا درخواست بزرگ‌تر از حد مجاز است',413);
 }
 const body=async()=>req.json().catch(()=>({}));
 if(p==='/api/sales/admin/academy/audio'&&post){
  await owner(req,env);
  must(env.TELEGRAM_BOT_TOKEN,'ربات تلگرام پیکربندی نشده',503);
  const type=req.headers.get('content-type')||'';
  must(type.includes('multipart/form-data'),'فایل صوتی را با فرم ارسال کنید',415);
  const f=await req.formData(),chapterNo=Number(f.get('chapter_no')),audio=f.get('audio');
  must(Number.isInteger(chapterNo)&&chapterNo>=1&&chapterNo<=30,'شماره فصل معتبر نیست',400);
  must(audio instanceof File&&audio.size>=1024&&audio.size<=20000000,'فایل صوتی معتبر با حجم حداکثر ۲۰ مگابایت انتخاب کن',413);
  const mime=String(audio.type||'').toLowerCase().split(';')[0],filename=String(audio.name||'').toLowerCase();
  must(['audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/m4a','audio/ogg','audio/wav','audio/x-wav','application/octet-stream'].includes(mime)&&/\.(mp3|m4a|ogg|wav)$/.test(filename),'فقط صوت MP3، M4A، OGG یا WAV مجاز است',415);
  must(await first(db,'SELECT chapter_no FROM sales_academy_chapters WHERE chapter_no=?',chapterNo),'ابتدا فصل را از روی منبع واقعی ثبت کن',404);
  const chat=await first(db,"SELECT chat_id FROM owner_chats WHERE platform='telegram' ORDER BY created_at DESC LIMIT 1");
  must(chat?.chat_id,'ابتدا تلگرام مدیر را از بخش هشدار و ربات در ادمین آینه به ربات متصل کن',409);
  // Telegram does not reliably extract M4A durations; inspect original MP4 metadata.
  // An authenticated owner's browser-probed duration is a last-resort fallback only.
  let fileDuration=null;
  if(filename.endsWith('.m4a'))fileDuration=mp4DurationSeconds(await audio.arrayBuffer());
  const supplied=Number(f.get('duration_seconds'));
  const browserDuration=Number.isFinite(supplied)&&supplied>=30&&supplied<=3600?Math.ceil(supplied):null;
  const knownDuration=fileDuration||browserDuration;
  if(knownDuration!==null)must(knownDuration>=30&&knownDuration<=3600,'مدت فایل باید بین ۳۰ ثانیه و یک ساعت باشد',400);
  const form=new FormData();form.append('chat_id',chat.chat_id);form.append('caption','فایل آموزشی فصل '+chapterNo+' آکادمی فروش آینه — بارگذاری توسط ادمین');
  if(knownDuration)form.append('duration',String(knownDuration));
  form.append('audio',audio,filename);
  const response=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendAudio',{method:'POST',body:form,signal:AbortSignal.timeout(90000)});
  const result=await response.json().catch(()=>({}));
  must(response.ok&&result.ok&&result.result?.audio?.file_id,'ارسال فایل به تلگرام موفق نبود: '+String(result.description||response.status).slice(0,120),502);
  const telegramDuration=Number(result.result.audio.duration);
  const duration=(Number.isInteger(telegramDuration)&&telegramDuration>=30&&telegramDuration<=3600)?telegramDuration:knownDuration;
  must(Number.isInteger(duration)&&duration>=30&&duration<=3600,'تلگرام مدت فایل را گزارش نکرد و مدت صوت از خود فایل هم قابل تشخیص نبود؛ لطفاً نسخه MP3 را بارگذاری کن',422);
  return J({...await setChapterAudio(db,chapterNo,result.result.audio.file_id,duration,true),duration_seconds:duration,duration_source:telegramDuration>=30&&telegramDuration<=3600?'telegram':fileDuration?'file_metadata':'browser_metadata'});
 }
 if(p==='/api/sales/admin/academy/chapters'&&req.method==='GET'){await owner(req,env);return J({chapters:await adminChapters(db)});}
 if(p==='/api/sales/admin/academy/draft-questions'&&post){await owner(req,env);return J(await draftChapterQuestions(env,await body()));}
 if(p==='/api/sales/admin/academy/chapter'&&post){await owner(req,env);return J(await saveChapter(db,await body()));}
 if(p==='/api/sales/admin/academy/report'&&req.method==='GET'){await owner(req,env);return J(await adminAcademyReport(db));}
 if(p==='/api/sales/admin/academy/release-uncertain'&&post){await owner(req,env);const b=await body(),id=String(b.answer_id||'');must(/^[a-f0-9-]{36}$/.test(id),'شناسه ارزیابی نامعتبر است',400);const row=await first(db,'SELECT id,status FROM sales_academy_answers WHERE id=?',id);must(row&&row.status==='uncertain','فقط پاسخ‌های نامشخص پس از بررسی دستی قابل آزادسازی‌اند',409);const changed=await exec(db,"UPDATE sales_academy_answers SET status='failed',error_code='owner_released_after_provider_check',finished_at=? WHERE id=? AND status='uncertain'",Date.now(),id);return J({ok:!!changed.meta?.changes,answer_id:id,note:'مدیر پس از بررسی دستی نتیجه نامشخص KIE را آزاد کرد؛ بازاریاب می‌تواند وویس جدید ارسال کند.'});}

 if(p==='/api/sales/admin/payments'&&req.method==='GET'){
  await owner(req,env);
  return J({payments:await many(db,"SELECT p.id,p.plan_name,p.expected_amount,p.reported_amount,p.payment_ref,p.status,p.requested_at,p.handled_at,s.name salon,m.name marketer FROM sales_payment_requests p JOIN salons s ON s.id=p.salon_id JOIN marketers m ON m.id=p.marketer_id ORDER BY p.requested_at DESC LIMIT 100")});
 }
 if(p==='/api/sales/admin/phone-leads/history'&&req.method==='GET'){await owner(req,env);return J(await leadHistory(db,String(u.searchParams.get('id')||'')));}
 if(p==='/api/sales/admin/phone-leads'&&req.method==='GET'){await owner(req,env);return J({leads:await adminLeadList(db),counts:await leadCounts(db),followups:await followupStats(db),marketers:await many(db,'SELECT id,name,username FROM marketers WHERE active=1 ORDER BY name')});}
 if(p==='/api/sales/admin/phone-leads/import'&&post){await owner(req,env);const b=await body();return J(await importPhoneLeads(db,String(b.marketer_id||''),b.leads));}
 if(p==='/api/sales/admin/calls'&&req.method==='GET'){await owner(req,env);return J({calls:await adminCalls(db,60)});}
 if(p==='/api/sales/admin'&&req.method==='GET'){
  await owner(req,env);
  return J({users:await many(db,'SELECT m.id,m.name,m.username,m.active,m.created_at,m.updated_at,m.initial_credits,(SELECT CASE WHEN l.chat_id IS NULL THEN 0 ELSE 1 END FROM sales_call_bot_links l WHERE l.marketer_id=m.id) AS telegram_connected,COUNT(ms.salon_id) AS salons, SUM(CASE WHEN ms.stage=\'won\' THEN 1 ELSE 0 END) AS won, SUM(CASE WHEN ms.stage=\'demo\' THEN 1 ELSE 0 END) AS demos, SUM(CASE WHEN ms.stage=\'negotiation\' THEN 1 ELSE 0 END) AS negotiating FROM marketers m LEFT JOIN marketer_salons ms ON ms.marketer_id=m.id GROUP BY m.id ORDER BY m.created_at DESC')});
 }
 if(p==='/api/sales/admin/create'&&post){
  await owner(req,env);
  const b=await body(),username=String(b.username||'').trim().toLowerCase(),name=clean(b.name,80);
  must(name.length>=2,'نام بازاریاب را بنویسید');
  must(/^[a-z][a-z0-9._-]{3,39}$/.test(username),'نام کاربری باید انگلیسی و حداقل ۴ نویسه باشد');
  must(!await first(db,'SELECT 1 FROM marketers WHERE username=?',username),'این نام کاربری تکراری است',409);
  const password=String(b.password||'')||token().slice(0,20);
  must(password.length>=12&&password.length<=128,'رمز حداقل ۱۲ نویسه است');
  const id=uid(),s=salt(),now=Date.now();
  await exec(db,'INSERT INTO marketers(id,name,username,password_salt,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)',id,name,username,s,await passHash(password,s),now,now);
  return J({ok:true,id,username,password,initial_credits:10}); // Shown only once after creation, never persisted as plaintext.
 }
 if(p==='/api/sales/admin/telegram-link'&&post){
  await owner(req,env);
  const b=await body(),id=String(b.id||'');
  must(/^[a-f0-9-]{36}$/.test(id),'شناسه بازاریاب معتبر نیست',400);
  const rep=await first(db,'SELECT id,name,username FROM marketers WHERE id=? AND active=1',id);
  must(rep,'بازاریاب فعال یافت نشد',404);
  const result=await makeSalesVoiceLink(db,rep,env);
  return J({...result,marketer_name:rep.name,username:rep.username});
 }
 if(p==='/api/sales/admin/credits'&&post){
  await owner(req,env);
  const b=await body(),id=String(b.id||''),credits=Number(b.initial_credits);
  must(Number.isInteger(credits)&&credits>=1&&credits<=500,'اعتبار اولیه باید بین ۱ تا ۵۰۰ تصویر باشد');
  const exists=await first(db,'SELECT id FROM marketers WHERE id=?',id);
  must(exists,'بازاریاب پیدا نشد',404);
  await exec(db,'UPDATE marketers SET initial_credits=?,updated_at=? WHERE id=?',credits,Date.now(),id);
  return J({ok:true,initial_credits:credits});
 }
 if(p==='/api/sales/admin/pending-bots'&&req.method==='GET'){
  await owner(req,env);
  return J({salons:await many(db,"SELECT s.slug,s.name,s.approved,s.telegram_chat_id IS NOT NULL AS telegram,s.bale_chat_id IS NOT NULL AS bale,ms.bot_link_approved,m.name AS marketer FROM marketer_salons ms JOIN salons s ON s.id=ms.salon_id JOIN marketers m ON m.id=ms.marketer_id ORDER BY ms.bot_link_approved ASC,ms.created_at DESC LIMIT 300")});
 }
 if(p==='/api/sales/admin/bot-approve'&&post){
  await owner(req,env);
  const b=await body(),slug=String(b.slug||''),approved=b.approved===true?1:0;
  const row=await first(db,'SELECT ms.salon_id FROM marketer_salons ms JOIN salons s ON s.id=ms.salon_id WHERE s.slug=?',slug);
  must(row,'مزون بازاریابی پیدا نشد',404);
  await exec(db,'UPDATE marketer_salons SET bot_link_approved=?,updated_at=? WHERE salon_id=?',approved,Date.now(),row.salon_id);
  return J({ok:true,approved:!!approved});
 }
 if(p==='/api/sales/admin/pricing'){
  await owner(req,env);
  if(req.method==='GET')return J({pricing:await priceConfig(db)});
  const cfg=validatePricing(await body());
  await exec(db,'INSERT INTO app_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at','sales_plans',JSON.stringify(cfg),Date.now());
  return J({ok:true,pricing:cfg});
 }
 if(p==='/api/sales/admin/subscription'&&post){
  await owner(req,env);
  const b=await body(),slug=validSlug(b.slug),planId=String(b.plan_id||''),months=PLAN_MONTHS[planId];
  must(months,'پلن انتخاب‌شده معتبر نیست',400);
  // Explicit platform-admin action, not a sales-stage update or a payment claim.
  const salon=await first(db,'SELECT id,slug,settings,credit_limit,approved FROM salons WHERE slug=?',slug);
  must(salon,'مزون موردنظر پیدا نشد',404);
  must(salon.approved===1,'برای این مزون ابتدا باید تأیید فعالیت انجام شود',403);
  const settings=parse(salon.settings),current=subscriptionState(settings);
  must(!current.active,'اشتراک این مزون هنوز فعال است؛ تمدید یا تغییر پلن نیازمند تسویه و فرآیند مستقل است',409);
  const options=displayPricing(await priceConfig(db)).plans;
  const plan=options.find(p=>p.id===planId);
  must(plan,'پلن در تعرفه فروش وجود ندارد',409);
  const gift=Number(plan.gift);
  must(Number.isSafeInteger(gift)&&gift>=0,'اعتبار هدیه این پلن در ادمین تعرفه‌ها تعیین نشده است',409);
  const now=Date.now(),subscription={id:uid(),status:'active',plan_id:planId,starts_at:now,expires_at:addPlanMonths(now,months),images_granted:gift,price_paid:plan.price,plan_name:plan.name};
  const before=Number(salon.credit_limit)||0,used=(await creditsOf(db,salon)).used,newLimit=used+gift,nextSettings=JSON.stringify({...settings,sales_trial:null,subscription,generation_enabled:true});
  // Compare-and-swap prevents two simultaneous admin requests from granting credit twice.
  // The audit row is inserted only if this exact subscription version won the update.
  const tx=await db.batch([
   db.prepare('UPDATE salons SET settings=?,credit_limit=? WHERE id=? AND settings=?').bind(nextSettings,newLimit,salon.id,salon.settings),
   db.prepare('INSERT INTO credit_ledger(id,salon_id,amount,method,ref,by_who,limit_after,created_at) SELECT ?,?,?,?,?,?,?,? FROM salons WHERE id=? AND settings=?').bind(uid(),salon.id,newLimit-before,'subscription',subscription.id,'platform-admin',newLimit,now,salon.id,nextSettings)
  ]);
  must(tx[0]?.meta?.changes===1&&tx[1]?.meta?.changes===1,'اشتراک همزمان تغییر کرده است؛ صفحه را تازه کنید و اعتبار را بررسی کنید',409);
  await exec(db,'UPDATE marketer_salons SET bot_link_approved=1,updated_at=? WHERE salon_id=?',Date.now(),salon.id);
  return J({ok:true,slug,subscription,credit_limit:newLimit});
 }
 if(p==='/api/sales/admin/status'&&post){
  await owner(req,env);const b=await body();
  const active=b.active===true?1:0,who=await first(db,'SELECT id FROM marketers WHERE id=?',String(b.id||''));
  must(who,'بازاریاب پیدا نشد',404);
  await exec(db,'UPDATE marketers SET active=?,updated_at=? WHERE id=?',active,Date.now(),who.id);
  if(!active)await exec(db,'DELETE FROM marketer_sessions WHERE marketer_id=?',who.id);
  return J({ok:true});
 }
 if(p==='/api/sales/admin/reset'&&post){
  await owner(req,env);const b=await body(),id=String(b.id||'');
  must(await first(db,'SELECT 1 FROM marketers WHERE id=?',id),'بازاریاب پیدا نشد',404);
  const password=String(b.password||'')||token().slice(0,20);
  must(password.length>=12&&password.length<=128,'رمز حداقل ۱۲ نویسه است');
  const s=salt();
  await exec(db,'UPDATE marketers SET password_salt=?,password_hash=?,updated_at=? WHERE id=?',s,await passHash(password,s),Date.now(),id);
  await exec(db,'DELETE FROM marketer_sessions WHERE marketer_id=?',id);
  return J({ok:true,password}); // One-time display only.
 }
 if(p==='/api/sales/login'&&post){
  const b=await body(),username=String(b.username||'').toLowerCase().trim(),password=String(b.password||'');
  must(username.length<=40&&password.length<=128,'ورودی ورود معتبر نیست',400);
  // Shared office/cellular IPs should not lock everyone out after a few mistakes.
  await limited(db,'sales:login:ip:'+ip(req),100,'تلاش ورود بیش از حد مجاز است');
  await limited(db,'sales:login:user:'+ip(req)+':'+username,15,'برای این حساب تلاش‌های ناموفق زیادی ثبت شده است');
  const user=await first(db,'SELECT * FROM marketers WHERE username=? AND active=1',username);
  // Uniform-looking error for inactive, unknown and incorrect passwords.
  const dummy='0'.repeat(32),candidate=await passHash(password,(user?.password_salt)||dummy);
  must(user&&same(candidate,user.password_hash),'نام کاربری یا رمز عبور درست نیست',401);
  const raw=token(),now=Date.now();
  await exec(db,'INSERT INTO marketer_sessions(token_hash,marketer_id,expires_at,created_at) VALUES(?,?,?,?)',await hash(raw),user.id,now+43200000,now);
  return J({ok:true},200,{'Set-Cookie':salesCookie(raw,u)});
 }
 if(p==='/api/sales/logout'&&post){
  const raw=(req.headers.get('cookie')||'').match(/(?:^|;\s*)ayneh_sales=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(raw)await exec(db,'DELETE FROM marketer_sessions WHERE token_hash=?',await hash(raw));
  return J({ok:true},200,{'Set-Cookie':clearCookie(u)});
 }
 if(p==='/api/sales/me'&&req.method==='GET'){
  const rep=await actor(req,env);
  return J({loggedIn:!!rep,rep:rep||null});
 }
 const rep=await requireActor(req,env);
 if(p==='/api/sales/voice-link'&&post){return J(await makeSalesVoiceLink(db,rep,env));}
 if(p==='/api/sales/voice-status'&&req.method==='GET'){return J(await voiceLinkState(db,rep));}
 if(p==='/api/sales/academy/status'&&req.method==='GET'){const a=await academyGate(db,rep.id);return J({required:a.required,passed:a.passed,completed:a.completed,total:a.total,current_chapter:a.chapter?{number:a.chapter.chapter_no,title:a.chapter.title}:null});}
 if(p==='/api/sales/leads/history'&&req.method==='GET'){return J(await leadHistory(db,String(u.searchParams.get('id')||''),rep.id));}
 if(p==='/api/sales/leads/list'&&req.method==='GET'){
  return J({leads:await many(db,"SELECT id,salon_name,contact_name,phone,status,sales_stage,last_outcome,short_report,next_followup_at,followup_reason,created_at,updated_at FROM sales_phone_leads WHERE assigned_marketer_id=? ORDER BY CASE WHEN status IN ('active','awaiting_outcome') THEN 0 WHEN status='followup' THEN 1 ELSE 2 END,updated_at DESC LIMIT 100",rep.id)});
 }
 if(p==='/api/sales/leads/stats'&&req.method==='GET'){return J({counts:await leadCounts(db,rep.id),followups:await followupStats(db,rep.id)});}
 if(p==='/api/sales/calls'&&req.method==='GET'){return J({calls:await repCalls(db,rep)});}
 if(p==='/api/sales/pricing'&&req.method==='GET'){
  return J(displayPricing(await priceConfig(db)));
 }
 if(p==='/api/sales/dashboard'&&req.method==='GET'){
  const rows=await many(db,'SELECT ms.stage,COUNT(*) AS n FROM marketer_salons ms WHERE ms.marketer_id=? GROUP BY ms.stage',rep.id);
  const overdue=await first(db,"SELECT COUNT(*) AS n FROM marketer_salons WHERE marketer_id=? AND next_followup_at IS NOT NULL AND next_followup_at<? AND stage NOT IN ('won','lost')",rep.id,Date.now());
  return J({stages:Object.fromEntries(rows.map(r=>[r.stage,Number(r.n)])),followups:Number(overdue?.n||0)});
 }
 if(p==='/api/sales/salons'&&req.method==='GET'){
  const rows=await many(db,'SELECT s.id,s.slug,s.name,s.profile,s.approved,s.created_at,s.telegram_chat_id,s.bale_chat_id,ms.stage,ms.bot_link_approved,ms.contact_name,ms.contact_phone,ms.note,ms.next_followup_at,ms.updated_at AS sales_updated_at FROM marketer_salons ms JOIN salons s ON ms.salon_id=s.id WHERE ms.marketer_id=? ORDER BY ms.updated_at DESC LIMIT 200',rep.id);
  return J({salons:rows.map(showSalon)});
 }
 if(p==='/api/sales/salons/create'&&post){
  await limited(db,'sales:create:'+rep.id,100,'سقف ثبت امروز پر شده است',429);
  const b=await body(),slug=validSlug(b.slug),name=clean(b.name,100);
  must(name.length>=2,'نام مزون را وارد کنید');
  must(!await first(db,'SELECT 1 FROM salons WHERE slug=?',slug),'این شناسه قبلاً ثبت شده است',409);
  const id=uid(),now=Date.now(),profile=updatedProfile({},b.profile||{});
  // A new sales salon is created in setup-only mode. Trial starts on explicit action after setup.
  const contact=clean(b.contact_name||'',90),contactPhone=normalizePhone(b.contact_phone);
  const settings={generation_enabled:false,reference_verified:true,catalog:false,allow_own_dress:false,daily_limit:20,quota_per_line:4,sales_trial_pending:true};
  await db.batch([
   db.prepare("INSERT INTO salons(id,slug,owner_id,name,profile,settings,created_at,approved,credit_limit,manage_token) VALUES(?,?,?,?,?,?,?,1,0,NULL)").bind(id,slug,'sales:'+rep.id,name,JSON.stringify(profile),JSON.stringify(settings),now),
   db.prepare("INSERT INTO marketer_salons(salon_id,marketer_id,stage,contact_name,contact_phone,created_at,updated_at) VALUES(?,?, 'new',?,?,?,?)").bind(id,rep.id,contact,contactPhone,now,now)
  ]);
  if(contactPhone){
   let phone=null;try{phone=canonicalPhone(contactPhone)}catch{}
   if(phone)await exec(db,"UPDATE sales_phone_leads SET linked_salon_id=?,sales_stage='new',updated_at=? WHERE phone=? AND assigned_marketer_id=? AND linked_salon_id IS NULL",id,now,phone,rep.id);
  }
  return J({ok:true,slug,url:links(env,slug),status:'setup',credits:0,bot_link_approved:false});
 }
 const view=p.match(/^\/api\/sales\/salons\/(?!customers$)([a-z0-9-]{3,46})$/);
 if(view&&req.method==='GET'){
  const salon=await ownSalon(db,rep,view[1]);
  const portfolio=await many(db,'SELECT id,title,images,created_at,sizes FROM portfolio WHERE salon_id=? AND published=1 ORDER BY created_at DESC LIMIT 40',salon.id);
  // Operational engagement only: visitor identities and customer phones stay hidden.
  const since=Date.now()-30*86400000;
  const [v,g,l]=await Promise.all([
   first(db,"SELECT COUNT(DISTINCT visitor) AS n FROM events_log WHERE salon_id=? AND kind='view' AND created_at>=? AND visitor<>''",salon.id,since),
   first(db,"SELECT COUNT(*) AS n FROM generations WHERE salon_id=? AND state='success' AND created_at>=?",salon.id,since),
   first(db,"SELECT COUNT(*) AS n FROM leads WHERE salon_id=? AND created_at>=?",salon.id,since)
  ]);
  const pf=parse(salon.profile),needed=['logo','cover','address','phone','instagram','city'];
  const metrics={visitors:Number(v?.n||0),tryons:Number(g?.n||0),requests:Number(l?.n||0),dresses:portfolio.length,profile_done:needed.filter(k=>!!pf[k]).length,profile_total:needed.length};
  return J({salon:{...showSalon(salon),subscription:subscriptionState(parse(salon.settings))},portfolio,metrics,url:links(env,salon.slug),payments:await salonPayments(db,salon.id),setup:await remoteSetup(db,salon.id)});
 }
 if(p==='/api/sales/salons/customers'&&req.method==='GET'){
  const salon=await ownSalon(db,rep,String(u.searchParams.get('slug')||''));
  const offset=Math.min(10000,Math.max(0,Number(u.searchParams.get('offset'))||0));
  const q=String(u.searchParams.get('q')||'').trim().slice(0,80).replace(/[\\%_]/g,'');
  const filter=q?' AND (l.name LIKE ? OR l.phone LIKE ? OR l.look LIKE ?)':'';
  const args=q?[salon.id,'%'+q+'%','%'+q+'%','%'+q+'%']:[salon.id];
  const rows=await many(db,"SELECT l.id,l.name,l.phone,l.telegram,l.look,l.intent,l.note,l.visit_note,l.salon_status,l.status,l.created_at,t.name AS staff FROM leads l LEFT JOIN team t ON t.id=l.staff_id WHERE l.salon_id=?"+filter+' ORDER BY l.created_at DESC,l.id DESC LIMIT 51 OFFSET ?',...args,offset);
  return J({customers:rows.slice(0,50),more:rows.length>50,offset:offset+50,slug:salon.slug});
 }
 if(p==='/api/sales/salons/trial'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||'')),cfg=parse(salon.settings),pf=parse(salon.profile);
  must(!cfg.sales_trial&&!cfg.subscription&&cfg.sales_trial_pending===true,'این مزون قبلاً دوره آزمایشی یا اشتراک دریافت کرده است',409);
  must(pf.manager&&pf.phone&&pf.city&&pf.address,'قبل از شروع آزمایش، نام مدیر، تلفن، شهر و نشانی مزون را تکمیل کن',409);
  const clothes=await first(db,'SELECT COUNT(*) n FROM portfolio WHERE salon_id=? AND published=1',salon.id);
  must(Number(clothes?.n||0)>=1,'قبل از شروع آزمایش حداقل یک لباس واقعی مزون را ثبت کن',409);
  const now=Date.now(),next=JSON.stringify({...cfg,generation_enabled:true,sales_trial_pending:false,sales_trial:{started_at:now,expires_at:now+72*3600000,images_limit:20}});
  const tx=await db.batch([
   db.prepare('UPDATE salons SET settings=?,credit_limit=20 WHERE id=? AND settings=? AND credit_limit=0').bind(next,salon.id,salon.settings),
   db.prepare("INSERT INTO credit_ledger(id,salon_id,amount,method,ref,by_who,limit_after,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM salons WHERE id=? AND settings=?)").bind(uid(),salon.id,20,'sales-trial','72h-20',rep.username,20,now,salon.id,next),
   db.prepare('UPDATE marketer_salons SET bot_link_approved=1,updated_at=? WHERE salon_id=?').bind(now,salon.id)
  ]);
  must(tx[0]?.meta?.changes===1&&tx[1]?.meta?.changes===1,'آزمایش قبلاً شروع شده یا هم‌زمان تغییر کرده است',409);
  return J({ok:true,started_at:now,expires_at:now+72*3600000,images:20});
 }
 if(p==='/api/sales/salons/payment'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||''));
  const opts=displayPricing(await priceConfig(db)).plans,plan=opts.find(x=>x.id===b.plan_id);
  must(plan,'پلن فروش نامعتبر است',400);
  const receipt=await submitPayment(db,env,rep,salon,plan,b,call);
  return J(receipt);
 }
 if(p==='/api/sales/salons/payment/remind'&&post){
  await limited(db,'sale-payment-remind:'+rep.id,12,'تعداد یادآوری‌های پرداخت امروز به سقف رسیده است');
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||''));
  return J(await resendPayment(db,env,rep,salon,call));
 }
 if(p==='/api/sales/salons/setup'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||''));
  return J(await saveRemoteSetup(db,salon,b));
 }
 if(p==='/api/sales/salons/update'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||'')),name=b.name===undefined?salon.name:clean(b.name,100);
  must(name.length>=2,'نام مزون را بنویسید');
  const profile=updatedProfile(parse(salon.profile),b.profile);
  const stage=b.stage===undefined?salon.stage:String(b.stage);
  must(allowedStages.includes(stage),'وضعیت فروش معتبر نیست');
  must(stage!=='won'||subscriptionState(parse(salon.settings)).active,'فروش قطعی فقط پس از تأیید پرداخت و فعال‌شدن اشتراک قابل ثبت است',409);
  const contact=b.contact_name===undefined?salon.contact_name:clean(b.contact_name,90);
  const contactPhone=b.contact_phone===undefined?salon.contact_phone:normalizePhone(b.contact_phone);
  const note=b.note===undefined?salon.note:clean(b.note,2000);
  const next=b.next_followup_at===undefined?salon.next_followup_at:(b.next_followup_at===null||b.next_followup_at===''?null:Number(b.next_followup_at));
  must(next===null||(Number.isInteger(next)&&next>0&&next<4102444800000),'زمان پیگیری معتبر نیست');
  await db.batch([
   db.prepare('UPDATE salons SET name=?,profile=? WHERE id=?').bind(name,JSON.stringify(profile),salon.id),
   db.prepare('UPDATE marketer_salons SET stage=?,contact_name=?,contact_phone=?,note=?,next_followup_at=?,updated_at=? WHERE salon_id=? AND marketer_id=?').bind(stage,contact,contactPhone,note,next,Date.now(),salon.id,rep.id)
  ]);
  await exec(db,'UPDATE sales_phone_leads SET sales_stage=?,updated_at=? WHERE linked_salon_id=? AND assigned_marketer_id=?',stage,Date.now(),salon.id,rep.id);
  return J({ok:true});
 }
 if(p==='/api/sales/salons/upload'&&post){
  const slug=String(req.headers.get('x-salon-slug')||''),kind=String(req.headers.get('x-upload-kind')||'');
  const salon=await ownSalon(db,rep,slug);
  must(['logo','cover','portrait','portfolio'].includes(kind),'نوع تصویر نامعتبر است');
  const ab=await req.arrayBuffer(),bytes=new Uint8Array(ab);
  must(bytes.length<=maxUpload(env),'حجم عکس زیاد است',413);
  const id=await putImage(env,salon,null,kind==='portfolio'?await normalizeDressPhoto(env,bytes):bytes,kind==='portfolio'?'portfolio':'brand');
  if(kind!=='portfolio'){
   const profile={...parse(salon.profile),[kind]:id};
   await exec(db,'UPDATE salons SET profile=? WHERE id=?',JSON.stringify(profile),salon.id);
  }
  return J({ok:true,id,url:'/api/s/'+salon.slug+'/media/'+id});
 }
 if(p==='/api/sales/salons/portfolio'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||'')),ids=[...new Set((Array.isArray(b.media_ids)?b.media_ids:[]).map(String))].slice(0,4);
  must(ids.length>=1,'حداقل یک عکس لباس لازم است');
  for(const id of ids)must(await first(db,"SELECT 1 FROM media WHERE id=? AND salon_id=? AND kind='portfolio'",id,salon.id),'عکس متعلق به این مزون نیست',403);
  const title=clean(b.title,150);must(title.length>=2,'نام لباس را بنویسید');
  const id=uid();
  await exec(db,"INSERT INTO portfolio(id,salon_id,title,category,description,stylist,images,published,try_on,permission,created_at,staff_id,media_group,line,look,sizes) VALUES(?,?,?,?,?,?,?,1,1,1,?,NULL,NULL,'dress','',?)",
   id,salon.id,title,'','','',JSON.stringify(ids),Date.now(),JSON.stringify(normalizeDressSizes(b.sizes)));
  return J({ok:true,id});
 }
 if(p==='/api/sales/salons/bot-link'&&post){
  const b=await body(),salon=await ownSalon(db,rep,String(b.slug||''));
  must(salon.approved===1&&salon.bot_link_approved===1,'برای ساخت لینک ربات، تأیید ادمین آینه لازم است',403);
  must(!salon.telegram_chat_id&&!salon.bale_chat_id,'ربات این مزون از قبل وصل است؛ تغییر مدیر فقط با ادمین انجام می‌شود',403);
  return J(await newLinkCode(db,salon,env));
 }
 throw new Problem(404,'مسیر پیدا نشد');
}
