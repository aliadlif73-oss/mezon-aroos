
import {uid,digits,must} from './domain.js';
import {call} from './telegram.js';
const get=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const all=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results;
const OFFSET=210*60000; // Iran Standard Time UTC+03:30, no DST since 2022
const fmtDate=new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'});
const persianParts=new Intl.DateTimeFormat('en-US-u-ca-persian',{timeZone:'UTC',year:'numeric',month:'numeric',day:'numeric'});
const nowMs=()=>Date.now();
const state=(id,reason)=>({leadId:id,reason});
const validReason=['no_answer','thinking','busy','demo','callback','other'];
const outcomes=['won','lost','invalid'];
const safe=s=>String(s||'').trim().slice(0,500);
export const followupLabel={no_answer:'پاسخ نداد',thinking:'فرصت برای تصمیم‌گیری',busy:'الان فرصت ندارند',demo:'ارسال دمو و پیگیری',callback:'درخواست تماس مجدد',other:'سایر'};
export const outcomeLabel={won:'فروش موفق',lost:'عدم تمایل قطعی',invalid:'شماره اشتباه'};
export const followupGuidance={
 no_answer:'پیشنهاد داخلی: یک روز کاری بعد تماس بگیر؛ این فقط پیشنهاد است، نه زمانی که مشتری تأیید کرده.',
 thinking:'اگر مشتری زمان نداده، پیشنهاد داخلی ۳ روز بعد است؛ اول از مشتری بپرس چه روز و ساعتی برای تصمیم‌گیری مناسب‌تر است.',
 busy:'از مخاطب ساعت مناسبش را بپرس؛ زمان انتخابی خودت را به‌عنوان توافق مشتری ثبت نکن.',
 demo:'بعد از ارسال لینک یا فایل دمو، زمان پیگیری را با مشتری هماهنگ کن.',
 callback:'زمان درخواست‌شده توسط مشتری را دقیق وارد کن، نه یک زمان فرضی.',
 other:'علت و زمان پیگیری را در گزارش کوتاه تماس ثبت کن.'
};
export const whenLabel=(ms)=>ms?fmtDate.format(ms):'نامشخص';
export function defaultFollowupTime(days,hour,now=nowMs()){
 const local=new Date(now+OFFSET),day=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate());
 return day+days*86400000+hour*3600000-OFFSET;
}
function persianDateParts(ms){
 const p=persianParts.formatToParts(new Date(ms));const result={};
 for(const x of p)if(['year','month','day'].includes(x.type))result[x.type]=Number(x.value);
 return result;
}
function jalaliDate(y,m,d){
 const from=Date.UTC(y+620,0,1),to=Date.UTC(y+623,0,1);
 let lo=Math.floor(from/86400000),hi=Math.floor(to/86400000);
 while(lo<=hi){
  const mid=Math.floor((lo+hi)/2),p=persianDateParts(mid*86400000);
  const a=p.year*10000+p.month*100+p.day,target=y*10000+m*100+d;
  if(a<target)lo=mid+1;else if(a>target)hi=mid-1;else return mid*86400000;
 }
 throw Error('تاریخ شمسی معتبر نیست');
}
export function parseFollowupTime(input,now=nowMs()){
 const raw=digits(String(input||'')).trim().replace(/[٠-٩]/g,x=>'٠١٢٣٤٥٦٧٨٩'.indexOf(x));
 const m=/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(raw);
 must(m,'زمان را مثل ۱۴۰۵/۰۹/۱۸ ۱۴:۳۰ یا 2026-12-09 14:30 بنویس',400);
 const [year,month,day,hour,minute]=m.slice(1).map(Number);
 must(month>=1&&month<=12&&day>=1&&day<=31&&hour>=8&&hour<=21&&minute>=0&&minute<60,'تاریخ/ساعت معتبر نیست؛ ساعت بین ۸ تا ۲۱ باشد',400);
 let utcDate;
 if(year>=1350&&year<=1500){
  utcDate=jalaliDate(year,month,day);
 }else{
  must(year>=2025&&year<=2100,'سال معتبر نیست',400);
  utcDate=Date.UTC(year,month-1,day);
  const iso=new Date(utcDate);
  must(iso.getUTCFullYear()===year&&iso.getUTCMonth()===month-1&&iso.getUTCDate()===day,'تاریخ میلادی معتبر نیست',400);
 }
 const ms=utcDate+hour*3600000+minute*60000-OFFSET;
 must(ms>=now+5*60000,'زمان پیگیری باید حداقل پنج دقیقه بعد باشد',400);
 must(ms<=now+120*86400000,'زمان پیگیری نباید بیش از ۱۲۰ روز آینده باشد',400);
 return ms;
}
export async function addHistory(db,leadId,marketerId,event,description='',dueAt=null,now=nowMs()){
 await run(db,'INSERT INTO sales_phone_history(id,lead_id,marketer_id,event,description,due_at,created_at) VALUES(?,?,?,?,?,?,?)',uid(),leadId,marketerId,event,safe(description),dueAt,now);
}
export async function beginFollowup(db,marketerId,leadId,reason){
 must(validReason.includes(reason),'علت پیگیری معتبر نیست',400);
 const lead=await get(db,"SELECT id,status FROM sales_phone_leads WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome')",leadId,marketerId);
 must(lead,'پرونده فعالی برای تعیین پیگیری وجود ندارد',409);
 const upd=await run(db,'UPDATE sales_call_bot_links SET awaiting_lead_id=?,awaiting_action=? WHERE marketer_id=?',leadId,'date:'+reason,marketerId);
 must(upd.meta?.changes===1,'اتصال تلگرام بازاریاب پیدا نشد',409);
 return state(leadId,reason);
}
export const followupKeys=id=>({inline_keyboard:[
 [{text:'فردا ۱۰ صبح',callback_data:'sf:t:1:10:'+id.slice(0,8)},{text:'فردا ۱۵',callback_data:'sf:t:1:15:'+id.slice(0,8)}],
 [{text:'۲ روز بعد ۱۰',callback_data:'sf:t:2:10:'+id.slice(0,8)},{text:'۳ روز بعد ۱۵',callback_data:'sf:t:3:15:'+id.slice(0,8)}],
 [{text:'۷ روز بعد ۱۰',callback_data:'sf:t:7:10:'+id.slice(0,8)},{text:'📅 تاریخ و ساعت دلخواه',callback_data:'sf:custom:'+id.slice(0,8)}],
 [{text:'❌ انصراف از تنظیم',callback_data:'sf:cancel:'+id.slice(0,8)}]
]});
export async function scheduleFollowup(db,marketerId,leadId,reason,due,now=nowMs()){
 must(validReason.includes(reason),'علت پیگیری نامعتبر است',400);
 must(Number.isFinite(due)&&due>=now+5*60000&&due<=now+120*86400000,'زمان پیگیری نامعتبر است',400);
 const lead=await get(db,"SELECT id,status FROM sales_phone_leads WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome','followup')",leadId,marketerId);
 must(lead,'این پرونده بسته شده یا به بازاریاب دیگری تعلق دارد',409);
 const result=await run(db,"UPDATE sales_phone_leads SET status='followup',last_outcome=?,followup_reason=?,next_followup_at=?,reminder_sent_at=NULL,completed_at=?,updated_at=? WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome','followup')",reason,reason,due,now,now,leadId,marketerId);
 must(result.meta?.changes===1,'امکان ذخیره پیگیری وجود ندارد',409);
 await run(db,'UPDATE sales_call_bot_links SET awaiting_lead_id=NULL,awaiting_action=\'\' WHERE marketer_id=?',marketerId);
 await addHistory(db,leadId,marketerId,lead.status==='followup'?'followup_rescheduled':'followup_scheduled',followupLabel[reason],due,now);
 return {due,reason};
}
export async function closeLead(db,marketerId,leadId,outcome,now=nowMs()){
 must(outcomes.includes(outcome),'وضعیت نهایی معتبر نیست',400);
 const result=await run(db,"UPDATE sales_phone_leads SET status=?,last_outcome=?,next_followup_at=NULL,followup_reason='',reminder_sent_at=NULL,completed_at=?,updated_at=? WHERE id=? AND assigned_marketer_id=? AND status IN ('active','awaiting_outcome')",
 outcome==='won'?'won':outcome==='invalid'?'invalid':'lost',outcome,now,now,leadId,marketerId);
 must(result.meta?.changes===1,'پرونده فعال پیدا نشد',409);
 await run(db,"UPDATE sales_call_bot_links SET awaiting_lead_id=NULL,awaiting_action='' WHERE marketer_id=?",marketerId);
 await addHistory(db,leadId,marketerId,'closed',outcomeLabel[outcome],null,now);
}
export async function setOutcomePending(db,marketerId,leadId,now=nowMs()){
 const result=await run(db,"UPDATE sales_phone_leads SET status='awaiting_outcome',last_outcome='recorded',completed_at=?,updated_at=? WHERE id=? AND assigned_marketer_id=? AND status='active'",now,now,leadId,marketerId);
 if(result.meta?.changes)await addHistory(db,leadId,marketerId,'audio_received','فایل ضبط تماس ثبت شد؛ انتخاب نتیجه تماس الزامی است',null,now);
 return !!result.meta?.changes;
}
export const outcomeKeys=id=>({inline_keyboard:[
 [{text:'🤔 نیاز به فکر کردن',callback_data:'sf:r:thinking:'+id.slice(0,8)},{text:'📵 پاسخ نداد',callback_data:'sf:r:no_answer:'+id.slice(0,8)}],
 [{text:'📆 درخواست دمو',callback_data:'sf:r:demo:'+id.slice(0,8)},{text:'⏰ بعداً تماس بگیرید',callback_data:'sf:r:callback:'+id.slice(0,8)}],
 [{text:'✅ فروش موفق',callback_data:'sf:c:won:'+id.slice(0,8)},{text:'❌ تمایل ندارد',callback_data:'sf:c:lost:'+id.slice(0,8)}],
 [{text:'🚫 شماره اشتباه',callback_data:'sf:c:invalid:'+id.slice(0,8)},{text:'📝 گزارش کوتاه',callback_data:'sl:note:'+id.slice(0,8)}]
]});
export async function showFollowupQueue(ctx,marketerId,now=nowMs()){
 const leads=await all(ctx.db,"SELECT id,salon_name,contact_name,phone,next_followup_at,followup_reason FROM sales_phone_leads WHERE assigned_marketer_id=? AND status='followup' ORDER BY next_followup_at ASC LIMIT 15",marketerId);
 if(!leads.length){await ctx.say('✅ هیچ پیگیری برنامه‌ریزی‌شده‌ای باقی نمانده است.');return}
 await ctx.say('📅 برنامه پیگیری شما (۱۵ مورد اول):\n\n'+leads.map((x,i)=>(i+1)+'. '+x.salon_name+' | '+x.phone+'\n'+(x.next_followup_at<=now?'🔴 معوق: ':'⏰ ')+whenLabel(x.next_followup_at)+' | '+(followupLabel[x.followup_reason]||'پیگیری')).join('\n\n')+'\n\n/next برای گرفتن شماره بعدی؛ پیگیری‌های سررسیدشده اولویت دارند.',{reply_markup:{inline_keyboard:[...leads.slice(0,12).map(x=>[{text:'📅 تغییر موعد '+x.salon_name.slice(0,21),callback_data:'sf:reschedule:'+x.id.slice(0,8)}]),[{text:'📞 تماس با پیگیری‌های سررسیدشده',callback_data:'sl:next'}]]}});
}
export async function followupStats(db,marketerId='',now=nowMs()){
 const where=marketerId?' AND assigned_marketer_id=?':'';
 const args=marketerId?[marketerId]:[];
 const total=await get(db,"SELECT COUNT(*) total,SUM(CASE WHEN next_followup_at<=? THEN 1 ELSE 0 END) overdue,SUM(CASE WHEN next_followup_at>? AND next_followup_at<? THEN 1 ELSE 0 END) next_day FROM sales_phone_leads WHERE status='followup'"+where,
 now,now,now+86400000,...args);
 return {total:Number(total?.total||0),overdue:Number(total?.overdue||0),next_day:Number(total?.next_day||0)};
}
export async function tickSalesFollowups(env,now=nowMs()){
 if(!env.DB||!env.TELEGRAM_BOT_TOKEN)return {sent:0};
 const due=await all(env.DB,"SELECT l.id,l.salon_name,l.contact_name,l.phone,l.next_followup_at,l.followup_reason,l.short_report,l.assigned_marketer_id,b.chat_id FROM sales_phone_leads l JOIN sales_call_bot_links b ON b.marketer_id=l.assigned_marketer_id JOIN marketers m ON m.id=l.assigned_marketer_id WHERE m.active=1 AND b.chat_id IS NOT NULL AND l.status='followup' AND l.next_followup_at<=? AND l.reminder_sent_at IS NULL ORDER BY l.next_followup_at ASC LIMIT 30",now);
 let sent=0;
 for(const x of due){
  const result=await run(env.DB,"UPDATE sales_phone_leads SET reminder_sent_at=? WHERE id=? AND status='followup' AND next_followup_at=? AND reminder_sent_at IS NULL",now,x.id,x.next_followup_at);
  if(!result.meta?.changes)continue;
  try{
   await call(env,'telegram','sendMessage',{chat_id:x.chat_id,text:'⏰ موعد پیگیری مزون رسید!\n🏬 '+x.salon_name+'\n👤 '+(x.contact_name||'نامشخص')+'\n📱 '+x.phone+'\n📅 '+whenLabel(x.next_followup_at)+'\n📌 '+(followupLabel[x.followup_reason]||'پیگیری')+(x.short_report?'\n📝 گزارش قبلی: '+x.short_report.slice(0,240):'')+'\n\n/next را بزن؛ این پرونده در صف اولویت دارد.',reply_markup:{inline_keyboard:[[{text:'📞 دریافت پیگیری',callback_data:'sl:next'},{text:'📅 تغییر موعد',callback_data:'sf:reschedule:'+x.id.slice(0,8)}]]}});
   sent++;
   await addHistory(env.DB,x.id,x.assigned_marketer_id,'reminder_sent','یادآوری پیگیری برای بازاریاب ارسال شد',x.next_followup_at,now).catch(()=>{});
  }catch(e){
   // Restoring NULL permits a later retry; Telegram may already have delivered it if response timed out.
   await run(env.DB,"UPDATE sales_phone_leads SET reminder_sent_at=NULL WHERE id=? AND status='followup' AND reminder_sent_at=?",x.id,now).catch(()=>{});
   console.error('follow-up reminder failed',String(e.message||e).slice(0,120));
  }
 }
 return {sent};
}

export async function leadHistory(db,leadId,marketerId=''){
 const clause=marketerId?' AND l.assigned_marketer_id=?':'';
 const args=marketerId?[leadId,marketerId]:[leadId];
 const lead=await get(db,'SELECT l.id,l.salon_name,l.contact_name,l.phone,l.status,l.followup_reason,l.next_followup_at,l.followup_count,l.short_report FROM sales_phone_leads l WHERE l.id=?'+clause,...args);
 must(lead,'پرونده موردنظر پیدا نشد',404);
 const history=await all(db,'SELECT event,description,due_at,created_at FROM sales_phone_history WHERE lead_id=? ORDER BY created_at DESC LIMIT 100',leadId);
 const calls=await all(db,'SELECT id,status,created_at,duration_seconds,analysis FROM sales_call_reports WHERE phone_lead_id=? ORDER BY created_at DESC LIMIT 25',leadId);
 return {lead,history,calls};
}

export async function showCurrentHistory(ctx,marketerId){
 const lead=await get(ctx.db,"SELECT id,salon_name,phone FROM sales_phone_leads WHERE assigned_marketer_id=? AND status IN ('active','awaiting_outcome') ORDER BY claimed_at LIMIT 1",marketerId);
 if(!lead){await ctx.say('پرونده فعالی وجود ندارد. ابتدا /next را بزن.');return}
 const d=await leadHistory(ctx.db,lead.id,marketerId);
 const events=d.history.map(x=>'• '+whenLabel(x.created_at)+' — '+x.description+(x.due_at?' | موعد: '+whenLabel(x.due_at):'')).slice(0,12);
 const calls=d.calls.slice(0,5).map(x=>{let a={};try{a=JSON.parse(x.analysis||'{}')}catch{}return '🎧 '+whenLabel(x.created_at)+' — '+String(a.summary||x.status).slice(0,220)});
 await ctx.say(('📂 سابقه مزون «'+lead.salon_name+'»\n'+lead.phone+'\n\n'+[...events,...calls].join('\n')+'\n\nآخرین یادداشت: '+(d.lead.short_report||'ثبت نشده')).slice(0,3800));
}
