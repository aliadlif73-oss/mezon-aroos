// Salesperson-only Telegram workflow. All authenticated actions operate on their own records.
// No money is received by a salesperson; only an authenticated owner chat approves payment.
import {must,uid,digits,limited} from './domain.js';
import {call,newLinkCode} from './telegram.js';
import {putImage,maxUpload} from './storage.js';
import {normalizeDressPhoto} from './dress-background.js';
import {normalizeDressSizes} from './dress-sizes.js';
import {PLAN_MONTHS,subscriptionState,trialState} from './subscriptions.js';
import {creditsOf} from './credits.js';
import {submitPayment,resendPayment,salonPayments,remoteSetup,saveRemoteSetup} from './sales-checkout.js';
import {canonicalPhone,activeLead} from './sales-leads.js';
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const all=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results||[];
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const parse=s=>{try{return JSON.parse(s||'{}')}catch{return {}}};
const cut=(s,n=250)=>String(s??'').trim().slice(0,n);
const fa=n=>Number(n||0).toLocaleString('fa-IR');
const kb=rows=>({reply_markup:{inline_keyboard:rows.map(row=>row.map(([label,action])=>({text:label,callback_data:action}))) }});
const root=()=>kb([
 [['📞 دریافت شماره','sl:next'],['👥 مشتریان من','sr:list:0']],
 [['🏬 ساخت مزون','sr:new'],['📊 مزون‌های من','sr:salons:0']],
 [['🎁 آزمایش / خرید مستقیم','sr:salons:0'],['💳 وضعیت واریزها','sr:payments']],
 [['📆 پیگیری‌ها','sr:followups'],['💰 تعرفه‌ها','sr:prices']],
 [['🎧 گزارش تماس‌ها','sr:calls'],['📚 آموزش','sr:academy']],
 [['🖥 راه‌اندازی مشتری','sr:salons:0'],['📈 گزارش روزانه','sr:daily']]
]);
const ref=id=>String(id).slice(0,8);
const base=env=>env.APP_ORIGIN||'https://ayneh-mezon.site';
export async function salesRep(db,chat){
 return get(db,'SELECT m.id,m.name,m.username FROM sales_call_bot_links l JOIN marketers m ON m.id=l.marketer_id WHERE l.chat_id=? AND m.active=1',String(chat));
}
async function state(db,rep){return parse((await get(db,'SELECT state_json FROM sales_bot_workflows WHERE marketer_id=?',rep.id))?.state_json)}
async function save(db,rep,s){
 await run(db,'INSERT INTO sales_bot_workflows(marketer_id,state_json,updated_at) VALUES(?,?,?) ON CONFLICT(marketer_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at',rep.id,JSON.stringify(s),Date.now());
}
async function clear(db,rep){await run(db,'DELETE FROM sales_bot_workflows WHERE marketer_id=?',rep.id)}
async function own(db,rep,shortId){
 const s=await get(db,"SELECT s.*,ms.stage,ms.contact_name,ms.contact_phone,ms.bot_link_approved FROM salons s JOIN marketer_salons ms ON ms.salon_id=s.id WHERE ms.marketer_id=? AND substr(s.id,1,8)=?",rep.id,shortId);
 must(s,'این مزون در پرونده‌های شما پیدا نشد',404);return s;
}
async function ownedLead(db,rep,shortId){const l=await get(db,'SELECT * FROM sales_phone_leads WHERE assigned_marketer_id=? AND substr(id,1,8)=?',rep.id,shortId);must(l,'این شماره به شما اختصاص ندارد',404);return l}
async function pricePlans(db){
 const raw=await get(db,"SELECT value FROM app_settings WHERE key='sales_plans'");
 const defaults=[
  {id:'one',name:'پلن ۱ ماهه',base:25000000,promo:15000000,gift:20},
  {id:'three',name:'پلن ۳ ماهه',base:60000000,promo:30000000,gift:100},
  {id:'six',name:'پلن ۶ ماهه',base:80000000,promo:40000000,gift:200}
 ];
 const cfg=raw?parse(raw.value):{plans:defaults};
 const active=!!cfg.campaign&&Number(cfg.campaign_end)>Date.now();
 return (cfg.plans||defaults).map(p=>({...p,price:active&&p.promo!==null?p.promo:p.base}));
}
const categories={new:'جدید',visited:'تماس برقرار شد',demo:'دمو ارائه شد',negotiation:'در مذاکره',won:'فروش تأییدشده',lost:'ناموفق'};
const outcomes={queued:'شماره آماده',active:'پرونده فعال',awaiting_outcome:'منتظر نتیجه',followup:'پیگیری',won:'فروش',lost:'عدم تمایل',invalid:'شماره اشتباه'};
async function menu(ctx,rep){await ctx.say('🏬 مرکز فروش آینه\n👩‍💼 '+rep.name+'\nتمام عملیات فروش، فعال‌سازی آزمایش و درخواست خرید همین‌جا انجام می‌شود. تأیید واریز فقط با علی عدلی است.',root())}
async function showLeads(ctx,rep,page=0){
 const n=Math.max(0,Math.min(100,Number(page)||0));
 const rows=await all(ctx.db,"SELECT id,salon_name,contact_name,phone,status,sales_stage,next_followup_at,short_report,linked_salon_id FROM sales_phone_leads WHERE assigned_marketer_id=? AND status!='queued' ORDER BY updated_at DESC LIMIT 8 OFFSET ?",rep.id,n*8);
 await ctx.say('👥 پرونده‌های تماس شما (صفحه '+(n+1)+')\n'+(rows.length?rows.map((r,i)=>(n*8+i+1)+'. '+r.salon_name+' | '+r.phone+'\n'+(outcomes[r.status]||r.status)+' · '+(categories[r.sales_stage]||'')+(r.short_report?'\n'+cut(r.short_report,85):'')).join('\n\n'):'هنوز تماسی ثبت نشده است.'),kb([...rows.map(x=>[['📞 '+cut(x.salon_name,22),'sr:lead:'+ref(x.id)]]),...(n?[[['⬅ صفحه قبل','sr:list:'+(n-1)]]]:[]),...(rows.length===8?[[['صفحه بعد ➡','sr:list:'+(n+1)]]]:[]),[['🏠 منو','sr:menu']]]));
}
async function showLead(ctx,rep,id){
 const l=await ownedLead(ctx.db,rep,id);
 const history=await all(ctx.db,'SELECT kind,note,created_at FROM sales_phone_lead_events WHERE lead_id=? ORDER BY created_at DESC LIMIT 4',l.id).catch(()=>[]);
 await ctx.say('📞 '+l.salon_name+'\n👤 '+(l.contact_name||'—')+'\n📱 '+l.phone+'\n📍 '+(l.city||'—')+'\nوضعیت: '+(outcomes[l.status]||l.status)+'\nمرحله فروش: '+(categories[l.sales_stage]||'جدید')+(l.short_report?'\n📝 '+l.short_report:'')+(l.next_followup_at?'\n📆 پیگیری: '+new Date(l.next_followup_at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}):'')+(history.length?'\nتاریخچه: '+history.length+' رویداد اخیر':''),kb([
  [['🏬 ساخت صفحه مزون','sr:from:'+ref(l.id)]],
  ...(l.linked_salon_id?[[['مشاهده مزون','sr:open:'+ref(l.linked_salon_id)]]]:[]),
  [['👥 مشتریان من','sr:list:0'],['🏠 منو','sr:menu']]
 ]));
}
async function listSalons(ctx,rep,page=0){
 const n=Math.max(0,Math.min(100,Number(page)||0));
 const s=await all(ctx.db,'SELECT s.id,s.name,ms.stage,s.settings FROM marketer_salons ms JOIN salons s ON s.id=ms.salon_id WHERE ms.marketer_id=? ORDER BY ms.updated_at DESC LIMIT 8 OFFSET ?',rep.id,n*8);
 await ctx.say('🏬 مزون‌های شما · صفحه '+(n+1)+'\n'+(s.length?s.map((x,i)=>(i+1)+'. '+x.name+' — '+(categories[x.stage]||x.stage)+(trialState(parse(x.settings)).active?' | 🎁 آزمایشی':'')+(subscriptionState(parse(x.settings)).active?' | ✅ اشتراک فعال':'')).join('\n'):'هنوز مزونی ساخته نشده است.'),kb([...s.map(x=>[['🏬 '+cut(x.name,25),'sr:open:'+ref(x.id)]]),...(n?[[['⬅ قبلی','sr:salons:'+(n-1)]]]:[]),...(s.length===8?[[['بعدی ➡','sr:salons:'+(n+1)]]]:[]),[['➕ ساخت مزون','sr:new'],['🏠 منو','sr:menu']]]));
}
async function showSalon(ctx,rep,id){
 const s=await own(ctx.db,rep,id),cfg=parse(s.settings),profile=parse(s.profile),trial=trialState(cfg),paid=subscriptionState(cfg);
 const credits=await creditsOf(ctx.db,s);
 const setup=await remoteSetup(ctx.db,s.id),payments=await salonPayments(ctx.db,s.id);
 const clothes=await get(ctx.db,'SELECT COUNT(*) n FROM portfolio WHERE salon_id=? AND published=1',s.id);
 const trialText=paid.active?'اشتراک پولی فعال':trial.exists?(trial.active?'تا '+new Date(trial.expires_at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}):'منقضی شده'):'شروع نشده';
 await ctx.say('🏬 '+s.name+'\n🔗 '+base(ctx.env)+'/s/'+s.slug+'\n👤 مدیر: '+(profile.manager||'تکمیل نشده')+'\n📱 '+(profile.phone||'تکمیل نشده')+'\n📍 '+(profile.city||'—')+' · '+(profile.address||'آدرس ثبت نشده')+'\n👗 لباس‌های ثبت‌شده: '+(clothes?.n||0)+'\n🎁 وضعیت: '+trialText+'\n🖼 اعتبار باقیمانده: '+credits.left+'\n💳 پرداخت: '+(payments[0]?.status||'درخواستی ثبت نشده')+'\n🖥 آموزش: '+(setup.manager_trained?'انجام شده':'در انتظار')+' | تست: '+(setup.test_passed?'انجام شده':'در انتظار')+' | تحویل: '+(setup.handed_over?'تکمیل':'ناتمام'),kb([
  [['✏️ ویرایش مشخصات','sr:edit:'+id],['👗 ثبت لباس','sr:dress:'+id]],
  [['🖼 لوگو / کاور','sr:assets:'+id],['📣 مرحله فروش','sr:stage:'+id]],
  ...(!paid.active&&!trial.exists?[[['🎁 شروع آزمایش ۳روزه','sr:trial:'+id]]]:[]),
  ...(!paid.active?[[['💳 خرید مستقیم / درخواست پرداخت','sr:pay:'+id]]]:[]),
  [[ '💰 وضعیت پرداخت', 'sr:paystatus:'+id ],['🤖 اتصال ربات مدیر مزون','sr:bot:'+id]],
  [['🖥 راه‌اندازی و آموزش','sr:setup:'+id],['👰 درخواست‌های مزون','sr:customers:'+id]],
  [['📋 مزون‌های من','sr:salons:0'],['🏠 منو','sr:menu']]
 ]));
}
async function createStart(ctx,rep,lead=null){
 await save(ctx.db,rep,{kind:'create',step:'name',lead_id:lead?.id||null,data:{name:lead?.salon_name||'',manager:lead?.contact_name||'',phone:lead?.phone||'',city:lead?.city||''}});
 await ctx.say('🏬 ثبت مزون جدید\nنام مزون را بفرست.'+(lead?'\nنام پیشنهادی از پرونده تماس: '+lead.salon_name+'\nبرای پذیرش همین نام، «تأیید» را بفرست.':'')+'\n/cancel برای انصراف');
}
const createSteps=['name','manager','phone','city','address','instagram','hours','bio'];
const prompts={manager:'نام مدیر یا مسئول اصلی مزون را بنویس.',phone:'شماره تماس مزون را وارد کن (ثابت یا همراه).',city:'شهر مزون را بنویس.',address:'نشانی کامل مزون را بنویس.',instagram:'آدرس اینستاگرام را بفرست؛ اگر ندارد /skip.',hours:'ساعت کاری مزون را بنویس؛ اگر فعلاً معلوم نیست /skip.',bio:'توضیح کوتاهی درباره مزون بنویس؛ اگر فعلاً معلوم نیست /skip.'};
async function commitCreate(ctx,rep,s){
 const data=s.data;
 const slug='ayneh-'+uid().replaceAll('-','').slice(0,12),id=uid(),now=Date.now();
 const pf={manager:data.manager,phone:data.phone,city:data.city,address:data.address,instagram:data.instagram||'',hours:data.hours||'',bio:data.bio||''};
 const settings={generation_enabled:false,reference_verified:true,catalog:false,allow_own_dress:false,daily_limit:20,quota_per_line:4,sales_trial_pending:true};
 await limited(ctx.db,'sales:create:'+rep.id,100,'سقف روزانه ساخت مزون پر شده است');
 await ctx.db.batch([
  ctx.db.prepare("INSERT INTO salons(id,slug,owner_id,name,profile,settings,created_at,approved,credit_limit,manage_token) VALUES(?,?,?,?,?,?,?,1,0,NULL)").bind(id,slug,'sales:'+rep.id,data.name,JSON.stringify(pf),JSON.stringify(settings),now),
  ctx.db.prepare("INSERT INTO marketer_salons(salon_id,marketer_id,stage,contact_name,contact_phone,created_at,updated_at) VALUES(?,?,'new',?,?,?,?)").bind(id,rep.id,data.manager,data.phone,now,now)
 ]);
 if(s.lead_id)await run(ctx.db,"UPDATE sales_phone_leads SET linked_salon_id=?,sales_stage='new',updated_at=? WHERE id=? AND assigned_marketer_id=? AND linked_salon_id IS NULL",id,now,s.lead_id,rep.id);
 else try{const p=canonicalPhone(data.phone);await run(ctx.db,"UPDATE sales_phone_leads SET linked_salon_id=?,sales_stage='new',updated_at=? WHERE phone=? AND assigned_marketer_id=? AND linked_salon_id IS NULL",id,now,p,rep.id)}catch{}
 await clear(ctx.db,rep);
 await ctx.say('✅ مزون «'+data.name+'» ساخته شد و هنوز هیچ اعتبار یا هزینه‌ای فعال نشده است.\nمی‌توانی بدون دوره رایگان مستقیماً خرید را ثبت کنی، یا ابتدا لباس‌ها را ثبت و دوره ۳روزه را فعال کنی.');
 await showSalon(ctx,rep,ref(id));
}
function verifyPhone(raw){let x=digits(cut(raw,30)).replace(/[\s()-]/g,'');must(/^\+?\d{7,15}$/.test(x),'شماره تلفن معتبر نیست',400);return x}
async function takeInput(ctx,rep,msg,text,st){
 const value=cut(text,800),step=st.step;
 if(st.kind==='create'){
  const v=value==='تأیید'&&st.data.name&&step==='name'?st.data.name:value;
  must(v||(['instagram','hours','bio'].includes(step)&&text==='/skip'),'این فیلد را تکمیل کن');
  if(step==='name')must(v.length>=2,'نام مزون حداقل دو حرف باشد');
  if(step==='phone')verifyPhone(v);
  if(step==='instagram'&&v!=='/skip'){must(/^https:\/\/(www\.)?instagram\.com\/[^\s]+$/i.test(v),'لینک کامل https://instagram.com/... بفرست یا /skip',400)}
  st.data[step]=v==='/skip'?'':v;
  const next=createSteps.indexOf(step)+1;
  if(next===createSteps.length){await commitCreate(ctx,rep,st);return true}
  st.step=createSteps[next];await save(ctx.db,rep,st);
  await ctx.say(prompts[st.step]+'\n/cancel لغو');
  return true;
 }
 const salon=await own(ctx.db,rep,st.salon);
 if(st.kind==='edit'){
  if(step==='phone')verifyPhone(value);
  const p=parse(salon.profile);
  if(step==='name'){must(value.length>=2,'نام مزون معتبر نیست');await run(ctx.db,'UPDATE salons SET name=? WHERE id=?',value,salon.id)}
  else{p[step]=value;await run(ctx.db,'UPDATE salons SET profile=? WHERE id=?',JSON.stringify(p),salon.id)}
  await clear(ctx.db,rep);await ctx.say('✅ اطلاعات مزون به‌روزرسانی شد.');await showSalon(ctx,rep,st.salon);return true;
 }
 if(st.kind==='dress'&&step==='title'){
  must(value.length>=2,'نام لباس را کامل بنویس');
  st.title=cut(value,150);st.step='photo';st.ids=[];await save(ctx.db,rep,st);
  await ctx.say('👗 عکس‌های لباس را بفرست (۱ تا ۴ عکس). بعد از ارسال، «اتمام تصاویر» را بزن.\nعکس واضح از لباس واقعی مزون انتخاب کن.');
  return true;
 }
 if(st.kind==='payment'&&step==='reference'){
  must(value.length>=5,'کد پیگیری بانکی را کامل بنویس');
  st.reference=cut(value,100);st.step='note';await save(ctx.db,rep,st);
  await ctx.say('💳 توضیح اختیاری واریز را بنویس؛ یا /skip بزن.\nتأیید پرداخت فقط با بررسی حساب بانکی علی انجام می‌شود.');
  return true;
 }
 if(st.kind==='payment'&&step==='note'){
  const plans=await pricePlans(ctx.db),plan=plans.find(x=>x.id===st.plan);
  must(plan,'پلن انتخاب‌شده موجود نیست',409);
  const result=await submitPayment(ctx.db,ctx.env,rep,salon,plan,{amount:plan.price,reference:st.reference,note:text==='/skip'?'':value},call);
  await clear(ctx.db,rep);
  await ctx.say('✅ درخواست پرداخت ثبت شد.\nپلن: '+plan.name+'\nمبلغ: '+fa(plan.price)+' تومان\nوضعیت: منتظر بررسی بانکی علی'+(result.owner_notified?'\n📨 پیام تأیید به تلگرام مدیر ارسال شد.':'\n⚠️ پیام مدیر ارسال نشد؛ از گزینه یادآوری استفاده کن.')+'\nتا قبل از تأیید او اشتراک پولی فعال نمی‌شود.');
  await showSalon(ctx,rep,st.salon);
  return true;
 }
 return false;
}
async function telegramPhoto(ctx,msg){
 const arr=Array.isArray(msg.photo)?msg.photo:[],doc=msg.document;
 const media=arr.length?arr[arr.length-1]:(doc&&/^image\//i.test(doc.mime_type||'')?doc:null);
 must(media?.file_id,'عکس را به‌صورت Photo یا فایل تصویری بفرست',400);
 must(!media.file_size||media.file_size<=maxUpload(ctx.env),'حجم تصویر بیشتر از سقف مجاز است. عکس را فشرده‌تر بفرست',413);
 const result=await call(ctx.env,'telegram','getFile',{file_id:media.file_id});
 must(result?.result?.file_path,'تلگرام فایل تصویر را ارائه نکرد',502);
 const path=String(result.result.file_path);
 must(/^[a-zA-Z0-9_./-]+$/.test(path)&&!path.includes('..'),'مسیر فایل امن نیست',502);
 const token=ctx.env.TELEGRAM_BOT_TOKEN;
 must(token,'ربات تلگرام پیکربندی نشده',503);
 const download=await fetch('https://api.telegram.org/file/bot'+token+'/'+path,{signal:AbortSignal.timeout(20000)});
 must(download.ok,'دانلود تصویر از تلگرام ناموفق بود',502);
 const bytes=new Uint8Array(await download.arrayBuffer());
 must(bytes.length>100&&bytes.length<=maxUpload(ctx.env),'حجم تصویر نامعتبر است',413);
 return bytes;
}
async function takePhoto(ctx,rep,m,st){
 if(!m.photo&&!m.document)return false;
 const salon=await own(ctx.db,rep,st.salon);
 const raw=await telegramPhoto(ctx,m);
 const kind=st.kind==='dress'?'portfolio':st.asset;
 const bytes=kind==='portfolio'?await normalizeDressPhoto(ctx.env,raw):raw;
 const id=await putImage(ctx.env,salon,null,bytes,kind==='portfolio'?'portfolio':'brand');
 if(st.kind==='asset'){
  const pf={...parse(salon.profile),[st.asset]:id};
  await run(ctx.db,'UPDATE salons SET profile=? WHERE id=?',JSON.stringify(pf),salon.id);
  await clear(ctx.db,rep);
  await ctx.say('✅ تصویر '+({logo:'لوگو',cover:'کاور',portrait:'تصویر مزون'}[st.asset])+' ثبت شد.');
  await showSalon(ctx,rep,st.salon);return true;
 }
 st.ids.push(id);await save(ctx.db,rep,st);
 await ctx.say('✅ تصویر '+st.ids.length+' از ۴ ثبت شد.',kb([[['📷 تصویر بعدی','sr:more:'+st.salon],['✅ پایان تصاویر','sr:finish:'+st.salon]],[['✖️ انصراف','sr:cancel']]]));
 return true;
}
async function chooseStage(ctx,rep,id){
 await ctx.say('📊 مرحله فروش را انتخاب کن. وضعیت «فروش قطعی» فقط با تأیید پرداخت توسط علی ثبت می‌شود.',kb([
 [['📞 تماس برقرار شد','sr:st:'+id+':visited'],['🎬 دمو','sr:st:'+id+':demo']],
 [['🤝 مذاکره','sr:st:'+id+':negotiation'],['❌ ناموفق','sr:st:'+id+':lost']],
 [['🔙 پرونده مزون','sr:open:'+id]]
 ]));
}
async function chooseSetup(ctx,rep,id){
 const s=await own(ctx.db,rep,id),v=await remoteSetup(ctx.db,s.id);
 await ctx.say('🖥 راه‌اندازی غیرحضوری «'+s.name+'»\nدستگاه: '+(v.device_type||'ثبت نشده')+'\n'+(v.device_ready?'✅':'⬜')+' صفحه روی دستگاه آماده\n'+(v.manager_trained?'✅':'⬜')+' مدیر مزون آموزش‌دیده\n'+(v.test_passed?'✅':'⬜')+' تست پرو موفق\n'+(v.handed_over?'✅':'⬜')+' تحویل نهایی\n\nلینک مزون: '+base(ctx.env)+'/s/'+s.slug+'\nدر اندروید Chrome → افزودن به صفحه اصلی؛ در iOS از Safari → Share → Add to Home Screen. برای کیوسک تنظیمات اختصاصی قفل نمایشگر باید جداگانه بررسی شود.',kb([
 [['📱 دستگاه','sr:device:'+id],['✅ وضعیت دستگاه','sr:setupset:'+id+':device_ready']],
 [['🎓 آموزش مدیر','sr:setupset:'+id+':manager_trained'],['🖼 تست پرو','sr:setupset:'+id+':test_passed']],
 [['🏁 تحویل نهایی','sr:setupset:'+id+':handed_over']],
 [['🤖 لینک ربات مزون','sr:bot:'+id],['🔙 پرونده','sr:open:'+id]]
 ]));
}
async function menuAction(ctx,rep,action,args){
 if(action==='menu'){await clear(ctx.db,rep);await menu(ctx,rep);return}
 if(action==='cancel'){await clear(ctx.db,rep);await ctx.say('عملیات ناتمام لغو شد؛ اطلاعات قبلاً ذخیره‌شده تغییری نکرد.');await menu(ctx,rep);return}
 if(action==='new'){await createStart(ctx,rep);return}
 if(action==='from'){const l=await ownedLead(ctx.db,rep,args[0]);if(l.linked_salon_id){await showSalon(ctx,rep,ref(l.linked_salon_id));return}await createStart(ctx,rep,l);return}
 if(action==='list'){await showLeads(ctx,rep,args[0]);return}
 if(action==='lead'){await showLead(ctx,rep,args[0]);return}
 if(action==='salons'){await listSalons(ctx,rep,args[0]);return}
 if(action==='open'){await showSalon(ctx,rep,args[0]);return}
 if(action==='payments'){
  const p=await all(ctx.db,"SELECT p.status,p.plan_name,p.reported_amount,s.name FROM sales_payment_requests p JOIN salons s ON s.id=p.salon_id WHERE p.marketer_id=? ORDER BY requested_at DESC LIMIT 12",rep.id);
  await ctx.say('💳 آخرین درخواست‌های واریز\n'+(p.length?p.map(x=>x.name+' · '+x.plan_name+' · '+fa(x.reported_amount)+' تومان · '+({pending:'منتظر علی',approved:'تأیید شد',rejected:'رد شد',processing:'در حال بررسی',error:'نیازمند بررسی'}[x.status]||x.status)).join('\n'):'هنوز درخواستی ثبت نشده است.'),root());return;
 }
 if(action==='prices'){
  const plans=await pricePlans(ctx.db);
  await ctx.say('💰 تعرفه رسمی آینه\n'+plans.map(x=>'📦 '+x.name+'\n'+fa(x.price)+' تومان · '+(x.gift===null?'اعتبار نامشخص':fa(x.gift)+' تصویر')).join('\n\n')+'\nتخفیف یا قول امکانات خارج از تعرفه فقط با اجازه علی مجاز است.',root());return;
 }
 if(action==='daily'){
  const date=Date.now()-86400000;
  const a=await get(ctx.db,'SELECT COUNT(*) n FROM sales_phone_leads WHERE assigned_marketer_id=? AND updated_at>=?',rep.id,date);
  const b=await get(ctx.db,"SELECT COUNT(*) n FROM sales_call_reports WHERE marketer_id=? AND created_at>=?",rep.id,date);
  const c=await get(ctx.db,"SELECT COUNT(*) n FROM sales_payment_requests WHERE marketer_id=? AND status='approved'",rep.id);
  await ctx.say('📈 گزارش فروش\n📞 پرونده‌های تماس ۲۴ ساعت اخیر: '+fa(a?.n)+'\n🎧 ویس‌های ثبت‌شده: '+fa(b?.n)+'\n✅ پرداخت‌های تأییدشده: '+fa(c?.n),root());return;
 }
 if(action==='followups'){await ctx.say('📆 پیگیری‌ها را از دستور /followups در همین ربات ببین.');return}
 if(action==='academy'){await ctx.say('🎓 برای آموزش و آزمون /academy را بزن.');return}
 if(action==='calls'){await ctx.say('🎧 برای گزارش ویس‌های تماس /calls را بزن.');return}
 if(action==='edit'){
  const s=await own(ctx.db,rep,args[0]);
  await ctx.say('✏️ فیلد موردنظر برای «'+s.name+'» را انتخاب کن:',kb([
   [['نام مزون','sr:field:'+args[0]+':name'],['نام مدیر','sr:field:'+args[0]+':manager']],
   [['تلفن','sr:field:'+args[0]+':phone'],['شهر','sr:field:'+args[0]+':city']],
   [['نشانی','sr:field:'+args[0]+':address'],['اینستاگرام','sr:field:'+args[0]+':instagram']],
   [['ساعات کاری','sr:field:'+args[0]+':hours'],['معرفی مزون','sr:field:'+args[0]+':bio']],
   [['🔙 پرونده','sr:open:'+args[0]]]
  ]));return;
 }
 if(action==='field'){await own(ctx.db,rep,args[0]);must(['name','manager','phone','city','address','instagram','hours','bio'].includes(args[1]),'فیلد معتبر نیست');await save(ctx.db,rep,{kind:'edit',salon:args[0],step:args[1]});await ctx.say('✏️ مقدار جدید «'+({name:'نام مزون',manager:'نام مدیر',phone:'تلفن',city:'شهر',address:'نشانی',instagram:'اینستاگرام',hours:'ساعات کاری',bio:'توضیحات'}[args[1]])+'» را بفرست.\n/cancel لغو');return}
 if(action==='stage'){await own(ctx.db,rep,args[0]);await chooseStage(ctx,rep,args[0]);return}
 if(action==='st'){
  const salon=await own(ctx.db,rep,args[0]),stage=args[1];
  must(['visited','demo','negotiation','lost'].includes(stage),'مرحله نامعتبر است');
  await run(ctx.db,'UPDATE marketer_salons SET stage=?,updated_at=? WHERE salon_id=? AND marketer_id=?',stage,Date.now(),salon.id,rep.id);
  await run(ctx.db,'UPDATE sales_phone_leads SET sales_stage=?,updated_at=? WHERE linked_salon_id=? AND assigned_marketer_id=?',stage,Date.now(),salon.id,rep.id);
  await ctx.say('✅ مرحله فروش به «'+categories[stage]+'» تغییر یافت.');await showSalon(ctx,rep,args[0]);return;
 }
 if(action==='dress'){await own(ctx.db,rep,args[0]);await save(ctx.db,rep,{kind:'dress',salon:args[0],step:'title',ids:[]});await ctx.say('👗 نام مدل لباس را بنویس. سپس عکس‌ها و سایزهای موجود را ثبت می‌کنیم.\n/cancel لغو');return}
 if(action==='more'){const st=await state(ctx.db,rep);must(st.kind==='dress'&&st.salon===args[0],'فرایند ثبت لباس فعال نیست',409);await ctx.say('📷 عکس بعدی لباس را بفرست. اگر عکس دیگری نیست، «پایان تصاویر» را بزن.');return}
 if(action==='finish'){
  const st=await state(ctx.db,rep);must(st.kind==='dress'&&st.salon===args[0]&&st.ids?.length,'ابتدا حداقل یک عکس لباس بفرست',409);
  st.step='sizes';st.sizes=[];await save(ctx.db,rep,st);
  await chooseSizes(ctx,st);return;
 }
 if(action==='size'){
  const st=await state(ctx.db,rep);must(st.kind==='dress'&&st.step==='sizes'&&st.salon===args[0],'مرحله انتخاب سایز فعال نیست',409);
  const size=args[1];must(['34','36','38','40','42','44','46','48','50','52','54','56','F'].includes(size),'سایز نامعتبر است');
  st.sizes=st.sizes.includes(size)?st.sizes.filter(x=>x!==size):[...st.sizes,size];await save(ctx.db,rep,st);await chooseSizes(ctx,st);return;
 }
 if(action==='savedress'){
  const st=await state(ctx.db,rep);must(st.kind==='dress'&&st.step==='sizes'&&st.salon===args[0],'پرونده لباس کامل نیست',409);
  const salon=await own(ctx.db,rep,st.salon),id=uid();
  must(st.ids.length>=1&&st.ids.length<=4,'تعداد عکس‌های لباس نامعتبر است');
  for(const media of st.ids)must(await get(ctx.db,"SELECT 1 FROM media WHERE id=? AND salon_id=? AND kind='portfolio'",media,salon.id),'عکس این لباس معتبر نیست',403);
  await run(ctx.db,"INSERT INTO portfolio(id,salon_id,title,category,description,stylist,images,published,try_on,permission,created_at,staff_id,media_group,line,look,sizes) VALUES(?,?,?,?,?,?,?,1,1,1,?,NULL,NULL,'dress','',?)",id,salon.id,st.title,'','','',JSON.stringify(st.ids),Date.now(),JSON.stringify(normalizeDressSizes(st.sizes)));
  await clear(ctx.db,rep);await ctx.say('✅ لباس و سایزهای انتخابی ذخیره شد.');await showSalon(ctx,rep,ref(salon.id));return;
 }
 if(action==='assets'){
  await own(ctx.db,rep,args[0]);await ctx.say('🖼 کدام تصویر مزون را می‌خواهی ثبت کنی؟',kb([[['لوگو','sr:asset:'+args[0]+':logo'],['کاور','sr:asset:'+args[0]+':cover']],[['عکس محیط مزون','sr:asset:'+args[0]+':portrait']],[['🔙 پرونده','sr:open:'+args[0]]]]));return;
 }
 if(action==='asset'){
  await own(ctx.db,rep,args[0]);must(['logo','cover','portrait'].includes(args[1]),'نوع عکس معتبر نیست');
  await save(ctx.db,rep,{kind:'asset',salon:args[0],asset:args[1]});
  await ctx.say('📷 عکس '+({logo:'لوگو',cover:'کاور',portrait:'محیط مزون'}[args[1]])+' را همین‌جا در تلگرام بفرست.\n/cancel لغو');return;
 }
 if(action==='trial'){
  const salon=await own(ctx.db,rep,args[0]),pf=parse(salon.profile),cfg=parse(salon.settings);
  must(!cfg.sales_trial&&!cfg.subscription&&cfg.sales_trial_pending,'این مزون قبلاً آزمایش یا خرید داشته است',409);
  must(pf.manager&&pf.phone&&pf.city&&pf.address,'قبل از شروع آزمایش نام مدیر، تلفن، شهر و نشانی مزون را کامل کن',409);
  const clothes=await get(ctx.db,'SELECT COUNT(*) n FROM portfolio WHERE salon_id=? AND published=1',salon.id);
  must(Number(clothes?.n)>0,'قبل از آزمایش یک لباس واقعی ثبت کن',409);
  const now=Date.now(),settings=JSON.stringify({...cfg,generation_enabled:true,sales_trial_pending:false,sales_trial:{started_at:now,expires_at:now+72*3600000,images_limit:20}});
  const tx=await ctx.db.batch([
   ctx.db.prepare('UPDATE salons SET settings=?,credit_limit=20 WHERE id=? AND settings=? AND credit_limit=0').bind(settings,salon.id,salon.settings),
   ctx.db.prepare("INSERT INTO credit_ledger(id,salon_id,amount,method,ref,by_who,limit_after,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM salons WHERE id=? AND settings=?)").bind(uid(),salon.id,20,'sales-trial','72h-20',rep.username,20,now,salon.id,settings),
   ctx.db.prepare('UPDATE marketer_salons SET bot_link_approved=1,updated_at=? WHERE salon_id=?').bind(now,salon.id)
  ]);
  must(tx[0]?.meta?.changes===1&&tx[1]?.meta?.changes===1,'دوره رایگان قبلاً فعال شده است',409);
  await ctx.say('✅ آزمایش فعال شد: ۷۲ ساعت / ۲۰ تصویر تک‌پرو\nاین فعال‌سازی قابل تکرار نیست. بعد از پایان مهلت، ادامه استفاده نیازمند تأیید پرداخت توسط علی است.');
  await showSalon(ctx,rep,args[0]);return;
 }
 if(action==='pay'){
  const s=await own(ctx.db,rep,args[0]);
  must(!subscriptionState(parse(s.settings)).active,'اشتراک پولی این مزون فعال است',409);
  const plans=await pricePlans(ctx.db);
  const rows=plans.map(p=>[['📦 '+p.name+' · '+fa(p.price)+' تومان','sr:plan:'+args[0]+':'+p.id]]);rows.push([['🔙 مزون','sr:open:'+args[0]]]);
  await ctx.say('💳 خرید مستقیم یا خرید بعد از آزمایش برای '+s.name+'\nآزمایش رایگان پیش‌شرط خرید نیست.\nبازاریاب پول دریافت نمی‌کند؛ مشتری فقط به حساب رسمی مورد تأیید علی واریز می‌کند.',kb(rows));return;
 }
 if(action==='plan'){
  const salon=await own(ctx.db,rep,args[0]),plans=await pricePlans(ctx.db),plan=plans.find(p=>p.id===args[1]);
  must(plan,'پلن نامعتبر است',409);must(!subscriptionState(parse(salon.settings)).active,'اشتراک فعال است',409);
  await save(ctx.db,rep,{kind:'payment',step:'reference',salon:args[0],plan:plan.id});
  await ctx.say('💳 '+plan.name+' · '+fa(plan.price)+' تومان\nلطفاً پس از واریز مشتری به حساب رسمی علی، کد رهگیری بانکی را بفرست.\nاگر هنوز واریز نکرده، /cancel بزن و بعداً ادامه بده.');return;
 }
 if(action==='paystatus'){
  const salon=await own(ctx.db,rep,args[0]),payments=await salonPayments(ctx.db,salon.id);
  await ctx.say('💳 پرداخت‌های مزون «'+salon.name+'»\n'+(payments.length?payments.map(x=>x.plan_name+' · '+fa(x.reported_amount)+' تومان · '+({pending:'در انتظار تأیید علی',approved:'فعال‌شده',rejected:'رد شده',processing:'در حال فعال‌سازی',error:'نیازمند بررسی مدیر'}[x.status]||x.status)).join('\n'):'هنوز درخواستی ثبت نشده است.'),kb([[['🔔 ارسال مجدد درخواست به علی','sr:remind:'+args[0]]],[['🔙 پرونده','sr:open:'+args[0]]] ]));return;
 }
 if(action==='remind'){
  const salon=await own(ctx.db,rep,args[0]);
  await limited(ctx.db,'sale-payment-remind:'+rep.id,12,'سقف یادآوری‌های امروز تکمیل شده',429);
  const result=await resendPayment(ctx.db,ctx.env,rep,salon,call);
  await ctx.say(result.owner_notified?'✅ درخواست تأیید واریز دوباره برای مدیر ارسال شد.':'⚠️ درخواست موجود است ولی اعلان تلگرام مدیر ارسال نشد.');return;
 }
 if(action==='bot'){
  const salon=await own(ctx.db,rep,args[0]);
  must(salon.approved===1&&salon.bot_link_approved===1,'اول دوره رایگان را فعال کن یا منتظر تأیید واریز بمان',403);
  must(!salon.telegram_chat_id&&!salon.bale_chat_id,'ربات مدیر مزون قبلاً متصل شده است',409);
  const links=await newLinkCode(ctx.db,salon,ctx.env);
  await ctx.say('🤖 لینک اتصال مدیر مزون «'+salon.name+'»\n'+Object.values(links).filter(Boolean).join('\n')+'\nلینک را فقط برای مدیر همان مزون بفرست.');return;
 }
 if(action==='setup'){await chooseSetup(ctx,rep,args[0]);return}
 if(action==='device'){
  await own(ctx.db,rep,args[0]);
  await ctx.say('🖥 نوع دستگاه مشتری را انتخاب کن:',kb([['گوشی','تبلت شخصی'].map((x,i)=>[x,'sr:dev:'+args[0]+':'+i]),[['لپ‌تاپ یا کامپیوتر','sr:dev:'+args[0]+':2']],[['تبلت اختصاصی آینه','sr:dev:'+args[0]+':3']],[['نمایشگر لمسی','sr:dev:'+args[0]+':4']],[['کیوسک لمسی','sr:dev:'+args[0]+':5']]]));return;
 }
 if(action==='dev'){
  const salon=await own(ctx.db,rep,args[0]),types=['گوشی','تبلت شخصی','لپ‌تاپ یا کامپیوتر','تبلت اختصاصی آینه','نمایشگر لمسی','کیوسک لمسی'],value=types[Number(args[1])];
  must(value,'نوع دستگاه معتبر نیست');
  const old=await remoteSetup(ctx.db,salon.id);
  await saveRemoteSetup(ctx.db,salon,{...old,device_type:value,device_ready:!!old.device_ready,manager_trained:!!old.manager_trained,test_passed:!!old.test_passed,handed_over:!!old.handed_over});
  await chooseSetup(ctx,rep,args[0]);return;
 }
 if(action==='setupset'){
  const salon=await own(ctx.db,rep,args[0]),field=args[1];
  must(['device_ready','manager_trained','test_passed','handed_over'].includes(field),'مرحله نامعتبر است');
  const old=await remoteSetup(ctx.db,salon.id);
  const next={...old,device_ready:!!old.device_ready,manager_trained:!!old.manager_trained,test_passed:!!old.test_passed,handed_over:!!old.handed_over};
  next[field]=!next[field];
  await saveRemoteSetup(ctx.db,salon,next);
  await chooseSetup(ctx,rep,args[0]);return;
 }
 if(action==='customers'){
  const salon=await own(ctx.db,rep,args[0]);
  const rows=await all(ctx.db,'SELECT name,phone,salon_status,created_at FROM leads WHERE salon_id=? ORDER BY created_at DESC LIMIT 10',salon.id);
  await ctx.say('👰 درخواست‌های مشتریان «'+salon.name+'» (فقط مشاهده)\n'+(rows.length?rows.map(x=>x.name+' · '+x.phone+' · '+x.salon_status).join('\n'):'هنوز درخواست مشتری ثبت نشده است.'),kb([[['🔙 پرونده','sr:open:'+args[0]]]]));return;
 }
 await menu(ctx,rep);
}
async function chooseSizes(ctx,st){
 const sizes=['34','36','38','40','42','44','46','48','50','52','54','56','F'];
 const rows=[];for(let i=0;i<sizes.length;i+=3)rows.push(sizes.slice(i,i+3).map(v=>[(st.sizes.includes(v)?'✅ ':'◻️ ')+v,'sr:size:'+st.salon+':'+v]));
 rows.push([['✅ ثبت نهایی لباس','sr:savedress:'+st.salon]]);
 rows.push([['✖️ لغو','sr:cancel']]);
 await ctx.say('👗 سایزهای موجود را انتخاب کن (چند سایز مجاز است).\nانتخاب فعلی: '+(st.sizes.join('، ')||'هیچ‌کدام'),kb(rows));
}
export async function salesBotCallback(ctx,query){
 if(ctx.p!=='telegram'||!String(query.data||'').startsWith('sr:'))return false;
 const chat=String(query.message?.chat?.id||query.from?.id||''),rep=await salesRep(ctx.db,chat);
 await call(ctx.env,'telegram','answerCallbackQuery',{callback_query_id:query.id}).catch(()=>{});
 if(!rep)return true;
 ctx.chat=chat;ctx.say=(t,extra={})=>call(ctx.env,'telegram','sendMessage',{chat_id:chat,text:t,...extra});
 const [action,...args]=String(query.data).slice(3).split(':');
 try{await menuAction(ctx,rep,action,args)}
 catch(e){await ctx.say('⚠️ '+cut(e?.message||'خطای ثبت',250)+'\nاز /menu می‌توانی دوباره شروع کنی.')}
 return true;
}
export async function salesBotMessage(ctx,m,textIn,rep){
 if(ctx.p!=='telegram')return false;
 if(textIn==='/menu'||textIn==='/sales'||textIn==='منو'){await menu(ctx,rep);return true}
 if(textIn==='/cancel'){await clear(ctx.db,rep);await ctx.say('✖️ عملیات لغو شد.');await menu(ctx,rep);return true}
 if(textIn==='/salons'){await listSalons(ctx,rep);return true}
 if(textIn==='/customers'){await showLeads(ctx,rep);return true}
 if(textIn==='/new'){await createStart(ctx,rep);return true}
 if(textIn==='/pricing'){await menuAction(ctx,rep,'prices',[]);return true}
 if(textIn==='/payments'){await menuAction(ctx,rep,'payments',[]);return true}
 const st=await state(ctx.db,rep);
 if(!st.kind)return false;
 if(textIn.startsWith('/')&&textIn!=='/skip')return false;
 try{
  if(st.kind==='asset'||st.kind==='dress'&&st.step==='photo'){
   if(m.photo||m.document)return await takePhoto(ctx,rep,m,st);
   await ctx.say('📷 لطفاً عکس را بفرست؛ برای لغو /cancel را بزن.');return true;
  }
  if(st.kind==='dress'&&st.step==='sizes'){await chooseSizes(ctx,st);return true}
  if(textIn) return await takeInput(ctx,rep,m,textIn,st);
  await ctx.say('لطفاً مقدار این مرحله را بفرست؛ برای انصراف /cancel.');return true;
 }catch(e){await ctx.say('⚠️ '+cut(e?.message||'خطای ثبت',250)+'\nبرای تکرار همین مرحله، دوباره ارسال کن؛ یا /cancel.');return true}
}
