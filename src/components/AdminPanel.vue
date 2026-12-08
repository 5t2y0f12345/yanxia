<script setup>
import { ref, onMounted, watch, computed } from "vue";
import { api, statuses, user, can, permissionDefinitions } from "../api";
import Icon from "./Icon.vue";
import FeedbackPanel from "./FeedbackPanel.vue";
import Modal from "./Modal.vue";
const feedbackCount = ref(0);
const props = defineProps({ categories: Array });
const emit = defineEmits([
  "toast",
  "edit",
  "preview",
  "new",
  "categories",
  "reviews",
]);
const tab = ref(
    can("content")
      ? "content"
      : can("review")
        ? "pending"
        : can("categories")
          ? "categories"
          : can("users")
            ? "users"
            : can("feedback")
              ? "feedback"
              : "audit",
  ),
  items = ref([]),
  total = ref(0),
  page = ref(1),
  query = ref(""),
  loading = ref(false),
  error = ref(""),
  busy = ref(false),
  confirm = ref(null),
  reason = ref(""),
  history = ref(null),
  catForm = ref(null),
  permissionForm = ref(null),
  aiSettings = ref(null);
let seq = 0;
const tabs = computed(() =>
  [
    ["content", "公共内容", "content"],
    ["pending", "投稿审核", "review"],
    ["trashed", "回收站", "content"],
    ["categories", "场景管理", "categories"],
    ["users", "用户与权限", "users"],
    ["audit", "操作记录", "audit"],
    ["ai", "AI 初审", "review"],
    [
      "feedback",
      "用户反馈" + (feedbackCount.value ? ` (${feedbackCount.value})` : ""),
      "feedback",
    ],
  ].filter((t) => can(t[2])),
);
async function load() {
  const n = ++seq;
  loading.value = true;
  error.value = "";
  try {
    if (tab.value === "ai") {
      aiSettings.value = await api("/admin/ai");
    } else if (["users", "audit"].includes(tab.value)) {
      const d = await api("/admin/" + tab.value);
      if (n === seq) {
        items.value = d;
        total.value = d.length;
      }
    } else if (!["categories", "feedback"].includes(tab.value)) {
      const params = new URLSearchParams({
        scope: "admin",
        page: page.value,
        limit: 20,
        q: query.value,
        sort: "newest",
      });
      if (tab.value !== "content") params.set("status", tab.value);
      else params.set("publicOnly", "1");
      const d = await api("/prompts?" + params);
      if (n === seq) {
        items.value = d.items;
        total.value = d.total;
      }
    }
  } catch (e) {
    if (n === seq) error.value = e.message;
  } finally {
    if (n === seq) loading.value = false;
  }
}
watch(tab, () => {
  page.value = 1;
  query.value = "";
  load();
});
watch(page, load);
onMounted(load);
defineExpose({ load });
async function run(fn, message) {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
    emit("toast", message);
    confirm.value = null;
    history.value = null;
    await load();
  } catch (e) {
    emit("toast", e.message);
  } finally {
    busy.value = false;
  }
}
function approve(p) {
  run(
    () =>
      api(`/prompts/${p.id}/review`, {
        method: "POST",
        body: { action: "approve", version: p.version },
      }),
    "已通过审核并收录，作者与出处已保留",
  );
}
function reject(p) {
  confirm.value = { type: "reject", p };
  reason.value = "";
}
function askDelete(p) {
  confirm.value = { type: "delete", p };
}
async function doConfirm() {
  const { type, p } = confirm.value;
  if (type === "reject")
    await run(
      () =>
        api(`/prompts/${p.id}/review`, {
          method: "POST",
          body: { action: "reject", note: reason.value, version: p.version },
        }),
      "已退回，作者可查看原因",
    );
  else
    await run(
      () => api(`/prompts/${p.id}`, { method: "DELETE" }),
      "已移入回收站",
    );
}
function status(p) {
  run(
    () =>
      api(`/prompts/${p.id}/status`, {
        method: "POST",
        body: { status: p.status === "published" ? "archived" : "published" },
      }),
    "发布状态已更新",
  );
}
async function showHistory(p) {
  try {
    history.value = { p, items: await api(`/prompts/${p.id}/history`) };
  } catch (e) {
    emit("toast", e.message);
  }
}
async function saveCategory() {
  await run(async () => {
    const f = catForm.value;
    await api("/categories" + (f.id ? "/" + f.id : ""), {
      method: f.id ? "PUT" : "POST",
      body: f,
    });
    catForm.value = null;
    emit("categories");
  }, "分类已保存");
}
async function removeCategory(c) {
  await run(async () => {
    await api("/categories/" + c.id, { method: "DELETE" });
    emit("categories");
  }, "分类已删除");
}
async function savePermissions() {
  await run(async () => {
    await api("/admin/users/" + permissionForm.value.id + "/permissions", {
      method: "PUT",
      body: { permissions: permissionForm.value.permissions },
    });
    permissionForm.value = null;
  }, "权限已更新，该用户需重新登录");
}
const actions = {
  "feedback-create": "提交反馈",
  "feedback-message": "回复反馈",
  "feedback-status": "更新反馈状态",
  "feedback-mail-retry": "重试反馈通知",
  "ai-pass": "AI 自动收录",
  "ai-reject": "AI 自动退回",
  "ai-manual": "转人工审核",
  "ai-settings": "设置 AI 初审",
  appeal: "申请人工复核",
  permissions: "分配权限",
  "password-change": "修改密码",
  create: "创建提示词",
  edit: "编辑提示词",
  submit: "提交审核",
  approve: "审核通过",
  reject: "退回投稿",
  trash: "移入回收站",
  restore: "恢复内容",
  revert: "还原版本",
  published: "上架",
  archived: "下架",
  "category-create": "新增分类",
  "category-edit": "修改分类",
  "category-delete": "删除分类",
};
</script>
<template>
  <section class="admin">
    <div class="page-heading compact">
      <div>
        <span class="overline">管理工作台</span>
        <h1>让好内容，有序生长。</h1>
        <p>审核用户投稿，维护出处与内容，让每次修改都有记录。</p>
      </div>
      <button v-if="can('content')" class="primary" @click="emit('new')">
        <Icon name="Plus" :size="18" />新增提示词
      </button>
    </div>
    <div class="admin-tabs">
      <button
        v-for="t in tabs"
        :key="t[0]"
        :class="{ active: tab === t[0] }"
        @click="tab = t[0]"
      >
        {{ t[1] }}
      </button>
    </div>
    <p v-if="error" class="error">
      {{ error }} <button @click="load">重试</button>
    </p>
    <FeedbackPanel
      v-if="can('feedback')"
      v-show="tab === 'feedback'"
      admin
      @toast="emit('toast', $event)"
      @summary="feedbackCount = $event"
    />
    <template v-if="tab === 'feedback'"></template>
    <template v-else-if="tab === 'ai'"
      ><div v-if="aiSettings" class="ai-settings form-stack">
        <h2>AI 初审分流</h2>
        <p>
          由 DeepSeek
          给出判定，再由系统校验字段、证据、修改幅度和原意。原稿始终保留。
        </p>
        <div class="notice">
          {{
            aiSettings.configured
              ? "DeepSeek API 已配置"
              : "尚未配置 DeepSeek API Key，投稿会进入人工审核。"
          }}
          · 模型 {{ aiSettings.model }}
        </div>
        <label
          >审核模式<select
            v-model="aiSettings.mode"
            :disabled="user?.role !== 'superadmin'"
          >
            <option value="auto">
              自动分流：小问题修正通过，明确严重问题退回，其余人工
            </option>
            <option value="assist">辅助模式：只生成建议，由人工决定</option>
            <option value="off">关闭 AI：全部人工审核</option>
          </select></label
        ><button
          v-if="user?.role === 'superadmin'"
          class="primary"
          :disabled="busy"
          @click="
            run(
              () =>
                api('/admin/ai', {
                  method: 'PUT',
                  body: { mode: aiSettings.mode },
                }),
              '审核模式已保存',
            )
          "
        >
          保存审核模式
        </button>
        <p class="muted">
          疑似抄袭不自动定性；缺少作者不阻止投稿；接口异常与空白结果转人工。API
          密钥只配置在服务器，不会传到前端。
        </p>
      </div></template
    ><template v-else-if="tab === 'categories'"
      ><div class="section-title">
        <p>{{ categories.length }} 个场景 · 前台平铺展示，不按大组分层</p>
        <button
          class="secondary"
          @click="catForm = { name: '', groupName: '提示词场景' }"
        >
          添加场景
        </button>
      </div>
      <div class="category-list">
        <div v-for="c in categories" :key="c.id">
          <span><Icon :name="c.icon" :size="18" />{{ c.name }}</span>
          <div>
            <button class="text-button" @click="catForm = { ...c }">
              重命名</button
            ><button
              class="text-button danger"
              :disabled="busy"
              @click="removeCategory(c)"
            >
              删除
            </button>
          </div>
        </div>
      </div></template
    ><template v-else
      ><div v-if="!['users', 'audit'].includes(tab)" class="admin-toolbar">
        <form
          @submit.prevent="
            page = 1;
            load();
          "
        >
          <Icon name="Search" :size="18" /><input
            v-model="query"
            placeholder="搜索标题、正文或标签"
            aria-label="搜索后台内容"
          /><button class="secondary">搜索</button>
        </form>
        <span class="muted">共 {{ total }} 条</span>
      </div>
      <div v-if="loading" class="loading">正在载入…</div>
      <div v-else class="table-wrap">
        <table v-if="tab === 'users'">
          <thead>
            <tr>
              <th>用户</th>
              <th>邮箱</th>
              <th>角色</th>
              <th>注册时间</th>
              <th>管理权限</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in items" :key="u.id">
              <td>{{ u.name }}</td>
              <td>{{ u.email }}</td>
              <td>
                {{
                  u.role === "superadmin"
                    ? "最高管理员"
                    : u.role === "admin"
                      ? "管理员"
                      : "用户"
                }}
              </td>
              <td>{{ new Date(u.created).toLocaleDateString("zh-CN") }}</td>
              <td>
                <small>{{
                  u.role === "superadmin"
                    ? "全部权限"
                    : u.permissions
                        .map((p) => permissionDefinitions[p])
                        .join("、") || "普通用户"
                }}</small><button
                  v-if="user?.role === 'superadmin' && u.role !== 'superadmin'"
                  class="text-button"
                  @click="
                    permissionForm = {
                      id: u.id,
                      name: u.name,
                      permissions: [...u.permissions],
                    }
                  "
                >
                  分配权限
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="tab === 'audit'">
          <thead>
            <tr>
              <th>操作者</th>
              <th>操作</th>
              <th>对象</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in items" :key="a.id">
              <td>{{ a.name || "系统" }}</td>
              <td>{{ actions[a.action] || a.action }}</td>
              <td class="mono">{{ a.target.slice(0, 12) }}</td>
              <td>{{ new Date(a.created).toLocaleString("zh-CN") }}</td>
            </tr>
          </tbody>
        </table>
        <table v-else>
          <thead>
            <tr>
              <th>提示词 / 作者</th>
              <th>出处</th>
              <th>状态</th>
              <th>管理操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in items" :key="p.id">
              <td>
                <button class="table-title" @click="emit('preview', p)">
                  {{ p.title }}</button><small
                  >{{ p.sourceAuthor || "未署名" }} · v{{ p.version }}</small
                >
              </td>
              <td>
                <span class="source-tag">{{
                  p.sourceType === "original" ? "原创" : "转载 / 改编"
                }}</span><a
                  v-if="p.sourceUrl"
                  :href="p.sourceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  >查看出处</a
                ><small>{{ p.sourceNote || "未填写出处" }}</small>
              </td>
              <td>
                <span class="status-tag" :class="p.status">{{
                  p.status === "pending" && p.reviewStage === "ai"
                    ? "AI 初审中"
                    : statuses[p.status]
                }}</span>
              </td>
              <td>
                <div class="table-actions">
                  <template v-if="tab === 'pending'"
                    ><button class="text-button" @click="emit('preview', p)">
                      预览</button
                    ><button class="text-button" @click="emit('reviews', p)">
                      审核记录</button
                    ><button
                      class="copy-button"
                      :disabled="busy"
                      @click="approve(p)"
                    >
                      通过并收录</button
                    ><button
                      class="text-button danger"
                      :disabled="busy"
                      @click="reject(p)"
                    >
                      退回
                    </button></template
                  ><template v-else-if="tab === 'trashed'"
                    ><button
                      class="text-button"
                      :disabled="busy"
                      @click="
                        run(
                          () =>
                            api(`/prompts/${p.id}/restore`, {
                              method: 'POST',
                              body: {},
                            }),
                          '已恢复为草稿或下架状态',
                        )
                      "
                    >
                      恢复内容
                    </button></template
                  ><template v-else
                    ><button class="text-button" @click="emit('edit', p)">
                      编辑</button
                    ><button
                      class="text-button"
                      :disabled="busy"
                      @click="status(p)"
                    >
                      {{ p.status === "published" ? "下架" : "上架" }}</button
                    ><button class="text-button" @click="showHistory(p)">
                      历史</button
                    ><button class="text-button danger" @click="askDelete(p)">
                      删除
                    </button></template
                  >
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!items.length" class="empty compact">
          <Icon name="Inbox" :size="35" />
          <h3>这里暂时没有内容</h3>
          <p>新的投稿和操作会显示在这里。</p>
        </div>
      </div>
      <div
        v-if="total > 20 && !['users', 'audit'].includes(tab)"
        class="pagination"
      >
        <button class="secondary" :disabled="page <= 1" @click="page--">
          上一页</button
        ><span>{{ page }} / {{ Math.ceil(total / 20) }}</span
        ><button
          class="secondary"
          :disabled="page * 20 >= total"
          @click="page++"
        >
          下一页
        </button>
      </div></template
    >
  </section>
  <Modal
    v-if="confirm"
    :title="confirm.type === 'reject' ? '退回投稿' : '移入回收站'"
    @close="confirm = null"
    ><form class="modal-body form-stack" @submit.prevent="doConfirm">
      <p>{{ confirm.p.title }}</p>
      <label v-if="confirm.type === 'reject'"
        >退回原因<textarea
          v-model="reason"
          required
          maxlength="1000"
          rows="4"
          placeholder="请具体说明问题及修改建议"
        />
      </label>
      <p v-else class="muted">前台将不再展示，管理员可从回收站恢复。</p>
      <button class="primary" :disabled="busy">
        确认{{ confirm.type === "reject" ? "退回" : "删除" }}
      </button>
    </form></Modal
  ><Modal v-if="history" title="版本记录" wide @close="history = null"
    ><div class="modal-body form-stack">
      <p class="muted">还原后将设为下架或私有草稿，可检查后重新发布。</p>
      <article v-for="h in history.items" :key="h.id" class="history-item">
        <header>
          <strong>v{{ h.version }} · {{ statuses[h.status] }}</strong
          ><span>{{ new Date(h.created).toLocaleString("zh-CN") }}</span>
        </header>
        <details>
          <summary>查看内容</summary>
          <pre>{{ h.data.content }}</pre>
        </details>
        <button
          class="secondary"
          :disabled="busy"
          @click="
            run(
              () =>
                api(`/prompts/${history.p.id}/revert`, {
                  method: 'POST',
                  body: { revisionId: h.id, version: history.p.version },
                }),
              '已还原，请检查后重新发布',
            )
          "
        >
          还原到此版本
        </button>
      </article>
      <p v-if="!history.items.length">暂无历史版本。</p>
    </div></Modal
  ><Modal v-if="catForm" title="管理场景" @close="catForm = null"
    ><form class="modal-body form-stack" @submit.prevent="saveCategory">
      <label
        >场景名称<input
          v-model="catForm.name"
          minlength="2"
          maxlength="20"
          required /></label
      ><button class="primary" :disabled="busy">保存</button>
    </form></Modal
  ><Modal
    v-if="permissionForm"
    title="分配管理权限"
    @close="permissionForm = null"
    ><form class="modal-body form-stack" @submit.prevent="savePermissions">
      <p>为 {{ permissionForm.name }} 分配权限。全部取消后恢复为普通用户。</p>
      <div class="permission-grid">
        <label v-for="(label, key) in permissionDefinitions" :key="key"
          ><input
            type="checkbox"
            v-model="permissionForm.permissions"
            :value="key"
          />{{ label }}</label
        >
      </div>
      <p class="fineprint">
        只有最高管理员可以分配权限。变更后目标用户需要重新登录。
      </p>
      <button class="primary" :disabled="busy">保存权限</button>
    </form></Modal
  >
</template>
