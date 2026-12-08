<script setup>
import { ref, computed } from "vue";
import Icon from "./Icon.vue";
import { copyText } from "../api";
const emit = defineEmits(["toast", "create"]);
const elements = [
  {
    name: "角色",
    question: "希望 AI 以什么专业视角工作？",
    ex: "你是一位熟悉校园活动的宣传文案编辑。",
    tip: "角色用于确定视角，不需要堆叠“大师”“顶级”等形容词。",
    icon: "UserRound",
  },
  {
    name: "任务",
    question: "这次具体要完成什么？",
    ex: "请为校园迎新晚会写一篇公众号预告。",
    tip: "用明确的动作描述结果，一次聚焦一个主要任务。",
    icon: "Target",
  },
  {
    name: "背景",
    question: "写给谁、用在哪里、为什么要做？",
    ex: "读者为新生，目标是介绍晚会并鼓励大家到场。",
    tip: "提供目标受众、使用场合和已有情况，减少模型猜测。",
    icon: "PanelsTopLeft",
  },
  {
    name: "输入",
    question: "有哪些必须使用的真实资料？",
    ex: "主题：让我们一起出发吧！时间：9 月 20 日 19:00；地点：学校体育馆。",
    tip: "把素材与指令分开。涉及日期、名称和数字时，明确以输入为准。",
    icon: "FileInput",
  },
  {
    name: "约束",
    question: "什么必须做到，什么不能出现？",
    ex: "300 字以内，表达自然，保留主题原文，不虚构嘉宾和节目。",
    tip: "具体可检查的约束比“高级一点”“写好一点”更有用。",
    icon: "ListChecks",
  },
  {
    name: "输出格式",
    question: "希望以什么结构交付？",
    ex: "先给出 3 个标题，再给出正文，最后列出待确认信息。",
    tip: "明确结构、字数与字段，让结果便于直接使用和检查。",
    icon: "LayoutTemplate",
  },
];
const example = `【角色】\n你是一位熟悉校园活动的宣传文案编辑。\n\n【任务】\n为迎新晚会写一篇公众号预告，介绍活动并鼓励新生到场。\n\n【背景】\n读者是刚入学的新生。语气亲切、有青春感，避免幼稚或过度煽情。\n\n【输入资料】\n主题：让我们一起出发吧！\n时间：9 月 20 日 19:00\n地点：学校体育馆\n活动形式：歌唱、舞蹈、互动环节\n以上仅为写法示范中的虚构活动资料，不代表真实活动通知。\n\n【约束】\n正文 300 字以内；主题原文不得改动。只使用提供的信息，不虚构嘉宾、节目名称、奖品或报名方式。信息不足时先标注待确认。\n\n【输出格式】\n1. 三个不同角度的标题，每个不超过 20 字。\n2. 一篇包含开头、活动介绍、到场邀请的正文。\n3. 一份需要主办方确认的信息清单。\n\n提交前检查：事实是否与输入一致，字数是否符合要求，读者能否找到时间和地点。`;
const builder = ref(elements.map(() => ""));
const built = computed(() =>
  elements
    .map((e, i) => `【${e.name}】\n${builder.value[i] || e.ex}`)
    .join("\n\n"),
);
async function copy(text) {
  try {
    await copyText(text);
    emit("toast", "示范已复制");
  } catch (e) {
    emit("toast", e.message);
  }
}
</script>
<template>
  <section class="guide">
    <div class="page-heading">
      <span class="overline">写法指南</span>
      <h1>好提示词，从说清楚开始。</h1>
      <p>把一个模糊的想法，拆成 AI 能理解、你能检查的六个要素。</p>
    </div>
    <div class="guide-intro">
      <Icon name="Lightbulb" :size="22" />
      <p>
        不必每次写满六项。简单任务可以简写，复杂任务再补齐背景和边界。以下是本站编辑经验与示范，不是效果保证。
      </p>
    </div>
    <div class="elements-grid">
      <article v-for="e in elements" :key="e.name" class="element-card">
        <Icon :name="e.icon" :size="22" />
        <h2>{{ e.name }}</h2>
        <h3>{{ e.question }}</h3>
        <blockquote>{{ e.ex }}</blockquote>
        <p>{{ e.tip }}</p>
      </article>
    </div>
    <section class="guide-example">
      <div>
        <span class="overline">完整范例 · 校园活动</span>
        <h2>把六个要素连起来</h2>
        <p>这是一份可以直接复制的完整示范。替换活动资料，就能用于你的任务。</p>
        <button class="primary" @click="copy(example)">
          <Icon name="Copy" :size="17" />一键复制完整示范
        </button>
        <p class="fineprint">示范中的活动时间、地点为虚构资料。</p>
      </div>
      <pre class="prompt-full">{{ example }}</pre>
    </section>
    <section class="builder">
      <div class="section-title">
        <div>
          <h2>动手写一条自己的提示词</h2>
          <p class="muted">按要素填写，右侧实时生成。留空时使用示范内容。</p>
        </div>
      </div>
      <div class="builder-grid">
        <div class="form-stack">
          <label v-for="(e, i) in elements" :key="e.name"
            >{{ e.name
            }}<textarea
              v-model="builder[i]"
              rows="2"
              :placeholder="e.ex"
              maxlength="3000"
            />
          </label>
        </div>
        <div class="builder-preview">
          <pre class="prompt-full">{{ built }}</pre>
          <div class="button-row">
            <button class="primary" @click="copy(built)">
              <Icon name="Copy" :size="16" />复制我的提示词</button
            ><button class="secondary" @click="emit('create', built)">
              保存到我的库
            </button>
          </div>
        </div>
      </div>
    </section>
    <section class="iteration">
      <Icon name="RefreshCw" :size="22" />
      <div>
        <h3>最后一步：用结果反过来修改提示词</h3>
        <p>
          检查事实、格式和约束是否满足。如果结果不理想，指出具体差异，再补充一个好示例。不要只重复“再好一点”。复杂任务可以先让
          AI 提纲，再逐段完成。
        </p>
      </div>
    </section>
  </section>
</template>
