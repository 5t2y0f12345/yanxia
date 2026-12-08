<script setup>
import { reactive, ref, computed } from "vue";
import Modal from "./Modal.vue";
import Icon from "./Icon.vue";
import { api, user, toolsList, domains, can } from "../api";
const props = defineProps({
  prompt: Object,
  categories: Array,
  submitMode: Boolean,
  reviewPolicy: Object,
});
const emit = defineEmits(["close", "saved"]);
const p = props.prompt;
const form = reactive({
  title: p?.title || "",
  summary: p?.summary || "",
  category: p?.category || props.categories[0]?.id || "",
  tool: p?.tool || "通用对话",
  domain: p?.domain || "通用",
  tags: p?.tags?.join("，") || "",
  content: p?.content || "",
  basis: p?.basis || "",
  example: p?.example || "",
  sourceType: p?.sourceType || "original",
  sourceAuthor: p?.sourceAuthor || "",
  sourceUrl: p?.sourceUrl || "",
  sourceNote: p?.sourceNote || "",
  allowMinorEdits: p?.allowMinorEdits !== false,
});
const initial = JSON.stringify(form),
  discard = ref(false);
const dirty = computed(() => JSON.stringify(form) !== initial);
function requestClose() {
  if (busy.value) return;
  if (dirty.value) discard.value = true;
  else emit("close");
}
const busy = ref(false),
  error = ref(""),
  savedId = ref(p?.id),
  version = ref(p?.version);
const action = ref(props.submitMode ? "submit" : "save");
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const body = {
      ...form,
      tags: form.tags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean),
      version: version.value,
    };
    let saved = await api(
      savedId.value ? `/prompts/${savedId.value}` : "/prompts",
      { method: savedId.value ? "PUT" : "POST", body },
    );
    savedId.value = saved.id;
    version.value = saved.version;
    if (action.value !== "save") {
      saved = await api(`/prompts/${saved.id}/submit`, {
        method: "POST",
        body: { version: saved.version },
      });
      version.value = saved.version;
      if (action.value === "publish")
        await api(`/prompts/${saved.id}/review`, {
          method: "POST",
          body: { action: "approve", version: saved.version },
        });
    }
    emit(
      "saved",
      action.value === "save"
        ? p?.id && !p.owned
          ? "公共内容已更新"
          : "已保存到我的提示词"
        : action.value === "publish"
          ? "已发布到公共库"
          : "投稿已提交，可在“我的投稿”查看进度",
    );
    emit("close");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal
    :title="
      submitMode ? '投稿好用的提示词' : p?.id ? '编辑提示词' : '创建你的提示词'
    "
    wide
    :dismissible="!busy"
    @close="requestClose"
    ><form class="editor-form" @submit.prevent="submit">
      <div class="modal-body form-stack">
        <div class="notice">
          <Icon
            :name="submitMode ? 'Send' : 'LockKeyhole'"
            :size="18"
          /><span>{{
            submitMode
              ? "分享你觉得好用的提示词。作者、来源可选；缺少作者时显示佚名。审核通过后才会公开。"
              : p?.id && !p.owned
                ? "正在编辑公共库内容，保存后立即更新；历史版本可在后台查看。"
                : "默认私有。投稿以本次保存内容送审，公开版本在审核通过后才更新。"
          }}</span>
        </div>
        <div class="form-grid">
          <label class="span-2"
            >标题<input
              v-model="form.title"
              required
              minlength="2"
              maxlength="100"
              placeholder="给这条提示词一个清晰的名字" /></label
          ><label class="span-2"
            >一句话用途<input
              v-model="form.summary"
              required
              minlength="5"
              maxlength="300"
              placeholder="它能帮助用户完成什么任务？" /></label
          ><label
            >场景分类<select v-model="form.category" required>
              <option v-for="c in categories" :key="c.id" :value="c.id">
                {{ c.name }}
              </option>
            </select></label
          ><label
            >适用工具<select v-model="form.tool">
              <option v-for="t in toolsList" :key="t">{{ t }}</option>
            </select></label
          ><label
            >应用领域<select v-model="form.domain">
              <option v-for="d in domains" :key="d">{{ d }}</option>
            </select></label
          ><label
            >标签（逗号分隔，最多 8 个）<input
              v-model="form.tags"
              maxlength="160"
              placeholder="例如：分镜，校园，创作"
          /></label>
        </div>
        <label
          >提示词正文<textarea
            v-model="form.content"
            required
            minlength="10"
            maxlength="20000"
            rows="8"
            placeholder="明确角色、任务、背景、输入、约束、输出格式。可用 {{主题}} 定义可填写的变量。"
          />
        </label>
        <div class="form-grid">
          <label
            >写法依据<textarea
              v-model="form.basis"
              rows="4"
              maxlength="5000"
              placeholder="说明每个要素为什么这样写。引用资料请注明，个人经验请如实标注。"
            /></label
          ><label
            >使用示范<textarea
              v-model="form.example"
              rows="4"
              maxlength="5000"
              placeholder="给出已填写变量的完整示范，用户可直接复制。"
            />
          </label>
        </div>
        <div class="section-label">
          <Icon name="Quote" :size="18" />作者与出处
          <span>可选；缺少作者时显示佚名</span>
        </div>
        <div class="form-grid">
          <label
            >来源类型<select v-model="form.sourceType">
              <option value="original">本人原创</option>
              <option value="reference">转载 / 改编</option>
            </select></label
          ><label
            >原作者<input
              v-model="form.sourceAuthor"
              maxlength="100"
              placeholder="真实署名或公开昵称，留空为佚名" /></label
          ><label v-if="form.sourceType === 'reference'" class="span-2"
            >原始来源链接<input
              v-model="form.sourceUrl"
              type="url"
              maxlength="1000"
              placeholder="https://…" /></label
          ><label class="span-2"
            >{{
              form.sourceType === "original"
                ? "原创说明"
                : "出处与授权 / 引用说明"
            }}<textarea
              v-model="form.sourceNote"
              rows="2"
              maxlength="2000"
              :placeholder="
                form.sourceType === 'original'
                  ? '说明原创过程；如参考了资料，请同时注明。'
                  : '注明原文名称、原作者及授权情况；仅填写链接不代表获得转载授权。'
              "
            />
          </label>
        </div>
        <div v-if="reviewPolicy?.enabled" class="notice">
          投稿会将填写的内容发送至 DeepSeek
          进行初审，账户邮箱和密码不会发送；稿件可能自动收录、退回或转人工，结果可查看并申请复核。
        </div>
        <label class="check-label"
          ><input
            type="checkbox"
            v-model="form.allowMinorEdits"
          />允许修正不改变原意的错别字、标点和局部语病。原稿会保留。</label
        >
        <p v-if="error" role="alert" class="error">{{ error }}</p>
      </div>
      <div v-if="discard" class="discard-prompt" role="alert">
        <p>还有未保存的修改，是否放弃？</p>
        <div class="button-row">
          <button type="button" class="secondary" @click="discard = false">
            继续编辑</button
          ><button
            type="button"
            class="text-button danger"
            @click="emit('close')"
          >
            放弃修改并关闭
          </button>
        </div>
      </div>
      <footer class="modal-footer">
        <button
          type="button"
          class="secondary"
          :disabled="busy"
          @click="requestClose"
        >
          取消</button
        ><button class="secondary" :disabled="busy" @click="action = 'save'">
          {{ p?.id && !p.owned ? "保存公共内容" : "保存私有稿件" }}</button
        ><button
          v-if="!p?.id || p.owned"
          class="primary"
          :disabled="busy"
          @click="
            action = can('review') && can('content') ? 'publish' : 'submit'
          "
        >
          <Icon name="Send" :size="16" />{{
            busy
              ? "保存中…"
              : can("review") && can("content")
                ? "保存并发布"
                : "保存并投稿"
          }}
        </button>
      </footer>
    </form></Modal
  >
</template>
