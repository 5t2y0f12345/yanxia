<script setup>
import { ref, onMounted, onUnmounted, watch } from "vue";
import { api, feedbackEvents } from "../api";
import Icon from "./Icon.vue";
const props = defineProps({ admin: Boolean });
const emit = defineEmits(["toast", "summary"]);
const items = ref([]),
  total = ref(0),
  page = ref(1),
  filter = ref(""),
  selected = ref(null),
  detail = ref(null),
  error = ref(""),
  loading = ref(false),
  busy = ref(false),
  reply = ref(""),
  connected = ref(false),
  config = ref(null),
  showForm = ref(false);
const title = ref(""),
  category = ref("idea"),
  content = ref("");
const labels = { open: "待回复", replied: "已回复", closed: "已处理" },
  types = { issue: "问题反馈", idea: "功能建议", other: "其他意见" },
  mailLabels = {
    queued: "待发送",
    sending: "发送中",
    sent: "已提交发件服务器",
    failed: "发送失败",
  };
let stream,
  timer,
  listSeq = 0,
  detailSeq = 0,
  disposed = false;
const replyDrafts = new Map();
const scope = () => (props.admin ? "admin" : "mine");
async function load() {
  const n = ++listSeq;
  loading.value = true;
  try {
    const d = await api(
      "/feedback?" +
        new URLSearchParams({
          scope: scope(),
          status: filter.value,
          page: page.value,
        }),
    );
    if (disposed || n !== listSeq) return;
    items.value = d.items;
    total.value = d.total;
    emit("summary", d.openCount);
  } catch (e) {
    error.value = e.message;
  } finally {
    if (n === listSeq) loading.value = false;
  }
}
async function open(id) {
  if (busy.value) return;
  if (selected.value) replyDrafts.set(selected.value, reply.value);
  selected.value = id;
  reply.value = replyDrafts.get(id) || "";
  detail.value = null;
  error.value = "";
  await refreshDetail();
}
async function refreshDetail() {
  if (!selected.value) return;
  const id = selected.value,
    n = ++detailSeq;
  try {
    const d = await api("/feedback/" + id);
    if (!disposed && n === detailSeq && selected.value === id) detail.value = d;
  } catch (e) {
    error.value = e.message;
  }
}
async function refresh() {
  await Promise.all([load(), refreshDetail()]);
}
async function send() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api("/feedback", {
      method: "POST",
      body: {
        title: title.value,
        category: category.value,
        content: content.value,
      },
    });
    title.value = "";
    content.value = "";
    showForm.value = false;
    page.value = 1;
    filter.value = "";
    selected.value = result.id;
    reply.value = "";
    detail.value = null;
    await refreshDetail();
    await load();
    emit("toast", "反馈已提交，可在这里查看管理员回复");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function respond() {
  if (busy.value || !detail.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/feedback/" + detail.value.id + "/messages?scope=" + scope(), {
      method: "POST",
      body: { content: reply.value, version: detail.value.version },
    });
    reply.value = "";
    replyDrafts.delete(detail.value.id);
    await refresh();
    emit(
      "toast",
      props.admin ? "回复已发送，用户可在线查看" : "补充说明已提交",
    );
  } catch (e) {
    error.value = e.message;
    if (e.status === 409) await refreshDetail();
  } finally {
    busy.value = false;
  }
}
async function status(value) {
  if (busy.value || !detail.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/feedback/" + detail.value.id + "/status", {
      method: "PATCH",
      body: { status: value, version: detail.value.version },
    });
    await refresh();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function retry(n) {
  if (busy.value || !detail.value) return;
  busy.value = true;
  try {
    await api(`/feedback/${detail.value.id}/notifications/${n.id}/retry`, {
      method: "POST",
      body: {},
    });
    await refreshDetail();
    emit("toast", "通知已重新加入发送队列");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
function connect() {
  stream = feedbackEvents(scope());
  stream.addEventListener("ready", () => {
    connected.value = true;
    clearInterval(timer);
    timer = null;
    refresh();
  });
  stream.addEventListener("changed", () => {
    refresh();
  });
  stream.addEventListener("expired", () => {
    stream.close();
    connected.value = false;
    clearInterval(timer);
    timer = null;
    error.value = "登录已过期或权限已改变，请重新登录";
  });
  stream.onerror = () => {
    connected.value = false;
    if (!timer) timer = setInterval(refresh, 10000);
  };
}
watch([page, filter], load);
onMounted(async () => {
  try {
    config.value = await api("/feedback/config");
    await load();
    if (!disposed) connect();
  } catch (e) {
    error.value = e.message;
  }
});
onUnmounted(() => {
  disposed = true;
  stream?.close();
  clearInterval(timer);
});
</script>
<template>
  <section class="feedback-panel">
    <div class="feedback-heading">
      <div>
        <span class="overline">{{ admin ? "用户反馈" : "意见与建议" }}</span>
        <h1 v-if="!admin">你的意见，我们认真听。</h1>
        <h2 v-else>把每一条反馈，落到实处。</h2>
        <p class="muted">
          {{
            admin
              ? "查看反馈、在线回复并跟进处理状态。"
              : "遇到问题，或有新的想法，都可以在这里告诉我们。"
          }}
        </p>
      </div>
      <button v-if="!admin" class="primary" @click="showForm = !showForm">
        <Icon name="Plus" :size="17" />写一条反馈
      </button>
    </div>
    <div class="feedback-live">
      <span>{{
        connected ? "实时更新已连接" : "连接恢复中，暂每 10 秒刷新"
      }}</span><button class="text-button" @click="refresh">立即刷新</button>
    </div>
    <p v-if="admin && config && !config.emailConfigured" class="notice">
      QQ SMTP 尚未配置。反馈已保存，通知会在配置完成并重启后发送至
      {{ config.recipient }}。
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <form
      v-if="showForm && !admin"
      class="feedback-compose form-stack"
      @submit.prevent="send"
    >
      <h2>提交反馈</h2>
      <div class="form-grid">
        <label
          >反馈类型<select v-model="category" :disabled="busy">
            <option v-for="(text, key) in types" :key="key" :value="key">
              {{ text }}
            </option>
          </select></label
        ><label
          >标题<input
            v-model="title"
            :disabled="busy"
            minlength="2"
            maxlength="100"
            required
            placeholder="一句话描述问题或建议"
        /></label>
      </div>
      <label
        >详细说明<textarea
          v-model="content"
          :disabled="busy"
          minlength="10"
          maxlength="5000"
          required
          rows="6"
          placeholder="请描述遇到的问题、操作步骤、期望的结果，或你希望新增的功能。"
        />
      </label>
      <p class="fineprint">
        反馈仅你和有反馈管理权限的管理员可查看；内容会邮件通知最高管理员。请不要填写密码、验证码或
        API 密钥。
      </p>
      <div class="button-row">
        <button class="primary" :disabled="busy">
          {{ busy ? "提交中…" : "提交反馈" }}</button><button
          type="button"
          class="secondary"
          @click="showForm = false"
        >
          暂不提交
        </button>
      </div>
    </form>
    <div class="feedback-layout">
      <aside class="feedback-list">
        <div class="feedback-list-tools">
          <label
            >状态<select v-model="filter" @change="page = 1">
              <option value="">全部反馈</option>
              <option v-for="(text, key) in labels" :key="key" :value="key">
                {{ text }}
              </option>
            </select></label
          ><span class="muted">{{ total }} 条</span>
        </div>
        <p v-if="loading && !items.length" class="muted">正在读取反馈…</p>
        <p v-else-if="!items.length" class="feedback-empty">
          {{
            admin
              ? "暂无对应反馈。新的反馈会自动出现在这里。"
              : "还没有反馈记录。欢迎留下你的意见。"
          }}
        </p>
        <button
          v-for="f in items"
          :key="f.id"
          class="feedback-item"
          :disabled="busy"
          :class="{ active: selected === f.id }"
          @click="open(f.id)"
        >
          <span class="feedback-item-meta"
            ><span>{{ types[f.category] }}</span
            ><span
              class="status-tag"
              :class="f.status === 'open' ? 'pending' : 'approved'"
              >{{ labels[f.status] }}</span
            ></span
          ><strong>{{ f.title }}</strong
          ><small
            >{{ admin ? f.user_name + " · " : ""
            }}{{ new Date(f.updated).toLocaleString("zh-CN") }}</small
          >
        </button>
        <div v-if="total > 20" class="pagination">
          <button class="secondary" :disabled="page <= 1" @click="page--">
            上一页</button
          ><span>{{ page }}</span
          ><button
            class="secondary"
            :disabled="page * 20 >= total"
            @click="page++"
          >
            下一页
          </button>
        </div>
      </aside>
      <article class="feedback-detail">
        <template v-if="detail"
          ><div class="feedback-detail-heading">
            <div>
              <h2>{{ detail.title }}</h2>
              <p class="muted">
                {{ types[detail.category] }} · {{ labels[detail.status] }} ·
                编号 {{ detail.id.slice(0, 8) }}
              </p>
            </div>
            <button
              v-if="admin"
              class="secondary"
              :disabled="busy"
              @click="status(detail.status === 'closed' ? 'open' : 'closed')"
            >
              {{ detail.status === "closed" ? "重新打开" : "标记已处理" }}
            </button>
          </div>
          <div class="feedback-thread">
            <section
              v-for="m in detail.messages"
              :key="m.id"
              class="feedback-message"
              :class="{ staff: m.kind === 'admin' }"
            >
              <header>
                <strong
                  >{{ m.kind === "admin" ? "管理员 · " : ""
                  }}{{ m.author_name }}</strong
                ><small>{{
                  new Date(m.created).toLocaleString("zh-CN")
                }}</small>
              </header>
              <p>{{ m.content }}</p>
            </section>
          </div>
          <form class="form-stack" @submit.prevent="respond">
            <label
              >{{ admin ? "在线回复" : "补充说明"
              }}<textarea
                v-model="reply"
                :disabled="busy"
                required
                minlength="1"
                maxlength="5000"
                rows="4"
                :placeholder="
                  admin
                    ? '说明处理结果、进度或需要用户补充的信息。'
                    : '继续补充信息或回复管理员。'
                "
              />
            </label>
            <p v-if="detail.status === 'closed'" class="fineprint">
              {{
                admin
                  ? "回复后状态更新为已回复。"
                  : "补充说明后将重新打开，等待管理员回复。"
              }}
            </p>
            <button class="primary" :disabled="busy">
              {{ admin ? "发送回复" : "提交补充" }}
            </button>
          </form>
          <details v-if="admin" class="feedback-mail">
            <summary>通知邮件状态</summary>
            <p class="fineprint">
              收件人：{{
                config?.recipient
              }}。已提交发件服务器不代表已进入收件箱。
            </p>
            <div
              v-for="n in detail.notifications"
              :key="n.id"
              class="feedback-mail-row"
            >
              <span>{{ mailLabels[n.status] }} · 尝试 {{ n.attempts }} 次</span
              ><small v-if="n.error_note">{{ n.error_note }}</small
              ><button
                v-if="n.status === 'failed'"
                class="text-button"
                :disabled="busy"
                @click="retry(n)"
              >
                重试发送
              </button>
            </div>
          </details>
        </template>
        <div v-else class="feedback-empty">
          <Icon name="MessageCircle" :size="34" />
          <h3>选择一条反馈，继续交流。</h3>
          <p>回复与处理进度都会保留在这里。</p>
        </div>
      </article>
    </div>
  </section>
</template>
