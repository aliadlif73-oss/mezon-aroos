
import {uid,must,digits} from './domain.js';
import {call} from './telegram.js';
import {academyGate,academyStart} from './sales-academy.js';
import {beginFollowup,followupKeys,outcomeKeys,setOutcomePending,closeLead,addHistory,whenLabel,followupLabel,followupGuidance,defaultFollowupTime,scheduleFollowup,parseFollowupTime,showFollowupQueue} from './sales-followups.js';
const get=(db,sql,...x)=>db.prepare(sql).bind(...x).first();
const run=(db,sql,...x)=>db.prepare(sql).bind(...x).run();
const all=async(db,sql,...x)=>(await db.prepare(sql).bind(...x).all()).results;
const slice=(x,n)=>String(x??'').trim().slice(0,n);
export function canonicalPhone(v){
 let x=digits(String(v||'')).replace(/[\s\-().]/g,'');
 if(x.startsWith('0098'))x='0'+x.slice(4);
 if(x.startsWith('+98'))x='0'+x.slice(3);
 if(x.startsWith('98')&&x.length>11)x='0'+x.slice(2);
 must(/^(?:09\d{9}|0[1-8]\d{8,10})$/.test(x),'شماره تلفن معتبر ایران نیست',400);
 return x;
}
export function normalizeLead(row){
 must(row&&typeof row==='object','اطلاعات سرنخ معتبر نیست');
 const phone=canonicalPhone(row.phone);
 const salon_name=slice(row.salon_name||row.salon,100),contact_name=slice(row.contact_name||row.contact,80);
 must(salon_name.length>=2,'نام مزون برای شماره '+phone+' لازم است');
 return {phone,salon_name,contact_name,city:slice(row.city,80),note:slice(row.note,400)};
}
export async function importPhoneLeads(db,marketerId,items){
 must(Array.isArray(items)&&items.length>=1&&items.length<=500,'هر بار بین ۱ تا ۵۰۰ شماره وارد کن');
 const owner=await get(db,'SELECT id FROM marketers WHERE id=? AND active=1',marketerId);
 must(owner,'بازاریاب فعال انتخاب نشده است',404);
 let valid=[],errors=[],seen=new Set();
 for(let i=0;i<items.length;i++){
  try{const lead=normalizeLead(items[i]);if(seen.has(lead.phone)){errors.push({row:i+1,reason:'تکراری داخل فایل'});continue}seen.add(lead.phone);valid.push({i:i+1,...lead})}
  catch(e){errors.push({row:i+1,reason:slice(e.message,110)})}
 }
 let imported=0,duplicates=0;
 for(const lead of valid){
  const res=await run(db,"INSERT OR IGNORE INTO sales_phone_leads(id,phone,salon_name,contact_name,city,note,assigned_marketer_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'queued',?,?)",
   uid(),lead.phone,lead.salon_name,lead.contact_name,lead.city,lead.note,marketerId,Date.now(),Date.now());
  if(res.meta.changes===1)imported++;else duplicates++;
 }
 return {imported,duplicates,errors,received:items.length};
}
export async function leadCounts(db,marketerId=''){
 const clause=marketerId?' WHERE assigned_marketer_id=?':'';
 return all(db,'SELECT status,COUNT(*) n FROM sales_phone_leads'+clause+' GROUP BY status',...(marketerId?[marketerId]:[]));
}
export async function adminLeadList(db,limit=100){
 return all(db,"SELECT l.id,l.phone,l.salon_name,l.contact_name,l.city,l.note,l.status,l.last_outcome,l.short_report,l.assigned_marketer_id,l.claimed_at,l.completed_at,l.next_followup_at,l.followup_reason,l.followup_count,m.name marketer, (SELECT c.analysis FROM sales_call_reports c WHERE c.phone_lead_id=l.id ORDER BY c.created_at DESC LIMIT 1) ai_analysis, (SELECT c.status FROM sales_call_reports c WHERE c.phone_lead_id=l.id ORDER BY c.created_at DESC LIMIT 1) ai_state FROM sales_phone_leads l JOIN marketers m ON m.id=l.assigned_marketer_id ORDER BY l.created_at DESC LIMIT ?",Math.min(250,limit));
}
export async function activeLead(db,marketerId){
 return get(db,"SELECT * FROM sales_phone_leads WHERE assigned_marketer_id=? AND status IN ('active','awaiting_outcome') ORDER BY claimed_at LIMIT 1",marketerId);
}
export async function claimLead(db,marketerId){
 const existing=await activeLead(db,marketerId);
 if(existing)return {lead:existing,reused:true};
 const now=Date.now();
 // Overdue followups take priority over new uncalled contacts; never move unscheduled leads.
 const result=await run(db,"UPDATE sales_phone_leads SET status='active',claimed_at=?,updated_at=?,reminder_sent_at=NULL,followup_count=followup_count+CASE WHEN status='followup' THEN 1 ELSE 0 END WHERE id=(SELECT id FROM sales_phone_leads WHERE assigned_marketer_id=? AND (status='queued' OR (status='followup' AND next_followup_at<=?)) ORDER BY CASE WHEN status='followup' THEN 0 ELSE 1 END,CASE WHEN status='followup' THEN next_followup_at ELSE created_at END,id LIMIT 1) AND NOT EXISTS(SELECT 1 FROM sales_phone_leads WHERE assigned_marketer_id=? AND status IN ('active','awaiting_outcome')) AND (status='queued' OR (status='followup' AND next_followup_at<=?))",now,now,marketerId,now,marketerId,now);
 if(!result.meta.changes){
  const active=await activeLead(db,marketerId);
  return {lead:active||null,reused:!!active};
 }
 const lead=await activeLead(db,marketerId);
 if(lead)await addHistory(db,lead.id,marketerId,'assigned','پرونده برای تماس در اختیار بازاریاب قرار گرفت').catch(()=>{});
 return {lead,reused:false};
}
export const keyboard=(active=true,leadId='')=>({inline_keyboard:active?[
 [{text:'📝 ثبت گزارش کوتاه',callback_data:'sl:note:'+leadId.slice(0,8)},{text:'📵 پاسخ نداد',callback_data:'sl:noanswer:'+leadId.slice(0,8)}],
 [{text:'🤔 نیاز به فکر کردن',callback_data:'sf:r:thinking:'+leadId.slice(0,8)},{text:'⏰ بعداً تماس بگیرید',callback_data:'sf:r:callback:'+leadId.slice(0,8)}],
 [{text:'📆 درخواست دمو',callback_data:'sf:r:demo:'+leadId.slice(0,8)},{text:'💳 درخواست خرید',callback_data:'sf:c:won:'+leadId.slice(0,8)}],
 [{text:'❌ علاقه ندارد',callback_data:'sf:c:lost:'+leadId.slice(0,8)},{text:'🚫 شماره اشتباه',callback_data:'sl:invalid:'+leadId.slice(0,8)}],
 [{text:'⏭ دریافت شماره بعدی (پس از ثبت نتیجه)',callback_data:'sl:next'}],
 [{text:'🏬 مرکز فروش و مدیریت مزون',callback_data:'sr:menu'}],
 [{text:'🎓 آکادمی آموزش فروش',callback_data:'ac:open'}]
]:[[{text:'🏬 مرکز فروش و مدیریت مزون',callback_data:'sr:menu'}],[{text:'🎓 آکادمی آموزش فروش',callback_data:'ac:open'}],[{text:'📞 دریافت شماره بعدی',callback_data:'sl:next'}]]});
export const recordedKeyboard=leadId=>outcomeKeys(leadId);
export async function sendLead(ctx,lead,reused=false){
 if(!lead){await ctx.say('✅ شماره جدیدی در صف شما نمانده است. از مدیر بخواه شماره‌های تازه وارد کند.');return}
 const {chat,env}=ctx;
 const previous=await get(ctx.db,'SELECT analysis FROM sales_call_reports WHERE phone_lead_id=? AND status=\'success\' ORDER BY created_at DESC LIMIT 1',lead.id);
 let ai={};try{ai=JSON.parse(previous?.analysis||'{}')}catch{}
 await ctx.say((reused?'🔁 پرونده باز فعلی':lead.followup_count?'🔔 پیگیری سررسیدشده':'📞 شماره جدید')+'\n🏬 مزون: '+lead.salon_name+'\n👤 مخاطب: '+(lead.contact_name||'نامشخص')+'\n📍 شهر: '+(lead.city||'نامشخص')+'\n📱 تلفن: '+lead.phone+(lead.note?'\nℹ️ '+lead.note:'')+(lead.sales_stage&&lead.sales_stage!=='new'?'\n📊 مرحله فروش: '+({visited:'تماس برقرار شد',demo:'دمو ارائه شد',negotiation:'مذاکره',won:'پرداخت تأییدشده',lost:'عدم تمایل'}[lead.sales_stage]||lead.sales_stage):'')+(lead.followup_count?'\n🔁 تعداد نوبت‌های پیگیری: '+lead.followup_count:'')+(lead.followup_reason?'\n📌 علت تماس مجدد: '+(followupLabel[lead.followup_reason]||lead.followup_reason):'')+(lead.short_report?'\n📝 گزارش قبلی: '+lead.short_report.slice(0,350):'')+(ai.summary?'\n🤖 خلاصه تماس قبلی: '+String(ai.summary).slice(0,350):'')+'\n\nروی کارت مخاطب زیر بزن تا شماره در شماره‌گیر آیفون باز شود. پس از تماس، فایل ضبط‌شده را همین‌جا ارسال کن و گزارش کوتاه بنویس.\n\n⚠️ وضعیت تماس فقط با انتخاب دکمه یا ارسال فایل ثبت می‌شود.');
 await call(env,'telegram','sendContact',{chat_id:chat,phone_number:lead.phone,first_name:lead.contact_name||lead.salon_name,last_name:lead.contact_name?lead.salon_name:''});
 await ctx.say('عملیات برای «'+lead.salon_name+'»:',{reply_markup:lead.status==='awaiting_outcome'?outcomeKeys(lead.id):keyboard(true,lead.id)});
}
export async function receiveNext(ctx,marketerId){
 const gate=await academyGate(ctx.db,marketerId);
 if(gate.required&&!gate.passed){await ctx.say('🔒 آموزش فروش الزامی است. تا پایان آزمون صوتی فصل‌ها، شماره جدید قابل دریافت نیست.');await academyStart(ctx,marketerId);return {lead:null,training_required:true}}
 const result=await claimLead(ctx.db,marketerId);
 if(result.lead?.status==='awaiting_outcome'){await ctx.say('⚠️ برای پرونده فعلی هنوز نتیجه مکالمه ثبت نشده است. ابتدا یک وضعیت انتخاب کن؛ پیگیری بدون تاریخ قابل ثبت نیست.',{reply_markup:outcomeKeys(result.lead.id)});return result;}
 await sendLead(ctx,result.lead,result.reused);
 return result;
}
export async function activeForBot(ctx,marketerId){return activeLead(ctx.db,marketerId)}
export async function recordReceived(db,marketerId,leadId){
 if(!leadId)return false;
 return setOutcomePending(db,marketerId,leadId);
}
async function statusChange(ctx,rep,status,label,expected){
 const lead=await activeLead(ctx.db,rep.marketer_id);
 if(!lead){await ctx.say('شماره فعالی نداری. «شماره بعدی» را بزن.');return}
 if(lead.id.slice(0,8)!==expected){await ctx.say('این دکمه مربوط به پرونده قبلی است؛ از دکمه‌های پرونده فعلی استفاده کن.');return}
 if(status==='no_answer'){await beginFollowup(ctx.db,rep.marketer_id,lead.id,'no_answer');await ctx.say('📵 تماس پاسخ داده نشد. برای اینکه شماره گم نشود، زمان تماس مجدد را مشخص کن:',{reply_markup:followupKeys(lead.id)});return}
 await closeLead(ctx.db,rep.marketer_id,lead.id,'invalid');
 await ctx.say(label+' برای «'+lead.salon_name+'» ثبت شد.',{reply_markup:keyboard(false)});
}
export async function handleLeadCallback(ctx,query){
 if(ctx.p!=='telegram'||!query.data?.startsWith('sl:'))return false;
 const chat=String(query.message?.chat?.id||query.from?.id||'');
 const rep=await get(ctx.db,'SELECT l.marketer_id,m.name FROM sales_call_bot_links l JOIN marketers m ON m.id=l.marketer_id WHERE l.chat_id=? AND m.active=1',chat);
 await call(ctx.env,'telegram','answerCallbackQuery',{callback_query_id:query.id}).catch(()=>{});
 if(!rep)return true;
 ctx.chat=chat;ctx.say=(msg,extra={})=>call(ctx.env,'telegram','sendMessage',{chat_id:chat,text:msg,...extra});
 const [action,expected='']=query.data.slice(3).split(':');
 if(action==='next'){await receiveNext(ctx,rep.marketer_id);return true}
 if(action==='note'){
  let lead=await activeLead(ctx.db,rep.marketer_id);
  if(!lead||lead.id.slice(0,8)!==expected){lead=await get(ctx.db,"SELECT * FROM sales_phone_leads WHERE assigned_marketer_id=? AND substr(id,1,8)=? AND status IN ('awaiting_outcome','followup','won','lost')",rep.marketer_id,expected);}
  if(!lead){await ctx.say('این دکمه مربوط به پرونده قابل‌ویرایش نیست.');return true}
  await run(ctx.db,'UPDATE sales_call_bot_links SET awaiting_lead_id=? WHERE marketer_id=?',lead.id,rep.marketer_id);
  await ctx.say('📝 گزارش کوتاه تماس با «'+lead.salon_name+'» را در یک پیام بفرست؛ مثلاً: صحبت با خانم رضایی، دمو خواستند، سه‌شنبه تماس بگیرم.');
  return true;
 }
 if(action==='noanswer'){await statusChange(ctx,rep,'no_answer','📵 بی‌پاسخ',expected);return true}
 if(action==='invalid'){await statusChange(ctx,rep,'invalid','❌ شماره نامعتبر',expected);return true}
 return true;
}
export async function saveLeadNote(ctx,rep,textIn){
 const setting=await get(ctx.db,'SELECT awaiting_lead_id FROM sales_call_bot_links WHERE marketer_id=?',rep.marketer_id);
 const id=setting?.awaiting_lead_id;
 if(!id)return false;
 if(textIn.startsWith('/'))return false;
 const lead=await get(ctx.db,'SELECT id,salon_name,status FROM sales_phone_leads WHERE id=? AND assigned_marketer_id=?',id,rep.marketer_id);
 if(!lead||!['active','awaiting_outcome','followup','won','lost'].includes(lead.status)){await run(ctx.db,'UPDATE sales_call_bot_links SET awaiting_lead_id=NULL WHERE marketer_id=?',rep.marketer_id);return false}
 const note=slice(textIn,1500);
 must(note.length>=2,'متن گزارش را بنویس');
 await run(ctx.db,'UPDATE sales_phone_leads SET short_report=?,updated_at=? WHERE id=? AND assigned_marketer_id=?',note,Date.now(),id,rep.marketer_id);
 await run(ctx.db,'UPDATE sales_call_bot_links SET awaiting_lead_id=NULL WHERE marketer_id=?',rep.marketer_id);
 await addHistory(ctx.db,lead.id,rep.marketer_id,'note',note).catch(()=>{});
 await ctx.say('✅ یادداشت «'+lead.salon_name+'» ثبت شد.\n'+(lead.status==='awaiting_outcome'?'اکنون نتیجه مکالمه را انتخاب کن.':lead.status==='followup'?'پیگیری این مزون برای موعد مشخص برنامه‌ریزی شده است.':'فایل صوتی یا نتیجه تماس را ثبت کن.'),{reply_markup:lead.status==='awaiting_outcome'?outcomeKeys(lead.id):keyboard(lead.status==='active',lead.id)});
 return true;
}


// The sales follow-up buttons are separate from regular boutique bot callbacks.
export async function handleFollowupCallback(ctx,query){
 if(ctx.p!=='telegram'||!query.data?.startsWith('sf:'))return false;
 const chat=String(query.message?.chat?.id||query.from?.id||'');
 await call(ctx.env,'telegram','answerCallbackQuery',{callback_query_id:query.id}).catch(()=>{});
 const rep=await get(ctx.db,'SELECT l.marketer_id,m.name FROM sales_call_bot_links l JOIN marketers m ON m.id=l.marketer_id WHERE l.chat_id=? AND m.active=1',chat);
 if(!rep)return true;
 ctx.chat=chat;ctx.say=(msg,extra={})=>call(ctx.env,'telegram','sendMessage',{chat_id:chat,text:msg,...extra});
 const parts=query.data.split(':'),action=parts[1],prefix=parts[parts.length-1];
 const active=await activeLead(ctx.db,rep.marketer_id);
 // A reschedule can be requested directly from the reminder or the /followups queue,
 // even when a different new lead is active. The target must belong to this rep.
 if(action==='reschedule'){
  const target=await get(ctx.db,"SELECT id,salon_name,followup_reason FROM sales_phone_leads WHERE assigned_marketer_id=? AND substr(id,1,8)=? AND status='followup'",rep.marketer_id,prefix);
  if(!target){await ctx.say('این پیگیری دیگر برنامه‌ریزی‌شده نیست. /followups را بزن.');return true}
  await run(ctx.db,"UPDATE sales_call_bot_links SET awaiting_lead_id=?,awaiting_action=? WHERE marketer_id=?",target.id,'date:'+(followupLabel[target.followup_reason]?target.followup_reason:'callback'),rep.marketer_id);
  await ctx.say('📅 تغییر موعد پیگیری «'+target.salon_name+'»\nیک تاریخ و ساعت جدید انتخاب کن؛ موعد قبلی تا ثبت موفق تاریخ جدید حفظ می‌شود.',{reply_markup:followupKeys(target.id)});
  return true;
 }
 if(action==='r'||action==='c'){
  if(!active||active.id.slice(0,8)!==prefix){
   await ctx.say('این دکمه مربوط به پرونده فعال فعلی نیست. برای پرونده جدید /next را بزن.');
   return true;
  }
  if(action==='r'){
   const reason=parts[2];
   try{
    await beginFollowup(ctx.db,rep.marketer_id,active.id,reason);
    await ctx.say('📅 برای «'+active.salon_name+'»، علت پیگیری «'+(followupLabel[reason]||'پیگیری')+'» ثبت موقت شد.\n'+(followupGuidance[reason]||'')+'\nزمان دقیق تماس مجدد را انتخاب کن. بدون تاریخ، پرونده بسته نمی‌شود.',{reply_markup:followupKeys(active.id)});
   }catch(e){await ctx.say('⚠️ '+e.message)}
  }else{
   if(parts[2]==='won'){
    // A salesperson's intent to purchase is not bank-confirmed revenue.
    const now=Date.now();
    await run(ctx.db,"UPDATE sales_phone_leads SET status='followup',sales_stage='negotiation',last_outcome='purchase_requested',next_followup_at=?,followup_reason='callback',updated_at=? WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome')",now+86400000,now,active.id,rep.marketer_id);
    await run(ctx.db,'UPDATE sales_call_bot_links SET awaiting_lead_id=NULL,awaiting_action=NULL WHERE marketer_id=?',rep.marketer_id);
    await addHistory(ctx.db,active.id,rep.marketer_id,'purchase_requested','مشتری آماده خرید است؛ هنوز پرداخت تأیید نشده').catch(()=>{});
    await ctx.say('💳 «'+active.salon_name+'» برای خرید ابراز آمادگی کرده، اما هنوز فروش قطعی نیست.\nبرای ایجاد پرونده و ثبت خرید مستقیم دکمه زیر را بزن. تأیید پرداخت فقط با علی است.',{reply_markup:{inline_keyboard:[[{text:'🏬 ساخت پرونده / خرید مستقیم',callback_data:'sr:from:'+active.id.slice(0,8)}],[{text:'📞 دریافت شماره بعدی',callback_data:'sl:next'}]]}});
    return true;
   }
   try{
    await closeLead(ctx.db,rep.marketer_id,active.id,parts[2]);
    await ctx.say('✅ نتیجه قطعی برای «'+active.salon_name+'» ذخیره شد. برای ادامه:',{reply_markup:keyboard(false)});
   }catch(e){await ctx.say('⚠️ '+e.message)}
  }
  return true;
 }
 const pending=await get(ctx.db,'SELECT awaiting_lead_id,awaiting_action FROM sales_call_bot_links WHERE marketer_id=?',rep.marketer_id);
 const target=pending?.awaiting_lead_id?await get(ctx.db,"SELECT id,salon_name,status FROM sales_phone_leads WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome','followup')",pending.awaiting_lead_id,rep.marketer_id):null;
 if(!target||target.id.slice(0,8)!==prefix||!pending.awaiting_action?.startsWith('date:')){
  await ctx.say('این انتخاب زمان برای پرونده فعلی معتبر نیست. از دکمه تازه یا /followups استفاده کن.');
  return true;
 }
 const reason=pending.awaiting_action.slice(5);
 if(action==='t'){
  const days=Number(parts[2]),hour=Number(parts[3]);
  if(![1,2,3,7].includes(days)||![10,15].includes(hour)){await ctx.say('زمان از پیش تعریف‌شده معتبر نیست');return true}
  try{
   const due=defaultFollowupTime(days,hour);
   await scheduleFollowup(ctx.db,rep.marketer_id,target.id,reason,due);
   await ctx.say('✅ «'+target.salon_name+'» برای پیگیری در '+whenLabel(due)+' ثبت شد.\nدر موعد مقرر یادآوری تلگرام ارسال می‌شود و این مزون در اولویت شماره‌دهی قرار می‌گیرد.',{reply_markup:keyboard(false)});
  }catch(e){await ctx.say('⚠️ '+e.message)}
  return true;
 }
 if(action==='custom'){await ctx.say('📅 تاریخ شمسی و ساعت به وقت تهران را در یک پیام بفرست.\nمثال: ۱۴۰۵/۰۹/۱۸ ۱۴:۳۰\nیا تاریخ میلادی: 2026-12-09 14:30\n\nساعت مجاز ۸ تا ۲۱ و حداکثر ۱۲۰ روز آینده است.');return true}
 if(action==='cancel'){
  await run(ctx.db,"UPDATE sales_call_bot_links SET awaiting_lead_id=NULL,awaiting_action='' WHERE marketer_id=?",rep.marketer_id);
  await ctx.say(target.status==='followup'?'❎ تغییر زمان لغو شد؛ موعد قبلی همچنان معتبر است.':'انتخاب زمان لغو شد؛ پرونده همچنان باز است. یکی از نتایج تماس را مشخص کن.',target.status==='followup'?{}:{reply_markup:outcomeKeys(target.id)});
  return true;
 }
 return true;
}
export async function handleFollowupText(ctx,rep,textIn){
 const pending=await get(ctx.db,'SELECT awaiting_lead_id,awaiting_action FROM sales_call_bot_links WHERE marketer_id=?',rep.marketer_id);
 if(!pending?.awaiting_action?.startsWith('date:'))return false;
 if(textIn.startsWith('/'))return false;
 const lead=await get(ctx.db,"SELECT id,salon_name,status FROM sales_phone_leads WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome','followup')",pending.awaiting_lead_id,rep.marketer_id);
 if(!lead){
  await run(ctx.db,"UPDATE sales_call_bot_links SET awaiting_lead_id=NULL,awaiting_action='' WHERE marketer_id=?",rep.marketer_id);
  await ctx.say('پرونده موردنظر دیگر قابل برنامه‌ریزی نیست؛ دوباره /next یا /followups را بزن.');
  return true;
 }
 try{
  const due=parseFollowupTime(textIn);
  await scheduleFollowup(ctx.db,rep.marketer_id,lead.id,pending.awaiting_action.slice(5),due);
  await ctx.say('✅ پیگیری «'+lead.salon_name+'» در '+whenLabel(due)+' ثبت شد. در زمان مقرر یادآوری دریافت می‌کنی.',{reply_markup:keyboard(false)});
 }catch(e){await ctx.say('⚠️ '+e.message+'\nدوباره تاریخ و ساعت را بفرست یا از دکمه‌های زمان استفاده کن.',{reply_markup:followupKeys(lead.id)})}
 return true;
}
