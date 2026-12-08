<script setup>
import { ref, computed } from "vue";
import Modal from "./Modal.vue";
import Icon from "./Icon.vue";
import { copyText, api } from "../api";
const props = defineProps({ prompt: Object, category: Object });
const emit = defineEmits(["close", "favorite", "clone", "toast"]);
const tab = ref("content"),
  values = ref({});
const vars = computed(() => [
  ...new Set(
    [...props.prompt.content.matchAll(/\{\{([^{}]+)\}\}/g)].map((v) =>
      v[1].trim(),
    ),
  ),
]);
const filled = computed(() =>
  props.prompt.content.replace(
    /\{\{([^{}]+)\}\}/g,
    (full, key) => values.value[key.trim()]?.trim() || full,
  ),
);
async function copy(text) {
  try {
    await copyText(text);
    emit("toast", "已复制，可粘贴到你的 AI 工具");
    api(`/prompts/${props.prompt.id}/copy`, { method: "POST", body: {} }).catch(
      () => {},
    );
  } catch (e) {
    emit("toast", e.message);
  }
}
</script>
<template>
  <Modal title="提示词预览" drawer @close="emit('close')"
    ><div class="modal-body detail-body">
      <div class="detail-meta">
        <span class="soft-tag">{{ category?.name }}</span
        ><span>{{ prompt.tool }} · {{ prompt.domain }}</span
        ><span>v{{ prompt.version }}</span>
      </div>
      <h1>{{ prompt.title }}</h1>
      <p class="muted">{{ prompt.summary }}</p>
      <div class="detail-tabs">
        <button :class="{ active: tab === 'content' }" @click="tab = 'content'">
          提示词</button
        ><button :class="{ active: tab === 'basis' }" @click="tab = 'basis'">
          写法依据</button
        ><button
          :class="{ active: tab === 'example' }"
          @click="tab = 'example'"
        >
          使用示范</button
        ><button :class="{ active: tab === 'source' }" @click="tab = 'source'">
          作者与出处
        </button>
      </div>
      <template v-if="tab === 'content'"
        ><div v-if="vars.length" class="variable-panel">
          <div class="section-label">
            <Icon name="SlidersHorizontal" :size="17" />填入你的需求
          </div>
          <p class="muted small">
            填写后，下方模板会自动替换。未填写的变量会保留。
          </p>
          <div class="form-grid">
            <label v-for="v in vars" :key="v"
              >{{ v
              }}<input
                v-model="values[v]"
                :placeholder="'填写' + v"
                maxlength="4000"
            /></label>
          </div>
        </div>
        <div class="code-heading">
          <span>完整提示词</span
          ><button class="text-button" @click="copy(prompt.content)">
            <Icon name="Copy" :size="14" />复制原始模板
          </button>
        </div>
        <pre class="prompt-full">{{ filled }}</pre>
      </template>
      <div v-else-if="tab === 'basis'" class="reading-block">
        <h3>为什么这样写？</h3>
        <p>
          {{
            prompt.basis ||
            "作者暂未补充写法依据。可参考“写法指南”中的六个基本要素。"
          }}
        </p>
        <div class="notice">
          效果取决于模型、输入与任务。本站不会把作者经验标记为经验证的效果结论。
        </div>
      </div>
      <div v-else-if="tab === 'example'" class="reading-block">
        <h3>使用示范</h3>
        <p>
          {{
            prompt.example ||
            "作者暂未提供示范。可以先填写模板变量，再复制使用。"
          }}
        </p>
        <button
          v-if="prompt.example"
          class="secondary"
          @click="copy(prompt.example)"
        >
          <Icon name="Copy" :size="16" />复制示范
        </button>
      </div>
      <div v-else class="reading-block">
        <h3>
          {{
            prompt.sourceType === "original"
              ? "原创提示词"
              : "转载 / 改编提示词"
          }}
        </h3>
        <dl>
          <dt>原作者</dt>
          <dd>{{ prompt.sourceAuthor || "未填写" }}</dd>
          <dt>出处说明</dt>
          <dd>{{ prompt.sourceNote || "暂无说明" }}</dd>
          <template v-if="prompt.sourceUrl"
            ><dt>来源链接</dt>
            <dd>
              <a
                :href="prompt.sourceUrl"
                target="_blank"
                rel="noopener noreferrer"
                >查看原始来源 <Icon name="ExternalLink" :size="14"
              /></a></dd
          ></template>
          <dt>更新时间</dt>
          <dd>{{ new Date(prompt.updated).toLocaleString("zh-CN") }}</dd>
        </dl>
      </div>
    </div>
    <footer class="modal-footer">
      <button class="secondary" @click="emit('favorite', prompt)">
        <Icon
          :name="prompt.favorite ? 'BookmarkCheck' : 'Bookmark'"
          :size="17"
        />{{ prompt.favorite ? "已收藏" : "收藏" }}</button
      ><button class="secondary" @click="emit('clone', prompt)">
        另存为我的提示词</button
      ><button class="primary" @click="copy(filled)">
        <Icon name="Copy" :size="17" />复制提示词
      </button>
    </footer></Modal
  >
</template>
