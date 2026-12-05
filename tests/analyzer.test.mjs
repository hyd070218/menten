import test from "node:test";
import assert from "node:assert/strict";
import { analyzeScript, splitSentences, speakerGender } from "../src/shared/script-analyzer.js";
import { unitsToSegments } from "../src/web/ops.js";

const samples = {
gaokao: `2024年高考英语听力原文
第一节
听下面5段对话。每段对话后有一个小题，从题中所给的A、B、C三个选项中选出最佳选项。听完每段对话后，你都有10秒钟的时间来回答有关小题和阅读下一小题。每段对话仅读一遍。

Text 1
W: Excuse me, could you tell me the way to the post office?
M: Sure. Go straight ahead and turn left at the second crossing.
1. Where does the woman want to go?
A. The bank. B. The post office. C. The library.

Text 2
M：What do you think of the new teacher?
W：She's nice, but she speaks a little too fast.
2. What does the woman think of the teacher?
A. She is strict.
B. She speaks fast.
C. She is boring.

答案：1-5 BBACA
【解析】第1题考查细节理解。根据对话可知，女士想去邮局。`,
names: `Mary: Hi, Tom! Where are you going?
Tom: I'm going to the library to return some books.
Mary: Can I go with you? I need to borrow a dictionary.
Tom: Sure. Let's go together.
Mr. Brown: Hey, you two, don't forget the meeting at three.`,
bracket: `(M) Good morning. Can I help you?
(W) Yes, I'd like to buy a ticket to Shanghai.
(M) One way or round trip?
(W) Round trip, please. How much is it?
(M) It's 300 yuan.`,
chinese: `男：你好，请问去火车站怎么走？
女：一直往前走，到第二个路口右转就到了。
男：大概要走多久？
女：十分钟左右吧。
男：谢谢你！`,
inline: `W: Hi, Jack. You look tired. M: I stayed up late last night. W: Why? M: I was preparing for the exam.`,
screenplay: `TOM
Have you finished your homework?

LISA
Not yet. The math problems are really hard.

TOM
I can help you after dinner.`,
unlabeled: `Hello, is that Mr. Smith's office?
Yes, it is. Who's calling, please?
This is Linda Green from ABC Company. May I speak to Mr. Smith?
I'm sorry, he's in a meeting right now. Can I take a message?
Yes, please ask him to call me back this afternoon.
Sure. What's your phone number?`,
dash: `— Excuse me, is this seat taken?
— No, please sit down.
— Thanks. Are you waiting for the 8 o'clock train?
— Yes, but I heard it's late.`,
bilingual: `W: How was your weekend?
女：你周末过得怎么样？
M: It was great. I went hiking with my friends.
男：很棒。我和朋友们去徒步了。
W: Sounds fun! 听起来很有趣！`,
interview: `Q: When did you start learning English?
A: When I was about seven years old.
Q: What helped you most?
A: Watching movies and reading stories, I think.`,
pdf: `The History of Tea
Tea has been an important part of life in China for thousands of years. According to
legend, it was discovered by the emperor Shen Nong when some leaves fell into his
boiling water. Since then, tea has spread around the world.
In the 17th century, tea arrived in Europe. It quickly became popular among the
rich, and later among ordinary people. Today, the British are famous for their
afternoon tea.
Page 1
Tea is not only a drink but also a symbol of culture. Many countries have
developed their own tea traditions.`,
word: `My Dream
Everyone has a dream. My dream is to become a doctor.
When I was young, my grandmother was often ill. I saw how doctors helped her, and I wanted to help people too.
To achieve my dream, I study hard every day, especially biology and chemistry.
I believe that if I keep working hard, my dream will come true one day.`,
chineseReading: `　　春天来了，万物复苏。小草从地下探出头来，柳树抽出了嫩绿的枝条。
　　孩子们在田野里奔跑，放风筝，笑声传得很远很远。
　　我爱春天，因为春天充满了希望。`,
cet: `Section A
Directions: In this section, you will hear two long conversations. At the end of each conversation, you will hear four questions.

Conversation One
M: Hi, Sarah. Have you decided what to do after graduation?
W: Not yet. I'm thinking about going abroad for further study.
Questions 1 to 4 are based on the conversation you have just heard.
1. What is the woman thinking about doing?
2. Why does the man suggest she wait?`,
srt: `1
00:00:01,000 --> 00:00:03,500
W: Are you ready for the trip?

2
00:00:04,000 --> 00:00:06,000
M: Almost. I just need to pack my camera.`,
notes: `Note: Bring your student card.
Time: 9 am to 11 am
Place: Room 302
The teacher will check attendance at the beginning of the class.`,
cues: `Text 1
(Ding)
W: Have you seen my keys?
M: They're on the table.
[停顿5秒]
Text 2
W: Let's meet at six.
M: OK, see you then.
(Pause 10 seconds)`,
numberedLabels: `1. M: What time does the film start?
W: At seven thirty. We still have half an hour.
2. W: How about going to the park this afternoon?
M: Sorry, I have to finish my report.`,
messyColon: `Interviewer : So what made you choose this job?
Dr. Lee : Well, I've always loved science.
Interviewer : And what is the hardest part?
Dr. Lee : Telling patients bad news. It never gets easier.`,
};

Object.assign(samples, {
speakerAB: `Speaker A: Have you heard about the new sports center?
Speaker B: Yes! It opens next Monday, right?
Speaker A: That's right. Membership is half price this month.`,
w1w2: `W1: Are you coming to the party?
W2: I'm not sure yet.
M: Come on, it'll be fun!
W1: See? Even Jack agrees.`,
jiayi: `甲：你昨天去哪儿了？
乙：我去图书馆看书了。
甲：一个人吗？
乙：不，和李华一起。`,
cnNames: `李华：王老师，我想请一天假。
王老师：怎么了？
李华：我有点发烧。
王老师：好的，注意休息。`,
markdown: `**Tom:** Did you watch the game last night?
**Jerry:** Of course! It was amazing.
**Tom:** I can't believe they won in the last minute.`,
cnBracket: `【男】Excuse me, where is the nearest subway station?
【女】It's just around the corner.
【男】Thank you very much.`,
dashName: `Mike — Hi, Anna. Long time no see!
Anna — Mike! How have you been?
Mike — Pretty good. I just started a new job.`,
storyColon: `It was a cold morning. My father looked at me and said: "Don't forget your coat."
I nodded and ran out of the door. The wind was strong, but I felt warm inside.
Later that day, I understood what he meant.`,
wrappedDialogue: `W: Good afternoon. I'd like to know more about the summer courses
you offer for high school students.
M: Certainly. We have courses in art, music and computer science. Each course
lasts four weeks.
W: How much does it cost?`,
readTwice: `第二节
听下面一段对话，回答第6至8题。对话读两遍。
W: What are you going to do this weekend?
M: I'm going to visit my grandparents in the countryside.
W: That sounds nice.`,
continuationNarr: `Listen to the conversation between Tom and his mother.
Mum: Tom, it's time to get up!
Tom: Five more minutes, please.
Mum: You'll be late for school.`,
mixedQuotes: `"Can I help you?" asked the shop assistant.
"Yes, I'm looking for a birthday present for my sister," said Amy.
"How about this scarf? It's on sale."`,
}); 

const run = (name, options) => analyzeScript(samples[name], options);
const said = (result) => result.units.filter((unit) => unit.type === "speech").map((unit) => `${unit.speaker}|${unit.text}`);
const who = (result) => result.units.filter((unit) => unit.type === "speech").map((unit) => unit.speaker);

test("exam paper: headings and instructions kept, printed questions, options and answers dropped", () => {
  const result = run("gaokao");
  assert.equal(result.kind, "dialogue");
  assert.deepEqual(who(result), ["旁白", "旁白", "旁白", "女声", "男声", "旁白", "男声", "女声"]);
  assert.equal(result.stats.options, 4);
  assert.equal(result.stats.questions, 2);
  assert.ok(result.stats.answers >= 2);
  assert.ok(!said(result).some((line) => /2024年|Where does|The bank|答案|解析/.test(line)));
  const segments = unitsToSegments(result.units);
  const lastOfText1 = segments.find((segment) => segment.text.startsWith("Sure. Go straight"));
  assert.equal(lastOfText1.pauseAfter, 10000, "“听完每段对话后，你都有10秒钟” becomes the gap after each conversation");
});

test("label styles: names, brackets, Chinese, markdown, dashes, numbering, screenplay, inline turns", () => {
  assert.deepEqual(who(run("names")), ["Mary", "Tom", "Mary", "Tom", "Mr. Brown"]);
  assert.deepEqual(who(run("bracket")), ["男声", "女声", "男声", "女声", "男声"]);
  assert.deepEqual(who(run("chinese")), ["男声", "女声", "男声", "女声", "男声"]);
  assert.deepEqual(who(run("markdown")), ["Tom", "Jerry", "Tom"]);
  assert.deepEqual(who(run("cnBracket")), ["男声", "女声", "男声"]);
  assert.deepEqual(who(run("dashName")), ["Mike", "Anna", "Mike"]);
  assert.deepEqual(who(run("screenplay")), ["Tom", "Lisa", "Tom"]);
  assert.deepEqual(said(run("inline")), ["女声|Hi, Jack. You look tired.", "男声|I stayed up late last night.", "女声|Why?", "男声|I was preparing for the exam."]);
  const numbered = run("numberedLabels");
  assert.deepEqual(who(numbered), ["男声", "女声", "女声", "男声"]);
  assert.equal(numbered.units.filter((unit) => unit.itemStart).length, 2);
  assert.deepEqual(who(run("speakerAB")), ["角色 A", "角色 B", "角色 A"]);
  assert.deepEqual(who(run("w1w2")), ["女声 1", "女声 2", "男声", "女声 1"]);
  assert.deepEqual(who(run("jiayi")), ["角色 A", "角色 B", "角色 A", "角色 B"]);
  assert.deepEqual(who(run("cnNames")), ["李华", "王老师", "李华", "王老师"]);
  assert.deepEqual(who(run("interview")), ["采访者", "受访者", "采访者", "受访者"]);
  assert.deepEqual(who(run("messyColon")), ["Interviewer", "Dr. Lee", "Interviewer", "Dr. Lee"]);
});

test("unlabelled and dash dialogues alternate two speakers", () => {
  for (const name of ["unlabeled", "dash"]) {
    const result = run(name);
    assert.equal(result.kind, "dialogue", name);
    const speakers = who(result);
    assert.equal(new Set(speakers).size, 2);
    speakers.forEach((speaker, n) => assert.equal(speaker, speakers[n % 2]));
  }
});

test("bilingual scripts drop the Chinese translation lines and tails", () => {
  const result = run("bilingual");
  assert.deepEqual(said(result), ["女声|How was your weekend?", "男声|It was great. I went hiking with my friends.", "女声|Sounds fun!"]);
  assert.equal(result.stats.translations, 2);
  assert.equal(analyzeScript(samples.bilingual, { cleanup: false }).units.length, 5);
  const kept = analyzeScript(samples.bilingual, { include: [result.skipped[0].index] });
  assert.equal(kept.units.length, 4);
});

test("wrapped lines join the speaker's turn; subtitles and spacing are ignored", () => {
  const wrapped = run("wrappedDialogue");
  assert.equal(wrapped.units.length, 3);
  assert.match(wrapped.units[0].text, /courses you offer for high school students\.$/);
  const srt = run("srt");
  assert.deepEqual(said(srt), ["女声|Are you ready for the trip?", "男声|Almost. I just need to pack my camera."]);
  assert.equal(srt.units.filter((unit) => unit.itemStart).length, 1);
});

test("cues become pauses and beeps; read-twice instructions repeat the conversation", () => {
  const cues = run("cues");
  assert.deepEqual(cues.units.map((unit) => unit.type), ["speech", "beep", "speech", "speech", "silence", "speech", "speech", "speech", "silence"]);
  assert.equal(cues.units[4].duration, 5000);
  assert.equal(cues.units[8].duration, 10000);
  const twice = run("readTwice");
  assert.ok(twice.repeatDetected);
  const segments = unitsToSegments(twice.units);
  assert.equal(segments.filter((segment) => segment.text === "That sounds nice.").length, 2);
  assert.equal(unitsToSegments(twice.units, { repeatBlocks: false }).length, 5);
});

test("reading texts: titles, PDF wraps, page numbers, Word lines, Chinese indents", () => {
  const pdf = run("pdf");
  assert.equal(pdf.kind, "reading");
  assert.equal(pdf.units[0].role, "heading");
  assert.equal(pdf.units.length, 4);
  assert.ok(pdf.units[1].text.includes("According to legend, it was discovered"));
  assert.equal(pdf.stats.noise, 1);
  assert.equal(run("word").units.length, 5);
  assert.equal(run("chineseReading").units.length, 3);
  assert.equal(run("notes").kind, "reading");
  assert.equal(run("storyColon").kind, "reading");
  assert.equal(run("mixedQuotes").kind, "reading");
  assert.equal(run("pdf", { split: "sentence" }).units.length, 9);
});

test("manual corrections: speaker overrides and renames", () => {
  const base = run("names");
  const result = analyzeScript(samples.names, { overrides: { [base.units[4].key]: "Tom" }, renames: { Mary: "Lisa" } });
  assert.deepEqual(who(result), ["Lisa", "Tom", "Lisa", "Tom", "Tom"]);
});

test("sentence splitter respects abbreviations and decimals", () => {
  assert.deepEqual(splitSentences('Mr. Smith arrived at 3.30 p.m. yesterday. He said, "Hi!" Then he left... Did he? 你好。我很好！'),
    ["Mr. Smith arrived at 3.30 p.m. yesterday.", 'He said, "Hi!"', "Then he left...", "Did he?", "你好。", "我很好！"]);
});

test("speaker gender hints", () => {
  assert.equal(speakerGender("Mr. Brown"), "Male");
  assert.equal(speakerGender("Mrs Green"), "Female");
  assert.equal(speakerGender("女声 2"), "Female");
  assert.equal(speakerGender("王先生"), "Male");
  assert.equal(speakerGender("Mum"), "Female");
  assert.equal(speakerGender("旁白"), "narrator");
});

test("unlabelled dialogue: who is addressed decides the voices", () => {
  const result = analyzeScript("Conversation 1\nHello, Mike. How was your weekend?\nIt was great! I went hiking with my dad.\nReally? Where did you go?\nWe went to the West Hills.", {});
  const lines = result.units.filter((unit) => unit.role === "line");
  assert.deepEqual(lines.map((unit) => unit.speaker), ["女声", "男声", "女声", "男声"]);
  const intro = analyzeScript("Good morning. Can I help you?\nYes, I'm Lisa. I booked a room for tonight.\nLet me check. Yes, a single room.", {});
  assert.deepEqual(intro.units.filter((unit) => unit.role === "line").map((unit) => unit.speaker), ["男声", "女声", "男声"]);
});

test("tab and wide-space speaker columns, Chinese paper titles", () => {
  const tabbed = analyzeScript("W\tWhat did you think of the film?\nM\tHonestly, the ending was a bit disappointing.\nW\tReally? I loved it.", {});
  assert.equal(tabbed.kind, "dialogue");
  assert.deepEqual(tabbed.units.map((unit) => unit.speaker), ["女声", "男声", "女声"]);
  const spaced = analyzeScript("M    Where are you going?\nW    To the bank.", {});
  assert.deepEqual(spaced.units.map((unit) => `${unit.speaker}|${unit.text}`), ["男声|Where are you going?", "女声|To the bank."]);
  const paper = analyzeScript("2024 年高考英语听力 第一节\nText 1\nTom—Is this seat taken?\nLady—No, please sit down.\n参考译文：这个座位有人吗？", {});
  assert.equal(paper.units[0].role, "heading");
  assert.equal(paper.units[0].text, "2024 年高考英语听力 第一节");
  assert.deepEqual(paper.skipped.map((item) => item.reason), ["translation"]);
});
