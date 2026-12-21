import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeChapter,parseGrade,PASS_SCORE,extractAcademyGrade,uploadAcademyAudio,requestAcademyGrade,transcribeAcademyAudio,gradeAcademyTranscript,BOOK_CHAPTERS} from '../worker/sales-academy.js';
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

test('academy sends typed Telegram audio through KIE upload and documented chat format',async()=>{
 const env={KIE_API_KEY:'test-only'};
 const audioUrl='https://tempfile.redpandaai.co/test/voice.ogg';
 const url=await uploadAcademyAudio(env,new Uint8Array([1,2,3]),'audio/ogg; codecs=opus',async(u,opt)=>{
  assert.equal(u,'https://kieai.redpandaai.co/api/file-stream-upload');
  assert.match(opt.body.get('file').name,/\.ogg$/);assert.equal(opt.body.get('file').type,'audio/ogg');
  return Response.json({success:true,code:200,data:{downloadUrl:audioUrl}});
 });
 assert.equal(url,audioUrl);
 const grade={transcript:'سلام، وقت شما بخیر. برای معرفی تماس گرفتم.',score:82,feedback:'پاسخ مناسب و محترمانه است',missed:'',better_answer:''};let completed=false;
 const result=await requestAcademyGrade(env,url,'test',async(u,opt)=>{
  assert.equal(u,'https://api.kie.ai/gemini-3.1-pro/v1/chat/completions');
  const p=JSON.parse(opt.body);assert.equal(p.stream,false);assert.equal(p.messages[0].content[1].image_url.url,audioUrl);assert.equal(p.response_format,undefined);
  return Response.json({choices:[{message:{content:JSON.stringify(grade)},finish_reason:'stop'}]});
 },()=>{completed=true});
 assert.equal(result.score,82);assert.equal(completed,true);
 await assert.rejects(requestAcademyGrade(env,url,'test',async()=>Response.json({code:400,msg:'unsupported format'})),/unsupported format/);
});

test('academy transcribes Persian OGG with Workers AI and sends only text for grading',async()=>{
 const bytes=new Uint8Array(1024);bytes.set([79,103,103,83]);
 const transcript='سلام وقت شما بخیر، سی ثانیه فرصت می‌دهید؟';
 const env={KIE_API_KEY:'test-only',AI:{run:async(model,input)=>{
  assert.equal(model,'@cf/openai/whisper-large-v3-turbo');assert.equal(input.language,'fa');assert.equal(input.task,'transcribe');assert.equal(atob(input.audio).slice(0,4),'OggS');
  return {text:transcript};
 }}};
 assert.equal(await transcribeAcademyAudio(env,bytes),transcript);
 const grade=await gradeAcademyTranscript(env,transcript,'rubric',async(u,opt)=>{
  const p=JSON.parse(opt.body);assert.equal(p.messages[0].role,'system');
  assert.equal(JSON.parse(p.messages[1].content).transcript,transcript);
  assert.ok(!opt.body.includes('image_url'));
  return Response.json({choices:[{message:{content:JSON.stringify({transcript,score:80,feedback:'پاسخ مناسب است',missed:'',better_answer:''})}}]});
 });
 assert.equal(grade.score,80);assert.equal(grade.transcript,transcript);
 await assert.rejects(transcribeAcademyAudio({AI:{run:async()=>({text:''})}},bytes));
});

test('academy evaluates short voice answers and does not hard-lock on duration or uncertain grades',()=>{
 const short=parseGrade({transcript:'بله',score:15,feedback:'نیاز به توضیح بیشتر دارد',missed:'نیازسنجی',better_answer:'ابتدا سؤال بپرس'});
 assert.equal(short.score,15);
 const source=readFileSync(new URL('../worker/sales-academy.js',import.meta.url),'utf8');
  assert.equal(source.includes('media.duration)>=10'),false);
  assert.ok(source.includes('superseded by newer answer'));
  assert.ok(source.includes('created_at=?'));
  assert.ok(source.includes('await question(ctx,c,p.question_idx+1)'));
  assert.ok(source.includes('await question(ctx,c,0)'));
});


test('chapters 4-9 are prebuilt from the supplied book; admin only uploads the matching podcast',()=>{
 const ui=readFileSync(new URL('../worker/ui.js',import.meta.url),'utf8');
 const sales=readFileSync(new URL('../worker/sales.js',import.meta.url),'utf8');
 for(let n=4;n<=9;n++){
  const ch=BOOK_CHAPTERS[n];
  assert.ok(ch, 'chapter '+n+' exists');
  assert.ok(ch.title.length>=3);
  assert.ok(ch.source_title.includes('Cold Calling Sucks'));
  assert.ok(ch.source_text.length>=120);
  assert.equal(ch.questions.length,3);
  assert.equal(normalizeChapter({chapter_no:n,...ch,audio_duration:120,published:false}).questions.length,3);
  for(const q of ch.questions){
   assert.ok(q.customer.length>=15);
   assert.ok(q.ideal_answer.length>=30);
   assert.ok(q.criteria.length>=2);
  }
 }
 assert.match(sales,/adminChapters\(db\)/);
 assert.match(ui,/آزمون آماده از متن کتاب/);
 assert.match(ui,/فقط فایل پادکست این فصل را بارگذاری کن/);
 assert.doesNotMatch(ui,/sourceText=el\('textarea'/);
 assert.doesNotMatch(ui,/draft-questions/);
 assert.doesNotMatch(ui,/ابتدا متن فصل و آزمون را ثبت کن/);
 assert.match(ui,/\/api\/sales\/admin\/academy\/audio/);
});

test('academy grading falls back to Workers AI when KIE returns HTTP 500',async()=>{
 const transcript='سلام، اول درباره مشکل پرو لباس سؤال می‌پرسم و بعد دمو پیشنهاد می‌کنم.';
 const grade={transcript,score:84,feedback:'پاسخ مرتبط با فصل بود',missed:'',better_answer:'سؤال بپرس و سپس دمو پیشنهاد کن'};
 let fallback=0;
 const env={KIE_API_KEY:'test-only',AI:{run:async(model,input)=>{
  fallback++;
  assert.equal(model,'@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(input.messages[1].content,JSON.stringify({transcript}));
  return {response:JSON.stringify(grade)};
 }}};
 const result=await gradeAcademyTranscript(env,transcript,'Only grade by supplied book',async()=>Response.json({code:500,msg:'internal error, please try again later'},{status:500}));
 assert.equal(result.score,84);assert.equal(result.transcript,transcript);assert.equal(fallback,1);
});

test('academy grading falls back on timeout without forcing another voice',async()=>{
 const transcript='برای شناخت نیاز ابتدا سؤال می‌پرسم.';
 const grade={transcript,score:72,feedback:'به موضوع کتاب مرتبط است',missed:'',better_answer:'پرسش دقیق‌تری مطرح کن'};
 const env={KIE_API_KEY:'test-only',AI:{run:async()=>({response:JSON.stringify(grade)})}};
 const out=await gradeAcademyTranscript(env,transcript,'Chapter 2 source',async()=>{throw new Error('The operation was aborted due to timeout')});
 assert.equal(out.score,72);
});

test('academy grading uses Workers AI if KIE unavailable',async()=>{
 const transcript='بر اساس نیاز مشتری راهکار را معرفی می‌کنم.';
 const env={AI:{run:async()=>({response:JSON.stringify({transcript,score:70,feedback:'پاسخ قابل قبول است'})})}};
 const result=await gradeAcademyTranscript(env,transcript,'Chapter 2');
 assert.equal(result.score,70);
});

test('academy voice recovery keeps file reference and retry callback in the same chapter',()=>{
 const source=readFileSync(new URL('../worker/sales-academy.js',import.meta.url),'utf8');
 assert.ok(source.includes("rubric_scores=?"));
 assert.ok(source.includes("JSON.stringify({file_id:media.file_id})"));
 assert.ok(source.includes("action==='retry'"));
 assert.ok(source.includes("id=? AND marketer_id=?"));
 assert.ok(source.includes("question_idx!==p.question_idx"));
 assert.ok(source.includes("cachedTranscript:previous.transcript||''"));
 assert.ok(source.includes("ac:retry:"));
 assert.ok(source.includes("created_at=? AND status IN ('failed','uncertain','submitted','received')"));
 assert.ok(source.includes("academy next question delivery failed"));
});

test('Workers AI fallback accepts score-only structured JSON without repeating speech transcript',async()=>{
 const transcript='من با سؤال درباره مشکل انتخاب لباس شروع می‌کنم و بعد دمو پیشنهاد می‌دهم.';
 const env={KIE_API_KEY:'test',AI:{run:async()=>({response:{score:83,feedback:'پاسخ مرتبط با مسئله مشتری است',missed:'دلیل دقیق',better_answer:'نیاز را بپرس'}})}};
 const out=await gradeAcademyTranscript(env,transcript,'Rubric',async()=>Response.json({code:500,msg:'internal error'},{status:500}));
 assert.equal(out.score,83);
 assert.equal(out.transcript,transcript);
});
test('Workers AI fallback accepts score-only JSON serialized as a string',async()=>{
 const transcript='پیش از پیشنهاد جلسه، نیاز مزون را جویا می‌شوم.';
 const env={KIE_API_KEY:'test',AI:{run:async()=>({response:JSON.stringify({score:75,feedback:'پاسخ به کتاب نزدیک است'})})}};
 const out=await gradeAcademyTranscript(env,transcript,'Rubric',async()=>{throw Error('timeout')});
 assert.equal(out.score,75);
 assert.equal(out.transcript,transcript);
});
