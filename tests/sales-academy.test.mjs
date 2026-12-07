import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeChapter,parseGrade,PASS_SCORE,extractAcademyGrade} from '../worker/sales-academy.js';
const sample={
 chapter_no:1,title:'فصل شناخت مشتری مزون',
 source_title:'منبع آموزشی مورد تأیید مدیر',
 source_text:'هدف این فصل، گوش دادن دقیق به نیاز مسئول مزون و پرسیدن سؤال اکتشافی قبل از معرفی امکانات آینه است. ابتدا باید نوع مشتری و فرایند مراجعه را بفهمیم. سپس فقط ویژگی مرتبط را معرفی و گام بعدی مناسب پیشنهاد کنیم. از وعده‌های اثبات نشده درباره افزایش فروش پرهیز شود.',
 audio_duration:240,
 questions:[
  {customer:'قیمت برای مزون ما بالاست؛ چرا باید این هزینه را پرداخت کنیم؟',ideal_answer:'ابتدا دغدغه قیمت را تأیید کن و بپرس تعداد مراجعات و مشکل فعلی پرو لباس چیست، سپس دمو پیشنهاد بده.',criteria:['همدلی','سؤال اکتشافی']},
  {customer:'الان وقت ندارم؛ چرا باید به صحبت شما گوش بدهم؟',ideal_answer:'وقت مشتری را محترم بشمار و زمان کوتاه و مشخصی برای تماس مجدد پیشنهاد بده بدون فشار.',criteria:['احترام به زمان','درخواست زمان دقیق']},
  {customer:'مگر هوش مصنوعی واقعاً نتیجه قابل‌استفاده دارد؟',ideal_answer:'دقت را تضمین نکن، توضیح بده خروجی صرفاً پیش‌نمایش است و دمو واقعی پیشنهاد کن.',criteria:['صداقت درباره محدودیت','پیشنهاد دمو']}
 ]};
test('academy source and rubric required before chapter publication',()=>{
 assert.equal(PASS_SCORE,70);
 assert.equal(normalizeChapter(sample).questions.length,3);
 assert.throws(()=>normalizeChapter({...sample,questions:[sample.questions[0]]}));
 assert.throws(()=>normalizeChapter({...sample,source_text:'خیلی کوتاه'}));
 assert.throws(()=>normalizeChapter({...sample,audio_duration:2}));
});
test('voice scoring checks contract and bounds',()=>{
 assert.equal(parseGrade(JSON.stringify({transcript:'سلام وقت شما بخیر، ممنون از سؤال شما.',score:73,feedback:'محتوا منطبق با معیار است'})).score,73);
 assert.throws(()=>parseGrade(JSON.stringify({transcript:'پاسخی وجود نداشت',score:120,feedback:'این امتیاز معتبر نیست'})));
 assert.throws(()=>parseGrade('not valid json'));
});
test('bot is gated before any sales number can be claimed',()=>{
 const sales=readFileSync(new URL('../worker/sales-leads.js',import.meta.url),'utf8');
 const bot=readFileSync(new URL('../worker/sales-call-ai.js',import.meta.url),'utf8');
 const router=readFileSync(new URL('../worker/telegram.js',import.meta.url),'utf8');
 const schema=readFileSync(new URL('../drizzle/0034_sales_academy.sql',import.meta.url),'utf8');
 assert.match(sales,/export async function receiveNext[\s\S]*academyGate[\s\S]*claimLead/);
 assert.match(bot,/academyMessage\(ctx,m,textIn/);
 assert.match(bot,/academyGate\(ctx.db,rep.marketer_id\)/);
 assert.match(router,/academyCallback\(ctx,u.callback_query\)/);
 assert.match(schema,/UNIQUE\(marketer_id,telegram_file_unique_id\)/);
});

test('KIE grade response accepts structured content and rejects provider errors',()=>{
 const grade={transcript:'سلام، وقت شما بخیر. برای معرفی تماس گرفتم.',score:82,feedback:'پاسخ مناسب و محترمانه است',missed:'',better_answer:''};
 const wrap=content=>({choices:[{message:{content},finish_reason:'stop'}]});
 assert.equal(extractAcademyGrade(wrap(JSON.stringify(grade))).score,82);
 assert.equal(extractAcademyGrade(wrap(grade)).score,82);
 assert.equal(extractAcademyGrade(wrap([{type:'text',text:JSON.stringify(grade)}])).score,82);
 assert.throws(()=>extractAcademyGrade({code:429,msg:'error'}),/429/);
 assert.throws(()=>extractAcademyGrade(wrap('not valid JSON')));
 assert.throws(()=>extractAcademyGrade(wrap({...grade,score:null})));
 assert.throws(()=>extractAcademyGrade({choices:[{message:{content:JSON.stringify(grade)},finish_reason:'length'}]}));
});
