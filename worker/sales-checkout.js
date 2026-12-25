// Remote-sales commercial payment is never confirmed by the marketer.
// Telegram approval requires an authenticated platform-owner chat AND a bank check.
import {must,uid} from './domain.js';
import {PLAN_MONTHS,addPlanMonths,subscriptionState} from './subscriptions.js';
import {creditsOf} from './credits.js';
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const all=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results||[];
const parse=s=>{try{return JSON.parse(s||'{}')}catch{return {}}};
const cut=(s,n)=>String(s||'').trim().slice(0,n);
const fa=n=>Number(n||0).toLocaleString('fa-IR');
export async function salonPayments(db,salonId){
 return all(db,"SELECT id,plan_id,plan_name,expected_amount,reported_amount,payment_ref,note,status,requested_at,handled_at FROM sales_payment_requests WHERE salon_id=? ORDER BY requested_at DESC LIMIT 10",salonId);
}
export async function submitPayment(db,env,rep,salon,plan,payload,telegramCall){
 const amount=Number(payload.amount),ref=cut(payload.reference,100),note=cut(payload.note,300);
 must(Number.isSafeInteger(amount)&&amount>0,'مبلغ واریز را به تومان وارد کن',400);
 must(ref.length>=5,'کد پیگیری واریز حداقل پنج نویسه باشد',400);
 const duplicate=await get(db,"SELECT id FROM sales_payment_requests WHERE payment_ref=? AND status IN ('pending','processing','approved')",ref);
 must(!duplicate,'این کد پیگیری بانکی قبلاً برای یک سفارش دیگر ثبت شده است',409);
 must(amount===plan.price,'مبلغ واریزی باید با تعرفه رسمی پلن برابر باشد؛ پرداخت بخشی نیازمند تأیید جداگانه است',409);
 must(!subscriptionState(parse(salon.settings)).active,'اشتراک پولی این مزون از قبل فعال است',409);
 const pending=await get(db,"SELECT id FROM sales_payment_requests WHERE salon_id=? AND status IN ('pending','processing')",salon.id);
 must(!pending,'برای این مزون یک درخواست پرداخت در انتظار تأیید مدیر وجود دارد',409);
 const id=uid(),now=Date.now(),months=PLAN_MONTHS[plan.id];
 must(months,'پلن نامعتبر است',400);
 const imageCredits=Number(plan.gift);
 must(plan.gift!==null&&Number.isSafeInteger(imageCredits)&&imageCredits>0,'اعتبار تصویر این پلن در تعرفه مدیر مشخص نیست؛ پیش از دریافت وجه اصلاح شود',409);
 await run(db,"INSERT INTO sales_payment_requests(id,salon_id,marketer_id,plan_id,plan_name,months,expected_amount,reported_amount,payment_ref,note,status,requested_at,image_credits) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?)",id,salon.id,rep.id,plan.id,plan.name,months,plan.price,amount,ref,note,now,imageCredits);
 const owners=await all(db,"SELECT chat_id FROM owner_chats WHERE platform='telegram'");
 let notified=false;
 for(const o of owners){
  try{
   await telegramCall(env,'telegram','sendMessage',{chat_id:o.chat_id,
    text:'💳 درخواست تأیید واریز آینه\n\n🏬 مزون: '+salon.name+'\n👩‍💼 بازاریاب: '+rep.name+'\n📦 پلن: '+plan.name+'\n💰 مبلغ مورد انتظار: '+fa(plan.price)+' تومان\n💵 مبلغ اعلام‌شده: '+fa(amount)+' تومان\n🔎 شماره پیگیری: '+ref+(note?'\n📝 '+note:'')+'\n\n⚠️ این پیام فقط ادعای واریز است. قبل از تأیید، ورود وجه را در حساب بانکی خودت بررسی کن. پول هرگز نباید به حساب بازاریاب واریز شود.',
    reply_markup:{inline_keyboard:[[{text:'✅ واریز را در بانک دیدم؛ فعال کن',callback_data:'sp:ok:'+id}],[{text:'❌ واریز تأیید نشد',callback_data:'sp:no:'+id}]]}});
   notified=true;
  }catch(e){console.error('sales owner payment alert failed',String(e).slice(0,200))}
 }
 return {id,status:'pending',owner_notified:notified};
}
export async function resendPayment(db,env,rep,salon,telegramCall){
 const p=await get(db,"SELECT * FROM sales_payment_requests WHERE salon_id=? AND marketer_id=? AND status='pending' ORDER BY requested_at DESC LIMIT 1",salon.id,rep.id);
 must(p,'درخواست پرداخت در انتظار تأیید برای این مزون وجود ندارد',404);
 const owners=await all(db,"SELECT chat_id FROM owner_chats WHERE platform='telegram'");
 let sent=0;
 for(const o of owners){
  try{
   await telegramCall(env,'telegram','sendMessage',{chat_id:o.chat_id,
    text:'🔔 یادآوری بررسی واریز آینه\n🏬 '+salon.name+'\n👩‍💼 '+rep.name+'\n📦 '+p.plan_name+'\n💰 '+fa(p.reported_amount)+' تومان\n🔎 '+p.payment_ref+'\n⚠️ فقط پس از تطبیق با گردش حساب بانکی خودت تأیید کن.',
    reply_markup:{inline_keyboard:[[{text:'✅ واریز را در بانک دیدم؛ فعال کن',callback_data:'sp:ok:'+p.id}],[{text:'❌ واریز تأیید نشد',callback_data:'sp:no:'+p.id}]]}});
   sent++;
  }catch(e){console.error('owner payment reminder failed',String(e).slice(0,160))}
 }
 return {id:p.id,owner_notified:sent>0};
}
export async function ownerPaymentCallback(ctx,query,send){
 if(ctx.p!=='telegram'||!String(query.data||'').startsWith('sp:'))return false;
 const db=ctx.db,chat=String(query.message?.chat?.id||query.from?.id||'');
 const owner=await get(db,"SELECT 1 FROM owner_chats WHERE platform='telegram' AND chat_id=?",chat);
 await send(ctx.env,'telegram','answerCallbackQuery',{callback_query_id:query.id}).catch(()=>{});
 if(!owner)return true;
 const [,op,id]=String(query.data).split(':');
 if(!['ok','no'].includes(op)||!/^[a-f0-9-]{36}$/.test(id||''))return true;
 const p=await get(db,"SELECT p.*,s.name,s.slug,s.settings,s.credit_limit,s.id salon_id,m.name marketer_name,l.chat_id marketer_chat FROM sales_payment_requests p JOIN salons s ON s.id=p.salon_id JOIN marketers m ON m.id=p.marketer_id LEFT JOIN sales_call_bot_links l ON l.marketer_id=m.id WHERE p.id=?",id);
 const say=async msg=>send(ctx.env,'telegram','sendMessage',{chat_id:chat,text:msg}).catch(()=>{});
 if(!p||p.status!=='pending'){await say('این درخواست قبلاً رسیدگی شده است؛ اقدام تکراری انجام نمی‌شود.');return true}
 if(op==='no'){
  const updated=await run(db,"UPDATE sales_payment_requests SET status='rejected',handled_by=?,handled_at=? WHERE id=? AND status='pending'",chat,Date.now(),id);
  if(updated.meta?.changes){
   await say('❌ واریز «'+p.name+'» رد شد. دسترسی پولی فعال نشد.');
   if(p.marketer_chat)await send(ctx.env,'telegram','sendMessage',{chat_id:p.marketer_chat,text:'❌ واریز اعلام‌شده برای «'+p.name+'» توسط مدیر تأیید نشد؛ برای اصلاح اطلاعات پرداخت با مشتری هماهنگ کن.'}).catch(()=>{});
  }return true;
 }
 // Only a bank-verified owner action is allowed to create a commercial entitlement.
 const claim=await run(db,"UPDATE sales_payment_requests SET status='processing' WHERE id=? AND status='pending'",id);
 if(!claim.meta?.changes){await say('درخواست قبلاً در حال پردازش است.');return true}
 try{
  const fresh=await get(db,'SELECT * FROM salons WHERE id=?',p.salon_id);
  const old=parse(fresh.settings);
  must(!subscriptionState(old).active,'اشتراک پولی از قبل فعال است',409);
  const gift=Number(p.image_credits);
  must(Number.isSafeInteger(gift)&&gift>0,'اعتبار رسمی این قرارداد معتبر نیست',409);
  const credits=await creditsOf(db,fresh);
  const now=Date.now(),subscription={id:uid(),status:'active',plan_id:p.plan_id,starts_at:now,expires_at:addPlanMonths(now,p.months),images_granted:gift,price_paid:p.reported_amount,plan_name:p.plan_name,payment_id:id};
  const next=JSON.stringify({...old,sales_trial:null,subscription,generation_enabled:true});
  // Trial's unused credits are not rolled into a paid plan. Keep already used debit accounting.
  const limit=credits.used+gift;
  const tx=await db.batch([
   db.prepare('UPDATE salons SET settings=?,credit_limit=? WHERE id=? AND settings=?').bind(next,limit,p.salon_id,fresh.settings),
   db.prepare("INSERT INTO credit_ledger(id,salon_id,amount,method,ref,by_who,limit_after,created_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM salons WHERE id=? AND settings=?)").bind(uid(),p.salon_id,limit-fresh.credit_limit,'subscription',subscription.id,'owner-bank-confirmed',limit,now,p.salon_id,next)
  ]);
  must(tx[0]?.meta?.changes===1&&tx[1]?.meta?.changes===1,'ثبت اشتراک همزمان تغییر کرده است',409);
  await run(db,"UPDATE sales_payment_requests SET status='approved',handled_at=?,handled_by=? WHERE id=? AND status='processing'",Date.now(),chat,id);
  await run(db,"UPDATE marketer_salons SET stage='won',bot_link_approved=1,updated_at=? WHERE salon_id=? AND marketer_id=?",Date.now(),p.salon_id,p.marketer_id);
  await run(db,"UPDATE sales_phone_leads SET status='won',sales_stage='won',last_outcome='won',completed_at=?,next_followup_at=NULL,updated_at=? WHERE linked_salon_id=? AND assigned_marketer_id=?",Date.now(),Date.now(),p.salon_id,p.marketer_id);
  await say('✅ واریز تأیید شد و اشتراک «'+p.name+'» فعال شد.\nپلن: '+p.plan_name+'\nمبلغ: '+fa(p.reported_amount)+' تومان\nشناسه: '+id.slice(0,8));
  if(p.marketer_chat)await send(ctx.env,'telegram','sendMessage',{chat_id:p.marketer_chat,text:'✅ واریز «'+p.name+'» تأیید و اشتراک فعال شد. اکنون آموزش و تحویل غیرحضوری را کامل کن.\n'+(ctx.env.APP_ORIGIN||'https://ayneh-mezon.site')+'/sales'}).catch(()=>{});
 }catch(e){
  await run(db,"UPDATE sales_payment_requests SET status='error',note=substr(note || ' | ' || ?,1,300),handled_at=? WHERE id=? AND status='processing'",String(e?.message||e).slice(0,110),Date.now(),id).catch(()=>{});
  await say('⚠️ تأیید مالی دریافت شد اما فعال‌سازی خودکار کامل نشد. در پنل مدیر بررسی کن؛ درخواست '+id.slice(0,8)+'؛ '+String(e?.message||e).slice(0,110));
 }return true;
}
export async function saveRemoteSetup(db,salon,values){
 const b={device_ready:values.device_ready===true?1:0,manager_trained:values.manager_trained===true?1:0,test_passed:values.test_passed===true?1:0,handed_over:values.handed_over===true?1:0,device_type:cut(values.device_type,60)};
 must(!b.handed_over||(b.device_ready&&b.manager_trained&&b.test_passed),'قبل از تحویل، دستگاه، آموزش مدیر و تست پرو باید تأیید شوند',409);
 must(!b.handed_over||subscriptionState(parse(salon.settings)).active,'تحویل تجاری نهایی فقط بعد از تأیید واریز توسط علی و فعال‌شدن اشتراک مجاز است',409);
 await run(db,"INSERT INTO sales_remote_setup(salon_id,device_ready,manager_trained,test_passed,handed_over,device_type,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(salon_id) DO UPDATE SET device_ready=excluded.device_ready,manager_trained=excluded.manager_trained,test_passed=excluded.test_passed,handed_over=excluded.handed_over,device_type=excluded.device_type,updated_at=excluded.updated_at",salon.id,b.device_ready,b.manager_trained,b.test_passed,b.handed_over,b.device_type,Date.now());
 return {...b,ok:true};
}
export async function remoteSetup(db,salonId){
 return await get(db,'SELECT device_ready,manager_trained,test_passed,handed_over,device_type,updated_at FROM sales_remote_setup WHERE salon_id=?',salonId)||{device_ready:0,manager_trained:0,test_passed:0,handed_over:0,device_type:''};
}
