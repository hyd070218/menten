// 使用指引: the hands-on 快速上手, the 界面导览 and short topic tours (run by tour.js), and the 关于与帮助 window
// (使用指引 · 使用手册 · 快捷键 · 关于). Someone starting the program for the first time is offered 快速上手.
import { $, el, escapeHtml, toast, closeMenu, menuOpen, wireDialog } from "./dom.js";
import { icon } from "./icons.js";
import { api } from "./api.js";
import { state, tab, project, setPref, switchTab, closeTab } from "./store.js";
import { setCurrent, clearSelection } from "./editor.js";
import { addDraft, closeComposer, composerOpen } from "./composer.js";
import { SHORTCUTS } from "./dialogs.js";
import { startTour, stopTour, tourActive } from "./tour.js";

let ctx = null;

// ---- helpers ------------------------------------------------------------------------------------------
const q = (selector) => document.querySelector(selector);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(test, timeout = 2500) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    try { if (test()) return true; } catch { /* not there yet */ }
    await wait(50);
  }
  return false;
}
const speechLines = () => project().segments.filter((segment) => segment.type === "speech");
const firstId = () => speechLines()[0]?.id;
const lineRow = (id) => (id ? q(`#script .line[data-id="${CSS.escape(id)}"]`) : null);
const dialogOpen = (id) => Boolean($(id)?.open);
const closeDialog = (id) => { if (dialogOpen(id)) $(id).close("cancel"); };
const narrow = () => matchMedia("(max-width: 980px)").matches;
const kbd = (...keys) => keys.map((key) => `<kbd>${key}</kbd>`).join("+");

/** Panels the tour opened are folded away again when it ends, so the window is left as it was found. */
function showSidebar(env) { if (!ctx.sidebarShown()) { ctx.setSidebarShown(true); env.flags.openedSidebar = true; } }
function showInspector(env) { if (!ctx.inspectorShown()) { ctx.setInspectorShown(true); env.flags.openedInspector = true; } }
function restorePanels(env) {
  if (env.flags.openedInspector && ctx.inspectorShown()) ctx.setInspectorShown(false);
  if (env.flags.openedSidebar && ctx.sidebarShown()) ctx.setSidebarShown(false);
  env.flags.openedInspector = env.flags.openedSidebar = false;
}
/** On a small window the property pane covers the script: put it away once its step is over. */
function foldNarrowInspector(env) { if (narrow() && env.flags.openedInspector) { ctx.setInspectorShown(false); env.flags.openedInspector = false; } }
function selectFirst() { const id = firstId(); if (id) setCurrent(id, { focus: false }); }

// ---- the practice draft --------------------------------------------------------------------------------
const PRACTICE_NAME = "练习稿件";
/** A fresh draft to practise in, so the user's own drafts are not touched. */
function openPractice(env) {
  if (env.practice && state.tabs.some((item) => item.id === env.practice)) { if (state.activeId !== env.practice) switchTab(env.practice); return; }
  env.returnTo = state.activeId;
  ctx.newProject("dialogue", PRACTICE_NAME);
  env.practice = state.activeId;
}
function practiceTab(env) { return env.practice ? state.tabs.find((item) => item.id === env.practice) : null; }
function closePractice(env) {
  const item = practiceTab(env);
  if (!item) return;
  if (ctx.player.state !== "idle") ctx.player.stop();
  item.dirty = false;
  closeTab(item.id);
  if (env.returnTo && state.tabs.some((entry) => entry.id === env.returnTo)) switchTab(env.returnTo);
  env.practice = null;
}
/** Topic tours that need lines to point at: if the open draft has too few, they work in a practice draft. */
async function ensureLines(env, min = 2) {
  if (speechLines().length >= min) return;
  openPractice(env);
  if (speechLines().length < min) await addDraft({ text: ctx.sample });
  await waitFor(() => speechLines().length >= min && lineRow(firstId()));
}
function leavePractice(env) {
  const item = practiceTab(env);
  if (!item) return;
  if (!item.project.segments.length) { closePractice(env); return; }
  toast("「练习稿件」已保留在左侧，不需要的话可以关掉", { actions: [{ label: "关闭练习稿件", run: () => closePractice(env) }] });
}

const pickLines = (count) => {
  const ids = speechLines().slice(0, count).map((segment) => segment.id);
  if (!ids.length) return;
  const current = tab();
  current.ui.selected = new Set(ids);
  current.ui.anchor = ids[0];
  current.ui.current = ids[0];
  current.ui.picked = true;
  ctx.refreshSelection();
};
const newCue = (env) => project().segments.find((segment) => segment.type !== "speech" && !env.flags.cuesBefore?.has(segment.id));

const COMPOSER_SAMPLE = `Section A  Short Conversations
Directions: In this section, you will hear two short conversations.

1. W: Excuse me, is this the way to the city museum?
M: Yes. Go straight on and turn left at the second corner.
Question 1: Where does the woman want to go?
A. A museum.   B. A library.   C. A bank.

2. M: Have you finished your science report?
W: Not yet. I'm going to finish it tonight.
Question 2: When will the woman finish the report?
A. This morning.   B. Tonight.   C. Tomorrow.

答案：1. A  2. B`;

// Steps shared by several tours.
const openExportStep = (title, body) => ({
  target: "#exportBtn", interactive: true, title, body,
  task: { text: "点一下亮起来的「导出」", done: () => dialogOpen("exportDialog"), doneText: "导出窗口打开了", delay: 500, assist: { label: "帮我打开", run: () => ctx.openExport() } },
});
const inExport = (step) => ({ ...step, prepare: () => { if (!dialogOpen("exportDialog")) ctx.openExport(); } });

// ---- 快速上手 -------------------------------------------------------------------------------------------
function quickTour() {
  return {
    title: "快速上手",
    steps: [
      {
        id: "welcome", placement: "center", wide: true, skipLabel: "以后再说",
        title: "欢迎使用声序",
        body: `<p>声序能把<b>英语听力对话</b>和<b>朗读文章</b>做成配好音的音频，还能加提示音、作答停顿和背景音乐。</p>
          <p>接下来大约 <b>3 分钟</b>，我用一份「练习稿件」带你走一遍：<b>写稿 → 生成 → 试听 → 插入提示音 → 导出</b>。你自己的稿件不会被改动。</p>
          <p>每一步要用的地方都会亮起来，照着提示点一下就行；不想动手时，点「帮我做」。</p>`,
      },
      {
        id: "write", target: "#quickStart", interactive: true, focusTarget: true,
        prepare: async (env) => { openPractice(env); await waitFor(() => !$("emptyState").hidden); },
        title: "第 1 步：写下稿件",
        body: `<p>这是一份空白的练习稿件。在框里<b>每行写一句</b>，行首用 <b>W:</b>（女）、<b>M:</b>（男）或人名标出是谁在说，系统会自动配上合适的声音。</p>
          <p>写文章朗读时不用写人名，空一行就是新的一段。</p>`,
        task: {
          text: "写两句对话，或者点「帮我做」填入示例", advance: false, doneText: "写好了！准备好就点「下一步」",
          done: () => $("quickStart").value.trim().split("\n").filter((line) => line.trim()).length >= 2,
          assist: { label: "帮我做", run: () => $("sampleDialogue").click() },
        },
      },
      {
        id: "generate", target: "#quickStartAdd", interactive: true,
        title: "第 2 步：生成稿件",
        body: `<p>点「生成稿件」（或按 ${kbd("Ctrl", "Enter")}），框里的文字就会变成一句一句的台词。之后每一句都能单独修改、试听、换声音。</p>`,
        task: {
          text: "点一下亮起来的「生成稿件」", doneText: "稿件生成好了！",
          done: () => speechLines().length > 0,
          assist: { label: "帮我点", run: async () => { if (!$("quickStart").value.trim()) $("sampleDialogue").click(); $("quickStartAdd").click(); await waitFor(() => speechLines().length > 0); } },
        },
      },
      {
        id: "cast", target: "#castBar", noBack: true,
        prepare: () => waitFor(() => speechLines().length > 0),
        title: "角色和声音已经配好",
        body: `<p>系统认出了说话的人：W 成了<b>「女声」</b>，M 成了<b>「男声」</b>，并各自配好了声音。</p>
          <p>点角色名可以改名（比如改成 Tom）；点名字下面的声音名可以试听、换成别的声音。右上角能把所有角色一起换成<b>美音 / 英音 / 普通话</b>。</p>`,
      },
      {
        id: "line", target: () => lineRow(firstId()), prepare: selectFirst,
        title: "这就是一句台词",
        body: `<p>左边是说话人，中间是台词，<b>直接点进去就能修改</b>。在句末按 ${kbd("Enter")} 会接着写下一句，对话里会自动换成另一个人。</p>
          <p>鼠标移到句子上，右边会出现试听、换声音等小按钮。</p>`,
      },
      {
        id: "play-line", target: () => lineRow(firstId())?.querySelector(".play-line"), interactive: true, padding: 4, prepare: selectFirst,
        title: "第 3 步：试听这一句",
        body: `<p>点 ▶ 就能听到这一句的效果（快捷键 ${kbd("Ctrl", "Enter")}）。</p>
          <p>第一次合成需要联网，稍等一两秒；听过的句子会存在本机，再听、导出都会更快。</p>`,
        task: {
          text: "点一下亮起来的 ▶", doneText: "正在播放，听听看！", delay: 1800,
          done: () => ctx.player.scope === "line" && ctx.player.state !== "idle",
          assist: { label: "帮我播放", run: () => ctx.playLine(firstId()) },
        },
      },
      {
        id: "inspector", target: "#inspector", prepare: (env) => { showInspector(env); selectFirst(); }, cleanup: foldNarrowInspector,
        title: "右侧属性栏：细调选中的句子",
        body: `<p>选中一句后，这里可以单独设置这一句的<b>声音、语速、音调、音量</b>，以及说完后<b>停多久</b>。</p>
          <p>改动马上生效；不满意就按 ${kbd("Ctrl", "Z")} 撤销。</p>`,
      },
      {
        id: "insert", target: "#insertMenuBtn", interactive: true,
        prepare: () => { closeMenu(); const last = project().segments.at(-1); if (last) setCurrent(last.id, { focus: false }); },
        title: "第 4 步：插入提示音",
        body: `<p>考试音频里，题目之间常有一声「叮咚」，或者留几秒作答时间。这些都在工具栏的<b>「插入」</b>菜单里。</p>`,
        task: { text: "点一下「插入」打开菜单", doneText: "菜单打开了", delay: 450, done: () => menuOpen(), assist: { label: "帮我打开", run: () => $("insertMenuBtn").click() } },
      },
      {
        id: "menu", target: "#menu", interactive: true, padding: 4,
        prepare: async (env) => {
          env.flags.cuesBefore = new Set(project().segments.filter((segment) => segment.type !== "speech").map((segment) => segment.id));
          if (!menuOpen()) { $("insertMenuBtn").click(); await waitFor(menuOpen, 800); }
        },
        cleanup: () => closeMenu(),
        title: "选一个提示音",
        body: `<p>菜单最上面能选<b>插在上方 / 插在下方</b>；下面是停顿、提示音和音乐。最近用过的提示音会直接列在这里，下次一点就有。</p>`,
        task: {
          text: "在「提示音」下面点第一项", doneText: "提示音插好了！",
          done: (env) => Boolean(newCue(env)),
          assist: { label: "帮我插入", run: () => { closeMenu(); ctx.insertCue("beep"); } },
        },
      },
      {
        id: "cue", target: (env) => lineRow(newCue(env)?.id), optional: true,
        title: "提示音已经加进来了",
        body: `<p>带铃铛图标的这一行就是提示音。选中它时，右侧属性栏可以换成库里的其他提示音、调音量。</p>
          <p>同一个菜单里的<b>「停顿」</b>用来留作答时间，插进来后可以改秒数。</p>`,
      },
      {
        id: "play-all", target: "#playAll", interactive: true,
        title: "第 5 步：从头试听整稿",
        body: `<p>点<b>「试听整稿」</b>（${kbd("F5")}）从头播放，正在读的句子会高亮。按 ${kbd("空格")} 暂停，${kbd("Esc")} 停止。</p>`,
        task: {
          text: "点一下「试听整稿」", doneText: "正在播放整稿", delay: 1500,
          done: () => ctx.player.scope === "project" && ctx.player.state !== "idle",
          assist: { label: "帮我播放", run: () => ctx.playFrom(null) },
        },
      },
      {
        id: "transport", target: "#transport", placement: "top",
        title: "底部的试听条",
        body: `<p>这里显示正在播放哪一句、总时长和进度。<b>点进度条</b>能跳到任意一句；右边可以调<b>试听速度</b>（只影响试听，不影响导出的音频）。</p>`,
      },
      openExportStep("第 6 步：导出音频", `<p>听着满意了，就点<b>「导出」</b>（${kbd("Ctrl", "E")}）把整稿做成一个音频文件。</p>`),
      inExport({
        id: "preset", target: "#exportPreset", cleanup: (env, direction) => { if (direction < 0) closeDialog("exportDialog"); },
        title: "选音质",
        body: `<p>一般选<b>「高清」</b>（MP3 192k）就够了：手机、电脑、教室广播都能放。要做后期剪辑才需要<b>「无损」</b>。</p>`,
      }),
      inExport({
        id: "folder", target: () => $("exportFolder")?.closest(".field"),
        title: "保存到哪里",
        body: `<p>音频会存到这里写的文件夹（第一次默认是「音乐」里的「声序导出」），点「选择…」可以换到桌面或 U 盘。</p>
          <p>往下还能勾选同时生成<b>字幕</b>和可以打印的<b>听力原文</b>。</p>`,
      }),
      inExport({
        id: "start-export", target: "#startExport", cleanup: (env, direction) => { if (direction >= 0) closeDialog("exportDialog"); },
        title: "开始导出",
        body: `<p>点<b>「开始导出」</b>就会生成音频，进度显示在窗口底部，完成后可以直接打开文件夹。</p>
          <p>这次是练习，先不导出——点「下一步」会帮你关掉这个窗口。</p>`,
      }),
      {
        id: "save", target: "#saveBtn",
        title: "保存工程",
        body: `<p>稿件会<b>自动保存</b>在软件里，关掉再打开都还在。</p>
          <p>想备份、发给同事或拷到别的电脑接着改，就点<b>「保存」</b>（${kbd("Ctrl", "S")}）存成 <b>.mvsproj</b> 工程文件；以后点左侧的「打开工程文件」就能打开。</p>`,
      },
      {
        id: "help", target: "#openHelp", prepare: showSidebar, padding: 4,
        title: "随时回来看看",
        body: `<p>忘了怎么用时，点左下角的<b>「关于与帮助」</b>（或按 ${kbd("F1")}）：能看版本信息、翻使用手册、查快捷键，也能<b>重新跟着指引走一遍</b>。</p>`,
      },
      {
        id: "finish", placement: "center", wide: true,
        title: "完成啦！",
        body: `<p>你已经走完了从写稿到导出的全过程。想了解更多，可以在「关于与帮助 → 使用指引」里挑一个专题。</p>
          <p>这份「练习稿件」还要留着吗？</p>`,
        buttons: [
          { label: "保留练习稿件", run: (env) => { env.flags.keep = true; } },
          { label: "关闭练习稿件", primary: true, run: (env) => closePractice(env) },
        ],
      },
    ],
    teardown: (env, completed) => {
      closeMenu();
      closeDialog("exportDialog");
      if (ctx.player.state !== "idle" && env.practice === state.activeId) ctx.player.stop();
      restorePanels(env);
      if (!completed) {
        const atWelcome = !env.practice; // the practice draft is made by the step after the welcome
        leavePractice(env);
        if (atWelcome) remindWhereHelpIs();
      }
    },
  };
}

// ---- 界面导览 -------------------------------------------------------------------------------------------
function overviewTour() {
  return {
    title: "界面导览",
    steps: [
      {
        placement: "center", wide: true, title: "认识声序的界面",
        body: `<p>花一分钟认识窗口里的各个区域。这一遍<b>只看不用动手</b>；也可以用键盘 ${kbd("→")} / ${kbd("←")} 翻页，${kbd("Esc")} 退出。</p>`,
      },
      {
        target: "#sidebar", prepare: showSidebar, title: "左侧栏",
        body: `<p>从上到下是：<b>新建稿件</b>、<b>打开的稿件</b>（可以同时开好几份，点一下就切换）、<b>素材</b>和<b>考试模板</b>；最下面是显示设置、帮助和在线语音状态。</p>
          <p>按 ${kbd("Ctrl", "B")} 可以收起或展开它。</p>`,
      },
      {
        target: () => $("projectList")?.closest(".side-section"), prepare: showSidebar, title: "打开的稿件",
        body: `<p>每份稿件都会<b>自动保存</b>在软件里。名字后面有 <b>•</b>，表示有改动还没存进工程文件。</p>
          <p>下面的「打开工程文件」「另存为」用来处理 .mvsproj 工程文件。</p>`,
      },
      {
        target: () => $("openCueLibrary")?.closest(".side-section"), prepare: showSidebar, title: "素材与考试模板",
        body: `<p><b>提示音库</b>和<b>音乐库</b>里有现成的「叮咚」、片头和转场音乐，可以直接用，也能上传自己的音频。</p>
          <p><b>考试模板</b>能一键生成开场白、提示音和题组框架。</p>`,
      },
      {
        target: "#engineHealth", prepare: showSidebar, padding: 4, title: "在线语音状态",
        body: `<p>绿点表示在线语音正常。断网或连接出问题时会自动重连；点它可以查看详情、手动重新连接，或改用离线校听。</p>`,
      },
      {
        target: () => $("projectTitle")?.closest(".title-block"), title: "稿件名和状态",
        body: `<p>点稿件名可以直接改名，导出的文件默认也用这个名字。下面一行是保存状态、句数和预计时长。</p>`,
      },
      {
        target: "#engineSwitch", title: "在线 / 离线校听",
        body: `<p><b>在线</b>用微软的自然人声，效果最好，需要联网。</p>
          <p><b>离线校听</b>用电脑自带的机械音，没网也能检查台词顺序和停顿；正式导出前记得切回「在线」。</p>`,
      },
      {
        target: () => $("playAll")?.parentElement, title: "试听、保存与导出",
        body: `<p><b>试听整稿</b>从头播放；<b>保存</b>把稿件存成工程文件；<b>导出</b>生成最终的音频文件。</p>`,
      },
      {
        target: "#castBar", title: "角色区",
        body: `<p>稿件里的每个说话人都有一张卡片：可以改名、换声音，还能看到他有几句台词。右上角切换口音，「+ 角色」添加新的说话人。</p>`,
      },
      {
        target: "#scriptToolbar", title: "工具栏",
        body: `<p>从左到右：<b>写法</b>（听力对话 / 文章朗读）、<b>粘贴整稿</b>、<b>导入文档</b>、<b>插入</b>、<b>语速</b>、<b>背景音乐</b>；右边是<b>查找</b>和<b>撤销 / 重做</b>。</p>
          <p>窗口比较窄时，有些按钮只显示图标，鼠标停在上面就能看到名字。</p>`,
      },
      {
        target: () => (speechLines().length ? $("script") : q("#emptyState .empty-card")), padding: 4, title: "稿件区",
        body: () => (speechLines().length
          ? `<p>每一行是一句台词，或者一个提示音、停顿。点文字就能修改；左边的小方框用来<b>多选</b>，拖动行号能<b>调整顺序</b>。</p>`
          : `<p>稿件还是空的：可以直接在框里写，或者点「填入示例」先看看效果，写好后点「生成稿件」。</p>`),
      },
      {
        target: "#inspector", prepare: showInspector, cleanup: foldNarrowInspector, title: "属性栏",
        body: `<p>显示当前选中内容的设置：一句台词的声音、语速、停顿，提示音的音量，或者整份稿件的概览。</p>
          <p>${kbd("Ctrl", "Alt", "B")} 收起；拖动它的左边缘可以调宽。</p>`,
      },
      {
        target: "#transport", placement: "top", title: "试听条",
        body: `<p>播放、暂停、上一句 / 下一句、进度条和试听速度都在这里。软件的提示信息也会显示在这一行的右边。</p>`,
      },
      {
        target: "#openHelp", prepare: showSidebar, padding: 4, title: "关于与帮助",
        body: `<p>随时点这里（${kbd("F1")}）查看版本信息、使用手册和快捷键，或者重新学习使用指引。</p>`,
      },
      {
        placement: "center", title: "导览结束",
        body: `<p>现在你已经认识整个界面了。想动手试试，可以跟着「快速上手」做一份练习稿件。</p>`,
        buttons: [
          { label: "完成", run: () => {} },
          { label: "跟着做一遍", primary: true, run: () => { setTimeout(() => runTour("quick"), 420); } },
        ],
      },
    ],
    teardown: (env) => restorePanels(env),
  };
}

// ---- 粘贴整稿 -------------------------------------------------------------------------------------------
function composerTour() {
  return {
    title: "粘贴整稿",
    steps: [
      {
        target: "#openComposer", interactive: true, prepare: () => { if (composerOpen()) closeComposer(); },
        title: "现成的原文，一次整理好",
        body: `<p>手里已经有听力原文（Word、网页、试卷）时，不用一句句敲：点工具栏的<b>「粘贴整稿」</b>（${kbd("Ctrl", "Shift", "V")}）。</p>`,
        task: { text: "点一下「粘贴整稿」", doneText: "打开了", delay: 600, done: () => composerOpen(), assist: { label: "帮我打开", run: () => ctx.openComposer() } },
      },
      {
        target: "#draftInput", interactive: true, prepare: () => { if (!composerOpen()) ctx.openComposer(); },
        title: "把原文粘贴进来",
        body: `<p>直接 ${kbd("Ctrl", "V")} 粘贴，或者把 Word / TXT 文件拖到这里。格式乱一点也没关系：<b>题号、选项、答案、中文译文</b>会被自动认出来并略过。</p>`,
        task: {
          text: "粘贴一段原文，或点「帮我做」填入一份带题号、选项和答案的示例", advance: false, doneText: "好了！看看下面识别出了什么，然后点「下一步」",
          done: () => $("draftText").value.trim().length > 20,
          assist: { label: "帮我做", run: (env) => { $("draftText").value = COMPOSER_SAMPLE; $("draftText").dispatchEvent(new Event("input")); env.flags.sample = true; } },
        },
      },
      {
        target: "#draftRecognition", optional: true, prepare: () => waitFor(() => !$("draftRecognition").hidden, 1500),
        title: "识别结果",
        body: `<p>这里告诉你识别成了<b>对话</b>还是<b>朗读</b>、有几句、几个角色，以及<b>略过了哪些内容</b>。</p>
          <p>点「已略过」的标签可以逐条查看，误删的点一下就能恢复。</p>`,
      },
      {
        target: "#draftLines", optional: true,
        title: "核对每一句",
        body: `<p>这里是整理后的样子：一行一句，前面是说话人，点名字可以换成别的角色。说明文字会交给「旁白」来读。</p>
          <p>点下面的「试听草稿」能先听一遍再决定。</p>`,
      },
      {
        target: "#draftMode",
        title: "识别得不对时",
        body: `<p>一般选「自动识别」就好。如果把文章当成了对话（或者反过来），就在这里手动选<b>「听力对话」</b>或<b>「文章朗读」</b>。</p>`,
      },
      {
        target: () => q("#composer .drawer-foot"), placement: "top",
        title: "节奏和加入位置",
        body: `<p><b>节奏</b>：自然停顿、紧凑对话、每句后留白 3 秒（做题用）或逐句读两遍（跟读用）。</p>
          <p><b>加入到</b>：稿件末尾、当前句之后，或替换整个稿件。最后点<b>「加入稿件」</b>就完成了。</p>`,
      },
      {
        placement: "center", title: "就这么简单",
        body: `<p>以后有现成的原文，就这样：<b>粘贴 → 核对 → 加入稿件</b>。刚才的示例内容不会加进你的稿件。</p>`,
      },
    ],
    teardown: (env) => {
      if (env.flags.sample && $("draftText").value === COMPOSER_SAMPLE) {
        $("draftText").value = "";
        $("draftText").dispatchEvent(new Event("input"));
        closeComposer();
      }
    },
  };
}

// ---- 停顿、提示音与音乐 -----------------------------------------------------------------------------------
function insertTour() {
  return {
    title: "停顿、提示音与音乐",
    steps: [
      {
        target: "#insertMenuBtn", interactive: true,
        prepare: async (env) => { await ensureLines(env); closeMenu(); selectFirst(); },
        title: "「插入」菜单",
        body: `<p>停顿、提示音、音乐、新的台词或段落，都从这里插入，位置是<b>当前选中那一句</b>的上方或下方。</p>`,
        task: { text: "点一下「插入」", doneText: "菜单打开了", delay: 450, done: () => menuOpen(), assist: { label: "帮我打开", run: () => $("insertMenuBtn").click() } },
      },
      {
        target: "#menu", padding: 4, prepare: async () => { if (!menuOpen()) { $("insertMenuBtn").click(); await waitFor(menuOpen, 800); } }, cleanup: () => closeMenu(),
        title: "菜单里有什么",
        body: `<p><b>位置</b>：插在上方 / 下方（没有选中句子时是开头 / 末尾）。</p>
          <p><b>停顿</b>：一段空白，用来留作答时间（${kbd("Ctrl", "Shift", "P")}）。</p>
          <p><b>提示音</b>：最近用过的直接点；「更多提示音…」打开提示音库（${kbd("Ctrl", "Shift", "B")} 插入上次用的那个）。</p>
          <p><b>音乐</b>：片头、片尾或转场；<b>背景音乐</b>会铺满整份稿件。</p>`,
      },
      {
        target: () => lineRow(firstId())?.querySelector(".pause-chip"), optional: true, padding: 4, prepare: selectFirst,
        title: "每句后面的停顿",
        body: `<p>每句台词说完都会停一下，时长写在这个小标签上。<b>点它</b>就能改，比如改成 3 秒留给学生作答。</p>
          <p>选中多句后，也可以在底部的操作栏里一次改好。</p>`,
      },
      {
        target: "#bedBtn",
        title: "背景音乐",
        body: `<p>给整份稿件垫一段音乐：自动循环到结尾，<b>有人说话时自动压低</b>，不会盖住人声。点它选音乐；选好后再点，可以调音量或移除。</p>`,
      },
      {
        target: () => $("openCueLibrary")?.closest(".side-section"), prepare: showSidebar,
        title: "提示音库和音乐库",
        body: `<p>在库里可以<b>试听</b>、按用途筛选、<b>收藏</b>常用的声音；也能上传自己的音频，或者直接把音频文件拖进窗口。</p>
          <p>内置素材都是 CC0 或公有领域的，可以放心用在课件和考试里。</p>`,
      },
      {
        target: "#openTemplates", prepare: showSidebar, padding: 4,
        title: "考试模板",
        body: `<p>做整套试卷时，先用<b>考试模板</b>生成开场白、提示音和几个题组，再把原文粘贴进对应的题组，不用一个个插入。</p>`,
      },
      {
        placement: "center", title: "小结",
        body: `<p>停顿留作答时间，提示音分隔题目，背景音乐烘托气氛——都在「插入」菜单里。插错了按 ${kbd("Ctrl", "Z")} 撤销。</p>`,
      },
    ],
    teardown: (env) => { closeMenu(); restorePanels(env); leavePractice(env); },
  };
}

// ---- 角色、声音与语速 -------------------------------------------------------------------------------------
const voiceButton = () => q("#castList .cast-card .voice-btn");
function voicesTour() {
  return {
    title: "角色、声音与语速",
    steps: [
      {
        target: () => q("#castList .cast-card"), prepare: (env) => ensureLines(env),
        title: "角色卡片",
        body: `<p>每个说话人一张卡片。<b>点名字</b>可以改名，稿件里这个人的台词会一起改过来；小字是他现在用的声音。</p>`,
      },
      {
        target: voiceButton, interactive: true, padding: 3,
        title: "换一个声音",
        body: `<p>点名字下面的声音名，会打开<b>声音列表</b>。</p>`,
        task: { text: "点一下亮起来的声音名", doneText: "声音列表打开了", delay: 500, done: () => dialogOpen("voiceDialog"), assist: { label: "帮我打开", run: () => voiceButton()?.click() } },
      },
      {
        target: "#voiceList", prepare: async () => { if (!dialogOpen("voiceDialog")) { voiceButton()?.click(); await waitFor(() => dialogOpen("voiceDialog"), 800); } },
        cleanup: () => closeDialog("voiceDialog"),
        title: "挑声音",
        body: `<p>上面可以<b>搜索</b>名字或口音，按女声 / 男声筛选。</p>
          <p>选中一个声音按 ${kbd("空格")} 试听，${kbd("Enter")} 确定；点 ☆ 收藏常用的。这次只是看看，点「下一步」会关掉窗口，不会改动。</p>`,
      },
      {
        target: "#accentSwitch",
        title: "口音：美音 / 英音 / 普通话",
        body: `<p>决定自动配音时优先用哪种口音。点一下，会把<b>所有角色</b>一起换成这种口音的声音。</p>`,
      },
      {
        target: "#rateBtn",
        title: "语速、音调、音量",
        body: `<p>一次设置<b>全部台词</b>、<b>某个角色</b>或<b>所选句子</b>。比如语速 -20% 就是 0.8 倍速，适合低年级的听力。</p>`,
      },
      {
        target: "#inspector", prepare: (env) => { showInspector(env); selectFirst(); }, cleanup: foldNarrowInspector,
        title: "只改某一句",
        body: `<p>选中一句后，在右侧属性栏里可以单独给它换声音、调语速音调音量。点常用值或直接输入数字，${kbd("↑")} ${kbd("↓")} 微调。</p>`,
      },
      {
        target: () => q("#castList .cast-add"), optional: true, padding: 4,
        title: "添加角色",
        body: `<p>需要第三个人（比如旁白、主持人）时点这里。在台词行首写「人名:」也会自动加上这个角色。</p>`,
      },
      {
        placement: "center", title: "小结",
        body: `<p>整体换口音用<b>角色区右上角</b>，整体调语速用<b>工具栏「语速」</b>，只改一句用<b>右侧属性栏</b>。</p>`,
      },
    ],
    teardown: (env) => { closeDialog("voiceDialog"); restorePanels(env); leavePractice(env); },
  };
}

// ---- 多选与批量修改 ---------------------------------------------------------------------------------------
function selectTour() {
  return {
    title: "多选与批量修改",
    steps: [
      {
        target: "#script", interactive: true, padding: 4,
        prepare: async (env) => { await ensureLines(env, 3); selectFirst(); },
        title: "勾选多句",
        body: `<p>鼠标移到句子<b>左边的行号</b>旁，会出现一个小方框：点它就勾选这一句。</p>
          <p>按住小方框<b>往下拖</b>能连续勾选；按住 ${kbd("Shift")} 再点另一句，能选中中间的一整段。</p>`,
        task: { text: "勾选两句或更多", doneText: "选好了！", delay: 700, done: () => tab().ui.selected.size >= 2, assist: { label: "帮我选", run: () => pickLines(3) } },
      },
      {
        target: "#selectionBar", padding: 4, prepare: () => { if (tab().ui.selected.size < 2) pickLines(3); },
        title: "批量操作栏",
        body: `<p>选中以后，底部会出现这一排按钮，一次改好所有选中的句子：</p>
          <p><b>角色</b>换说话人 · <b>停顿</b>句后停多久 · <b>语速</b> · <b>改为朗读 / 两人轮流</b> · <b>再读一遍</b>（考试常用的「播放两遍」）· <b>停用</b>（导出时跳过）· <b>试听</b> · <b>删除</b></p>`,
      },
      {
        target: "#inspector", prepare: (env) => { showInspector(env); if (tab().ui.selected.size < 2) pickLines(3); }, cleanup: foldNarrowInspector,
        title: "属性栏也能一起改",
        body: `<p>选中多句时，右侧属性栏改的是<b>所有选中的句子</b>，比如统一换一个声音、统一语速。</p>`,
      },
      {
        target: () => lineRow(firstId())?.querySelector(".grip"), optional: true, padding: 5,
        title: "拖动调整顺序",
        body: `<p>按住<b>行号</b>上下拖动就能调整顺序，选中的几句会一起移动。也可以用 ${kbd("Alt", "↑")} / ${kbd("Alt", "↓")}。</p>`,
      },
      {
        placement: "center", title: "小结",
        body: `<p>${kbd("Esc")} 取消选择，${kbd("Ctrl", "A")} 全选。批量改错了，${kbd("Ctrl", "Z")} 一步就能撤销。</p>`,
      },
    ],
    teardown: (env) => { clearSelection(); restorePanels(env); leavePractice(env); },
  };
}

// ---- 导出、保存与在线语音 ----------------------------------------------------------------------------------
function exportTour() {
  return {
    title: "导出、保存与在线语音",
    steps: [
      {
        target: "#engineSwitch", prepare: (env) => ensureLines(env, 1),
        title: "先确认用的是在线语音",
        body: `<p>导出前确认选的是<b>「在线」</b>：微软的自然人声，效果最好。「离线校听」只是机械音，适合没网的时候检查稿子。</p>`,
      },
      {
        target: "#engineHealth", prepare: showSidebar, padding: 4,
        title: "连接状态",
        body: `<p>左下角的小圆点是在线语音的状态：<b>绿色</b>正常，<b>黄色</b>在用备用通道或离线校听，<b>红色</b>连接失败。点它可以手动「重新连接」。</p>`,
      },
      {
        target: "#playAll",
        title: "导出前先听一遍",
        body: `<p>按 ${kbd("F5")} 从头试听，检查读音、停顿和顺序。试听过的句子会缓存在本机，导出时直接复用，通常几秒就能导完。</p>`,
      },
      openExportStep("打开导出窗口", `<p>点<b>「导出」</b>（${kbd("Ctrl", "E")}）。</p>`),
      inExport({
        target: "#exportPreset", cleanup: (env, direction) => { if (direction < 0) closeDialog("exportDialog"); },
        title: "音质怎么选",
        body: `<p><b>标准</b>文件最小，适合微信发送；<b>高清</b>推荐日常使用；<b>极高</b>是 MP3 的最高规格；<b>无损</b> WAV 适合后期剪辑或交给广播站。</p>`,
      }),
      inExport({
        target: () => $("exportFolder")?.closest(".field"),
        title: "文件名和保存位置",
        body: `<p>文件名默认就是稿件名。保存位置点「选择…」可以更换，软件会记住你上次选的文件夹。</p>`,
      }),
      inExport({
        target: () => $("exportTranscript")?.closest("label"),
        title: "顺便生成字幕和原文",
        body: `<p>勾选后会在音频旁边多生成：<b>字幕</b>（SRT / LRC，带时间轴）和<b>听力原文</b>（TXT，对话标 W: / M:，可以直接打印）。上面的「统一响度」能让音量和别的音频保持一致。</p>`,
      }),
      inExport({
        target: "#startExport", cleanup: (env, direction) => { if (direction >= 0) closeDialog("exportDialog"); },
        title: "开始导出",
        body: `<p>点这里开始。进度显示在窗口底部，可以随时取消；完成后点「打开文件夹」就能找到文件。这次只是看看，点「下一步」会关掉窗口。</p>`,
      }),
      {
        target: "#saveBtn",
        title: "音频和工程文件的区别",
        body: `<p><b>导出的音频</b>是成品，不能再改；<b>工程文件</b>（.mvsproj）保存的是稿件本身，以后还能接着编辑。</p>
          <p>第一次点「保存」会问存在哪里，之后 ${kbd("Ctrl", "S")} 直接存回原文件；${kbd("Ctrl", "Shift", "S")} 另存为。</p>`,
      },
      {
        target: "#openProject", prepare: showSidebar, padding: 4,
        title: "在别的电脑上接着做",
        body: `<p>在另一台电脑上打开声序，点「打开工程文件」（${kbd("Ctrl", "O")}），或者直接把 .mvsproj 文件拖进窗口，就能接着编辑。</p>`,
      },
      {
        placement: "center", title: "小结",
        body: `<p>先用在线语音试听整稿 → 导出音频交给学生 → 保存工程文件留着以后修改。</p>`,
      },
    ],
    teardown: (env) => { closeDialog("exportDialog"); restorePanels(env); leavePractice(env); },
  };
}

// ---- running tours ---------------------------------------------------------------------------------------
const TOURS = {
  quick: { title: "快速上手", icon: "sparkle", build: quickTour, summary: "手把手做一份听力音频：写稿、生成、试听、插入提示音、导出。" },
  tour: { title: "界面导览", icon: "compass", build: overviewTour, summary: "一分钟认识窗口里的每个区域：侧栏、角色、工具栏、稿件、属性栏和试听条。" },
  composer: { title: "粘贴整稿", icon: "paste", build: composerTour, summary: "把试卷、Word 里现成的听力原文一次整理成稿件，自动略过题号和选项。" },
  insert: { title: "停顿、提示音与音乐", icon: "bell", build: insertTour, summary: "留作答时间、插入「叮咚」提示音、片头音乐和整稿的背景音乐。" },
  voices: { title: "角色、声音与语速", icon: "user", build: voicesTour, summary: "改角色名、换声音、切换美音 / 英音 / 普通话，调整语速音调音量。" },
  select: { title: "多选与批量修改", icon: "check", build: selectTour, summary: "一次选中好几句，统一换角色、改停顿、改语速，或者「再读一遍」。" },
  export: { title: "导出、保存与在线语音", icon: "export", build: exportTour, summary: "选音质、生成字幕和原文，保存工程文件，以及在线语音的连接状态。" },
};

/** Start a tour by its id (from the help window, the welcome, or a manual article). */
export function runTour(id) {
  const def = TOURS[id];
  if (!def) return;
  if (tourActive()) stopTour({ completed: false });
  closeMenu();
  let delay = 0;
  for (const dialog of document.querySelectorAll("dialog[open]")) { dialog.close("cancel"); delay = 280; }
  if (id !== "composer" && composerOpen()) { closeComposer(); delay = Math.max(delay, 220); }
  if (ctx.player.state !== "idle") ctx.player.stop();
  const env = { flags: {} };
  const start = () => {
    const tour = def.build();
    startTour(tour, env, { onEnd: (completed) => finished(id, completed) });
  };
  if (delay) setTimeout(start, delay); else start();
}
function finished(id, completed) {
  if (!state.prefs.guideSeen) setPref("guideSeen", true);
  if (completed && !state.prefs.toursDone.includes(id)) setPref("toursDone", [...state.prefs.toursDone, id]);
}
function remindWhereHelpIs() {
  toast("随时可以点左下角的「关于与帮助」（F1）重新开始使用指引");
  pulseHelp();
}
function pulseHelp() {
  const link = $("openHelp");
  if (!link || !ctx.sidebarShown()) return;
  link.classList.remove("hint-pulse");
  void link.offsetWidth;
  link.classList.add("hint-pulse");
  setTimeout(() => link.classList.remove("hint-pulse"), 5200);
}

/** First start: walk through 快速上手. Someone updating from an older version only gets a hint, once. */
export function maybeWelcome() {
  if (state.prefs.guideSeen) return;
  if (state.returning) {
    setPref("guideSeen", true);
    setTimeout(() => {
      toast("新增「使用指引」：可以手把手带你做一份听力音频", { actions: [{ label: "开始指引", run: () => runTour("quick") }], timeout: 30000 });
      pulseHelp();
    }, 1200);
    return;
  }
  setTimeout(() => { if (!tourActive() && !document.querySelector("dialog[open]") && !composerOpen()) runTour("quick"); }, 650);
}

// ---- 关于与帮助 ------------------------------------------------------------------------------------------
let helpTab = "guide";
export function initGuide(context) {
  ctx = context;
  wireDialog($("helpDialog"));
  $("helpTabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-help-tab]");
    if (!button || button.dataset.helpTab === helpTab) return;
    helpTab = button.dataset.helpTab;
    renderHelp();
  });
}
export function openHelp(tabName) {
  if (tourActive()) stopTour({ completed: false });
  closeMenu();
  if (typeof tabName === "string" && tabName) helpTab = tabName;
  $("helpVersion").textContent = `版本 ${state.info?.version || ""} · 听力与朗读配音工作台`;
  renderHelp();
  if (!$("helpDialog").open) $("helpDialog").showModal();
}
function renderHelp() {
  for (const button of $("helpTabs").querySelectorAll("[data-help-tab]")) {
    button.setAttribute("aria-pressed", String(button.dataset.helpTab === helpTab));
    button.setAttribute("aria-selected", String(button.dataset.helpTab === helpTab));
  }
  const body = $("helpBody");
  body.textContent = "";
  body.scrollTop = 0;
  const panel = el("div", { class: "help-panel" });
  ({ guide: guidePanel, manual: manualPanel, keys: keysPanel, about: aboutPanel }[helpTab] || guidePanel)(panel);
  body.append(panel);
}

function guidePanel(panel) {
  const done = new Set(state.prefs.toursDone);
  const again = done.has("quick");
  panel.append(el("div", { class: "guide-hero" }, [
    el("span", { class: "guide-hero-icon", html: icon("sparkle", 22) }),
    el("div", {}, [
      el("h4", { text: "快速上手：手把手做一份听力音频" }),
      el("p", { text: "大约 3 分钟。用一份练习稿件，跟着提示完成写稿、生成、试听、插入提示音和导出，不会改动你现有的稿件。" }),
    ]),
    el("button", { class: "btn primary", type: "button", html: `${icon(again ? "restore" : "play", 16)}<span>${again ? "再走一遍" : "开始"}</span>`, onclick: () => runTour("quick") }),
  ]));
  panel.append(el("h3", { text: "专题指引 · 想学哪部分就点哪个" }));
  const grid = el("div", { class: "guide-grid" });
  for (const id of ["tour", "composer", "insert", "voices", "select", "export"]) {
    const def = TOURS[id];
    const steps = def.build().steps.length;
    grid.append(el("button", { class: "guide-card", type: "button", onclick: () => runTour(id) }, [
      el("div", { class: "guide-card-head", html: `${icon(def.icon, 18)}<span>${escapeHtml(def.title)}</span>` }),
      el("p", { text: def.summary }),
      el("div", { class: "guide-card-foot", html: `<span>${steps} 步</span>${done.has(id) ? `<span class="guide-done">${icon("check", 12)}学过了</span>` : ""}<span class="go">${done.has(id) ? "再看一遍" : "开始"}${icon("arrowRight", 13)}</span>` }),
    ]));
  }
  panel.append(grid);
  const note = el("div", { class: "guide-note" }, [el("span", { text: "指引里按 → / ← 翻页，Esc 随时退出。" })]);
  if (done.size) {
    note.append(el("span", { class: "toolbar-gap" }), el("button", { class: "link", type: "button", text: "清除学习记录", onclick: () => { setPref("toursDone", []); renderHelp(); } }));
  }
  panel.append(note);
}

function keysPanel(panel) {
  const grid = el("div", { class: "help-keys" });
  for (const [title, list] of SHORTCUTS) {
    const dl = el("dl");
    for (const [keys, text] of list) {
      const html = keys.split(" / ").map((part) => part.split(/(?<=\S) (?=\S)/).map((key) => `<kbd>${escapeHtml(key)}</kbd>`).join(" ")).join(" / ");
      dl.append(el("dt", { html }), el("dd", { text }));
    }
    grid.append(el("section", {}, [el("h3", { text: title }), dl]));
  }
  panel.append(grid);
}

function aboutPanel(panel) {
  const info = state.info || {};
  panel.append(el("div", { class: "about-card" }, [
    el("span", { class: "help-logo", "aria-hidden": "true", html: `<span class="brand-mark"><i></i><i></i><i></i><i></i></span>` }),
    el("div", {}, [
      el("h4", { html: `声序<span class="about-version">v${escapeHtml(info.version || "")}</span>` }),
      el("p", { text: "听力与朗读配音工作台：把英语听力对话、朗读文章做成带提示音、作答停顿和背景音乐的音频，适合老师出题、学生练听力。" }),
    ]),
  ]));
  const rows = el("div", { class: "about-rows" });
  const row = (key, value, action = null) => rows.append(
    el("span", { class: "k", text: key }),
    el("span", { class: "v", text: value || "—", title: value || "" }),
    el("span", { class: "a" }, action ? [action] : []),
  );
  const openButton = (target) => el("button", { class: "btn small ghost", type: "button", html: `${icon("folder", 14)}<span>打开</span>`, onclick: () => api.reveal(target).catch((error) => toast(error.message, { error: true })) });
  row("版本", `v${info.version || ""}`);
  row("稿件和设置", info.dataRoot || "", info.dataRoot ? openButton(info.dataRoot) : null);
  row("默认导出位置", state.prefs.exportDirectory || info.defaultExportDirectory || "");
  row("在线语音", $("engineHealth")?.querySelector("span")?.textContent || "");
  panel.append(rows);
  panel.append(el("ul", { class: "about-notes", html: [
    "稿件随时<b>自动保存</b>在上面的「稿件和设置」文件夹里；要备份或换电脑继续做，请用「保存」存成 .mvsproj 工程文件。",
    "在线语音使用微软的免费在线朗读服务，需要联网；没有网络时可以切换到「离线校听」检查稿件。",
    "内置提示音和音乐均为 CC0 或公有领域素材，可以自由用于课件与考试；逐条来源见程序目录里的 resources\\app\\library\\CREDITS.md。",
    "第三方组件与许可说明见程序目录中的 SOURCE_AND_REDISTRIBUTION_NOTICE.txt。",
  ].map((line) => `<li>${line}</li>`).join("") }));
}

// ---- 使用手册 ------------------------------------------------------------------------------------------
const MANUAL = [
  { icon: "sparkle", title: "第一次使用：三步做出一段听力", tour: "quick", html: `
    <ol><li>点左上角<b>「新建稿件」</b>，在框里每行写一句，行首用 <b>W:</b> / <b>M:</b> 或人名标出说话人。</li>
    <li>点<b>「生成稿件」</b>（${kbd("Ctrl", "Enter")}），每句都会自动配好声音。</li>
    <li>点<b>「试听整稿」</b>检查一遍，再点右上角<b>「导出」</b>得到 MP3。</li></ol>` },
  { icon: "chat", title: "写对话：说话人、换行与轮换", html: `
    <p>每句台词前面是说话人。行首输入 <b>W:</b>、<b>M:</b>、<b>Tom:</b> 这样的写法会自动识别成角色。</p>
    <ul><li>${kbd("Enter")}：写下一句，对话里自动换成另一个人；${kbd("Shift", "Enter")}：句内换行。</li>
    <li>${kbd("Tab")} / ${kbd("Shift", "Tab")}：切换这一句的说话人；${kbd("Ctrl", "1")}…${kbd("9")}：直接指定第几个角色。</li>
    <li>在句首按 ${kbd("Backspace")} 会和上一句合并。</li></ul>` },
  { icon: "book", title: "写朗读文章", html: `
    <p>把工具栏的<b>写法</b>切到「文章朗读」，接下来按 ${kbd("Enter")} 时由<b>旁白</b>接着读，不会换人。</p>
    <p>一份稿件里可以先有一段朗读、再有一段对话：写法会跟着光标所在的句子自动切换。已经写好的句子，在右侧属性栏的「写法」里改。</p>` },
  { icon: "paste", title: "粘贴整稿、导入 Word", tour: "composer", html: `
    <p>点工具栏<b>「粘贴整稿」</b>（${kbd("Ctrl", "Shift", "V")}），把原文粘贴进去，或把 DOC / DOCX / TXT 文件直接拖进窗口。</p>
    <p>说话人、题号、选项、答案和中文译文会被自动识别；被略过的内容可以在下方逐条恢复。核对、试听后点<b>「加入稿件」</b>。</p>` },
  { icon: "user", title: "角色与声音", tour: "voices", html: `
    <ul><li>点角色卡片上的<b>名字</b>改名；点下面的<b>声音名</b>换声音（列表里 ${kbd("空格")} 试听，${kbd("Enter")} 确定）。</li>
    <li>角色区右上角切换<b>美音 / 英音 / 普通话</b>，所有角色一起换。</li>
    <li>只想让某一句换个声音：选中这一句，在右侧属性栏里改。</li></ul>` },
  { icon: "gauge", title: "语速、音调、音量", tour: "voices", html: `
    <p>工具栏<b>「语速」</b>可以一次设置全部台词、某个角色或所选句子；单句在右侧属性栏里调。</p>
    <p>给角色设语速：点角色卡右边的 <b>⋯</b> →「设置这个角色的语速」。这个角色以后新写的句子也会用这个语速（还没有台词的角色也能先设好），角色卡上会显示一个小标签（如 -20%），点它可以再改。</p>
    <p>数值是百分比：语速 -20 就是 0.8 倍速，+10 是 1.1 倍速。点常用值或直接输入，${kbd("↑")} ${kbd("↓")} 微调。</p>` },
  { icon: "pauseGap", title: "停顿与作答留白", tour: "insert", html: `
    <p>每句后面的小标签（如 0.7s）是说完后的停顿，<b>点它</b>就能改。</p>
    <p>需要专门的答题时间时，用「插入 → 停顿」（${kbd("Ctrl", "Shift", "P")}）插一段空白，选中后在属性栏改秒数。</p>` },
  { icon: "bell", title: "提示音、音乐和背景音乐", tour: "insert", html: `
    <ul><li><b>提示音</b>：「插入」菜单里点最近用过的，或「更多提示音…」去库里挑；${kbd("Ctrl", "Shift", "B")} 插入上次用的那个。</li>
    <li><b>音乐</b>：片头、片尾、转场，插在某一句的上方或下方。</li>
    <li><b>背景音乐</b>：工具栏「背景音乐」，循环铺满整稿，有人说话时自动压低。</li>
    <li>自己的音频：把文件拖进窗口，会放进「我的上传」并插入到当前位置。</li></ul>` },
  { icon: "check", title: "多选、拖动排序与批量修改", tour: "select", html: `
    <ul><li>点行号旁的<b>小方框</b>勾选；按住往下拖连续勾选；${kbd("Shift")} 点选一段；${kbd("Ctrl", "A")} 全选，${kbd("Esc")} 取消。</li>
    <li>选中后底部出现操作栏：换角色、改停顿、语速、改为朗读 / 两人轮流、再读一遍、停用、试听、删除。</li>
    <li>按住<b>行号</b>上下拖动调整顺序，或用 ${kbd("Alt", "↑")} / ${kbd("Alt", "↓")}。</li></ul>` },
  { icon: "repeat", title: "对话播放两遍", tour: "select", html: `
    <p>考试里「每段对话读两遍」：选中整段对话 → 点底部操作栏的<b>「再读一遍」</b>，会在后面复制一份。</p>
    <p>用「粘贴整稿」时，也可以在节奏里选「逐句读两遍」做跟读材料。</p>` },
  { icon: "layout", title: "考试模板", tour: "insert", html: `
    <p>左侧<b>「考试模板」</b>能一键生成开场白、提示音和几个题组（可选四级、六级风格或校内听力），每组默认播放两遍。</p>
    <p>生成后把每个题组的原文粘贴到对应位置即可。</p>` },
  { icon: "play", title: "试听", html: `
    <ul><li>单句：点句子右边的 ▶，或 ${kbd("Ctrl", "Enter")}。</li>
    <li>整稿：${kbd("F5")} 从头播放，${kbd("Shift", "F5")} 从当前句开始；${kbd("空格")} 暂停，${kbd("Esc")} 停止。</li>
    <li>底部进度条可以点击跳转；试听速度只影响试听，不影响导出。</li></ul>` },
  { icon: "export", title: "导出音频、字幕和听力原文", tour: "export", html: `
    <p>点右上角<b>「导出」</b>（${kbd("Ctrl", "E")}），选音质（一般用「高清」）、文件名和保存位置，点「开始导出」。</p>
    <p>可以同时勾选生成<b>字幕</b>（SRT / LRC）和<b>听力原文</b>（TXT）。听力原文也能在属性栏的「稿件概览」里一键复制，直接粘贴到 Word。</p>` },
  { icon: "save", title: "保存、打开与另存为", tour: "export", html: `
    <p>稿件会<b>自动保存</b>在软件里，下次打开还在。</p>
    <ul><li><b>保存</b>（${kbd("Ctrl", "S")}）：存成 .mvsproj 工程文件；存过的再按就直接存回原文件。</li>
    <li><b>另存为</b>（${kbd("Ctrl", "Shift", "S")}）：存一份新的。</li>
    <li><b>打开</b>（${kbd("Ctrl", "O")}）：打开工程文件，也可以把文件拖进窗口。</li></ul>` },
  { icon: "cloud", title: "在线语音和离线校听", tour: "export", html: `
    <p><b>在线</b>是微软的自然人声，需要联网。左下角绿点表示正常；连接出问题时软件会自动重连，也可以点它手动「重新连接」。</p>
    <p>没有网络时切换到<b>「离线校听」</b>，用电脑自带的机械音检查台词和停顿。正式导出前记得切回在线。</p>` },
  { icon: "sun", title: "显示：主题、字号、字体和宽度", html: `
    <p>左下角<b>「显示」</b>里可以换浅色 / 深色主题、台词字号和字体，以及稿件区的宽度（适中、宽、铺满）。</p>
    <p>${kbd("Ctrl", "B")} 收起左侧栏，${kbd("Ctrl", "Alt", "B")} 收起右侧属性栏，拖动属性栏左边缘能调宽。</p>` },
  { icon: "search", title: "查找与替换", html: `
    <p>${kbd("Ctrl", "F")} 查找台词，只显示找到的句子；${kbd("Ctrl", "H")} 查找与替换，比如把 Tom 全部换成 Jack，可以只在选中的句子里替换。</p>` },
  { icon: "help", title: "常见问题", html: `
    <p><b>点试听没有声音？</b>先看左下角的状态点：红色说明在线语音连不上，点它「重新连接」，或暂时改用离线校听。</p>
    <p><b>不小心删错了？</b>按 ${kbd("Ctrl", "Z")} 撤销，${kbd("Ctrl", "Y")} 重做。</p>
    <p><b>换电脑怎么继续？</b>用「保存」存成 .mvsproj 文件，拷过去后「打开工程文件」。</p>
    <p><b>导出很慢？</b>第一次需要合成每一句；试听过的句子会缓存，之后再导出通常只要几秒。</p>` },
];
const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
function manualPanel(panel) {
  const input = el("input", { type: "search", placeholder: "搜索，例如：停顿、换声音、播放两遍", "aria-label": "搜索使用手册", spellcheck: "false" });
  const search = el("label", { class: "find wide manual-search" }, [el("span", { html: icon("search", 15) }), input]);
  const list = el("div", { class: "manual-list" });
  const render = () => {
    const query = input.value.trim().toLowerCase();
    list.textContent = "";
    const items = MANUAL.filter((item) => !query || item.title.toLowerCase().includes(query) || plain(item.html).toLowerCase().includes(query));
    if (!items.length) { list.append(el("div", { class: "manual-empty", text: "没有找到相关内容，换个说法试试" })); return; }
    for (const item of items) {
      const title = query ? escapeHtml(item.title).replace(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (match) => `<mark>${match}</mark>`) : escapeHtml(item.title);
      const content = el("div", { class: "manual-content", html: item.html });
      if (item.tour) content.append(el("button", { class: "btn small", type: "button", html: `${icon("route", 14)}<span>带我操作一遍：${escapeHtml(TOURS[item.tour].title)}</span>`, onclick: () => runTour(item.tour) }));
      const details = el("details", { class: "manual-item", open: Boolean(query) && items.length <= 4 }, [
        el("summary", { html: `${icon(item.icon, 16)}<span>${title}</span><span class="chev">${icon("chevron", 14)}</span>` }),
        content,
      ]);
      list.append(details);
    }
  };
  input.addEventListener("input", render);
  render();
  panel.append(search, list);
  requestAnimationFrame(() => input.focus());
}
