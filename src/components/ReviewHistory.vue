<script setup>
import { ref, onMounted } from "vue";
import Modal from "./Modal.vue";
import Icon from "./Icon.vue";
import { api, user, can } from "../api";
const props = defineProps({ prompt: Object });
const emit = defineEmits(["close", "changed", "toast"]);
const records = ref([]),
  error = ref(""),
  loading = ref(true),
  appeal = ref(""),
  busy = ref(false);
onMounted(async () => {
  try {
    records.value = await api("/prompts/" + props.prompt.id + "/reviews");
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
async function requestAppeal() {
  busy.value = true;
  try {
    await api("/prompts/" + props.prompt.id + "/appeal", {
      method: "POST",
      body: { note: appeal.value, version: props.prompt.version },
    });
    emit("toast", "已申请人工复核，不会再次自动驳回");
    emit("changed");
    emit("close");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
const labels = {
  pass: "自动收录",
  reject: "自动退回",
  manual: "转人工",
  stale: "结果未应用",
};
</script>
<template>
  <Modal title="投稿审核记录" wide @close="emit('close')"
    ><div class="modal-body form-stack">
      <h3>{{ prompt.title }}</h3>
      <p v-if="error" class="error">{{ error }}</p>
      <p v-if="loading" class="muted">正在读取审核记录…</p>
      <p v-else-if="!records.length" class="muted">
        暂无自动审核记录。{{ prompt.reviewNote }}
      </p>
      <article v-for="r in records" :key="r.id" class="review-record">
        <div class="section-title">
          <strong>{{
            r.status === "done" ? labels[r.outcome] || "已处理" : "AI 初审中"
          }}</strong
          ><small>{{ new Date(r.created).toLocaleString("zh-CN") }}</small>
        </div>
        <p>{{ r.note }}</p>
        <p v-if="r.result?.modify_note" class="muted">
          修改说明：{{ r.result.modify_note }}
        </p>
        <p v-if="r.result?.reason" class="muted">
          退回依据：{{ r.result.reason }}
        </p>
        <div v-if="r.result?.evidence?.length" class="review-evidence">
          <p v-for="(e, i) in r.result.evidence" :key="i">
            <q>{{ e.excerpt }}</q> — {{ e.note }}
          </p>
        </div>
        <details>
          <summary>查看投稿原文</summary>
          <pre class="prompt-full">{{ r.snapshot.content }}</pre>
        </details>
        <details
          v-if="
            r.result?.fixed_content &&
            r.result.fixed_content !== r.snapshot.content
          "
        >
          <summary>查看 AI 建议修订全文</summary>
          <pre class="prompt-full">{{ r.result.fixed_content }}</pre>
        </details>
        <small class="muted">{{ r.model }} · 规则 {{ r.policy_version }}</small>
      </article>
      <form
        v-if="prompt.owned && prompt.status === 'rejected'"
        class="form-stack appeal-form"
        @submit.prevent="requestAppeal"
      >
        <h3>对审核结果有异议？</h3>
        <label
          >人工复核说明<textarea
            v-model="appeal"
            minlength="5"
            maxlength="1000"
            required
            rows="3"
            placeholder="请说明你认为需要人工重新判断的地方"
          /></label
        ><button class="primary" :disabled="busy">
          <Icon name="Send" :size="16" />申请人工复核
        </button>
      </form>
    </div></Modal
  >
</template>
