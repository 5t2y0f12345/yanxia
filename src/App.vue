<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import Icon from "./components/Icon.vue";
import ReviewHistory from "./components/ReviewHistory.vue";
import PasswordModal from "./components/PasswordModal.vue";
import PromptCard from "./components/PromptCard.vue";
import Modal from "./components/Modal.vue";
import AuthModal from "./components/AuthModal.vue";
import EditorModal from "./components/EditorModal.vue";
import DetailModal from "./components/DetailModal.vue";
import WritingGuide from "./components/WritingGuide.vue";
import FeedbackPanel from "./components/FeedbackPanel.vue";
import AdminPanel from "./components/AdminPanel.vue";
import {
  api,
  assetUrl,
  user,
  csrf,
  session,
  copyText,
  downloadJson,
  toolsList,
  domains,
  statuses,
  isAdmin,
} from "./api";
const allowed = [
  "public",
  "favorites",
  "mine",
  "submissions",
  "guide",
  "feedback",
  "admin",
];
const view = ref(
  allowed.includes(location.hash.slice(1)) ? location.hash.slice(1) : "public",
);
const categories = ref([]),
  counts = ref({ total: 0, categories: {} }),
  items = ref([]),
  total = ref(0),
  page = ref(1),
  category = ref(""),
  tool = ref(""),
  domain = ref(""),
  query = ref(""),
  sort = ref("recommended"),
  folder = ref(""),
  folders = ref([]),
  submissionStatus = ref(""),
  layout = ref(localStorage.getItem("yanxia-layout") || "grid");
const reviewDialog = ref(null),
  reviewPolicy = ref({ enabled: false, mode: "off" });
const passwordOpen = ref(false);
const loading = ref(true),
  error = ref(""),
  ready = ref(false),
  sidebar = ref(false),
  authOpen = ref(false),
  editor = ref(null),
  detail = ref(null),
  deletion = ref(null),
  folderDialog = ref(null),
  submitting = ref(null),
  busy = ref(false),
  notification = ref(""),
  adminRef = ref(null),
  searchInput = ref(null);
let requestId = 0,
  searchTimer,
  toastTimer,
  pollTimer,
  afterLogin = null;
const favoriteBusy = new Set();
const scope = computed(() =>
  view.value === "submissions"
    ? "mine"
    : ["mine", "favorites"].includes(view.value)
      ? view.value
      : "public",
);
const isList = computed(() =>
  ["public", "favorites", "mine", "submissions"].includes(view.value),
);
const activeCategory = computed(() =>
  categories.value.find((c) => c.id === category.value),
);
const title = computed(
  () =>
    ({
      public: activeCategory.value?.name || "全部提示词",
      favorites: "我的收藏",
      mine: "我的提示词",
      submissions: "我的投稿",
    })[view.value] || "",
);
const subtitle = computed(
  () =>
    ({
      public: "收好每一份灵感，让 AI 更懂你的表达。",
      favorites: "值得留下的好表达，下次灵感从这里开始。",
      mine: "把自己的经验写下来，慢慢积累成一间书房。",
      submissions: "分享你觉得好用的提示词，让灵感被更多人看见。",
    })[view.value],
);
function toast(text) {
  notification.value = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (notification.value = ""), 4200);
}
function needLogin(fn) {
  if (user.value) {
    fn?.();
    return true;
  }
  afterLogin = fn;
  authOpen.value = true;
  return false;
}
function navigate(next) {
  if (next === "admin" && !isAdmin()) {
    toast("请使用管理员账号登录");
    needLogin(() => navigate(next));
    return;
  }
  if (
    ["mine", "favorites", "submissions", "feedback"].includes(next) &&
    !user.value
  ) {
    needLogin(() => navigate(next));
    return;
  }
  view.value = next;
  location.hash = next;
  sidebar.value = false;
  category.value = "";
  query.value = "";
  tool.value = "";
  domain.value = "";
  folder.value = "";
  submissionStatus.value = "";
  page.value = 1;
  loadAll();
}
function chooseCategory(id) {
  if (!isList.value) navigate("public");
  category.value = id;
  page.value = 1;
  sidebar.value = false;
  loadList();
}
async function loadCategories() {
  categories.value = await api("/categories");
  if (category.value && !categories.value.some((c) => c.id === category.value))
    category.value = "";
}
async function loadCounts() {
  if (
    ["mine", "favorites", "submissions"].includes(view.value) &&
    !user.value
  ) {
    counts.value = { total: 0, categories: {} };
    return;
  }
  counts.value = await api(
    "/counts?scope=" +
      scope.value +
      (view.value === "submissions" ? "&submitted=1" : ""),
  );
}
async function loadFolders() {
  if (user.value) folders.value = await api("/folders");
  else folders.value = [];
}
async function loadList() {
  if (!isList.value) return;
  const n = ++requestId;
  loading.value = true;
  error.value = "";
  try {
    const params = new URLSearchParams({
      scope: scope.value,
      page: page.value,
      limit: 6,
      sort: sort.value,
    });
    for (const [k, v] of Object.entries({
      q: query.value,
      category: category.value,
      tool: tool.value,
      domain: domain.value,
      folder: folder.value,
      status: submissionStatus.value,
    }))
      if (v) params.set(k, v);
    if (view.value === "submissions") params.set("submitted", "1");
    const data = await api("/prompts?" + params);
    if (n !== requestId) return;
    items.value = data.items;
    total.value = data.total;
    if (page.value > 1 && !data.items.length) {
      page.value--;
      await loadList();
    }
  } catch (e) {
    if (n === requestId) {
      error.value = e.message;
      if (e.status === 401) needLogin();
    }
  } finally {
    if (n === requestId) loading.value = false;
  }
}
async function loadAll() {
  try {
    await Promise.all([loadList(), loadCounts(), loadFolders()]);
  } catch (e) {
    toast(e.message);
  }
}
function filter() {
  page.value = 1;
  loadList();
}
watch(query, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(filter, 250);
});
watch(layout, (v) => localStorage.setItem("yanxia-layout", v));
async function refresh() {
  await loadAll();
  adminRef.value?.load();
}
async function authenticated() {
  if (user.value?.mustChangePassword) {
    passwordOpen.value = true;
    return;
  }
  await refresh();
  const fn = afterLogin;
  afterLogin = null;
  fn?.();
}
async function logout() {
  try {
    await api("/logout", { method: "POST", body: {} });
    user.value = null;
    csrf.value = null;
    navigate("public");
    toast("已退出登录");
  } catch (e) {
    toast(e.message);
  }
}
async function preview(p) {
  if (p.status === "unavailable") {
    toast("内容已不可用，可以移出收藏");
    return;
  }
  try {
    detail.value = await api("/prompts/" + p.id);
  } catch (e) {
    toast(e.message);
  }
}
async function copy(p) {
  try {
    await copyText(p.content);
    toast("已复制提示词，填写模板变量后即可使用");
    api(`/prompts/${p.id}/copy`, { method: "POST", body: {} }).catch(() => {});
  } catch (e) {
    toast(e.message);
  }
}
function favorite(p) {
  needLogin(async () => {
    if (favoriteBusy.has(p.id)) return;
    favoriteBusy.add(p.id);
    try {
      const active = p.favorite;
      await api("/favorites/" + p.id, {
        method: active ? "DELETE" : "PUT",
        body: active ? undefined : { folder: "默认收藏" },
      });
      p.favorite = !active;
      if (detail.value?.id === p.id) detail.value.favorite = p.favorite;
      toast(active ? "已取消收藏" : "已收藏到默认收藏夹");
      await loadAll();
    } catch (e) {
      toast(e.message);
    } finally {
      favoriteBusy.delete(p.id);
    }
  });
}
function newPrompt(content = "", submitMode = false) {
  needLogin(() => {
    editor.value = { prompt: content ? { content } : null, submitMode };
  });
}
function edit(p) {
  editor.value = { prompt: p, submitMode: false };
}
function clone(p) {
  needLogin(() => {
    detail.value = null;
    editor.value = {
      prompt: {
        ...p,
        id: undefined,
        version: undefined,
        title: p.title + " · 我的版本",
        sourceType: "reference",
        sourceAuthor: p.sourceAuthor || "佚名",
        sourceNote: `基于「${p.title}」改编。原出处：${p.sourceNote || "未提供出处"}`,
        sourceUrl:
          p.sourceUrl ||
          (p.status === "published"
            ? location.origin +
              location.pathname +
              "?prompt=" +
              encodeURIComponent(p.id)
            : ""),
      },
      submitMode: false,
    };
  });
}
async function saved(message) {
  toast(message);
  await refresh();
}
async function submitPrompt(p) {
  submitting.value = p;
}
async function confirmSubmit() {
  busy.value = true;
  try {
    await api(`/prompts/${submitting.value.id}/submit`, {
      method: "POST",
      body: { version: submitting.value.version },
    });
    submitting.value = null;
    toast("投稿已提交，可在“我的投稿”查看审核进度");
    await refresh();
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}
async function deletePrompt() {
  busy.value = true;
  try {
    await api("/prompts/" + deletion.value.id, { method: "DELETE" });
    deletion.value = null;
    toast("已移入回收站");
    await refresh();
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}
async function moveFavorite() {
  busy.value = true;
  try {
    await api("/favorites/" + folderDialog.value.p.id, {
      method: "PUT",
      body: { folder: folderDialog.value.folder },
    });
    folderDialog.value = null;
    toast("收藏夹已更新");
    await refresh();
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}
async function exportMine() {
  try {
    downloadJson(await api("/export"), "言匣_我的提示词.json");
    toast("已导出个人提示词");
  } catch (e) {
    toast(e.message);
  }
}
function keyboard(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchInput.value?.focus();
  }
  if (e.key === "Escape") sidebar.value = false;
}
function onHash() {
  const next = location.hash.slice(1);
  if (allowed.includes(next) && view.value !== next) navigate(next);
}
onMounted(async () => {
  pollTimer = setInterval(() => {
    if (
      ["submissions", "mine"].includes(view.value) &&
      items.value.some((p) => p.status === "pending") &&
      !editor.value &&
      !detail.value &&
      !reviewDialog.value
    )
      loadAll();
  }, 8000);
  document.addEventListener("keydown", keyboard);
  window.addEventListener("hashchange", onHash);
  try {
    reviewPolicy.value = await api("/review-policy");
    await session();
    if (user.value?.mustChangePassword) {
      passwordOpen.value = true;
      loading.value = false;
      return;
    }
    await loadCategories();
    if (!user.value && view.value !== "public" && view.value !== "guide")
      view.value = "public";
    if (view.value === "admin" && !isAdmin()) view.value = "public";
    ready.value = true;
    await loadAll();
    const id = new URLSearchParams(location.search).get("prompt");
    if (id) preview({ id });
  } catch (e) {
    loading.value = false;
    error.value = "暂时无法连接服务：" + e.message;
  }
});
onUnmounted(() => {
  clearTimeout(searchTimer);
  clearTimeout(toastTimer);
  clearInterval(pollTimer);
  document.removeEventListener("keydown", keyboard);
  window.removeEventListener("hashchange", onHash);
});
</script>
<template>
  <div class="app-shell">
    <div v-if="sidebar" class="sidebar-scrim" @click="sidebar = false"></div>
    <aside
      class="sidebar"
      :class="{ open: sidebar }"
      aria-label="场景与页面导航"
    >
      <button class="brand" @click="navigate('public')">
        <img
          :src="assetUrl('logo.svg')"
          alt="言匣"
          width="44"
          height="44"
        /><span><strong>言匣</strong><small>灵感有归处</small></span>
      </button>
      <div class="side-label">提示词场景</div>
      <nav class="scene-nav">
        <button
          :class="{ selected: isList && !category }"
          @click="chooseCategory('')"
        >
          <Icon name="LayoutGrid" /><span>全部</span
          ><em>{{ counts.total }}</em></button
        ><button
          v-for="c in categories"
          :key="c.id"
          :class="{ selected: isList && category === c.id }"
          @click="chooseCategory(c.id)"
        >
          <Icon :name="c.icon" /><span>{{ c.name }}</span
          ><em>{{ counts.categories[c.id] || 0 }}</em>
        </button>
      </nav>
      <nav class="personal-nav">
        <button
          :class="{ selected: view === 'favorites' }"
          @click="navigate('favorites')"
        >
          <Icon name="Bookmark" /><span>我的收藏</span></button
        ><button
          :class="{ selected: view === 'mine' }"
          @click="navigate('mine')"
        >
          <Icon name="NotebookPen" /><span>我的提示词</span></button
        ><button
          :class="{ selected: view === 'submissions' }"
          @click="navigate('submissions')"
        >
          <Icon name="Send" /><span>我的投稿</span>
        </button>
        <button
          :class="{ selected: view === 'feedback' }"
          @click="navigate('feedback')"
        >
          <Icon name="MessageCircle" /><span>意见反馈</span>
        </button>
      </nav>
      <div class="sidebar-bottom">
        <button
          v-if="isAdmin()"
          :class="{ selected: view === 'admin' }"
          @click="navigate('admin')"
        >
          <Icon name="Settings2" /><span>后台管理</span></button
        ><button v-else @click="navigate('guide')">
          <Icon name="BookOpen" /><span>写法指南</span></button
        ><small>一字一句，皆有新意。</small>
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <button
          class="icon-button mobile-menu"
          aria-label="展开场景菜单"
          :aria-expanded="sidebar"
          @click="sidebar = !sidebar"
        >
          <Icon name="Menu" /></button
        ><label class="global-search"
          ><Icon name="Search" :size="20" /><input
            ref="searchInput"
            v-model="query"
            aria-label="搜索提示词"
            placeholder="搜索提示词、场景或灵感…"
            @focus="!isList && navigate('public')"
          /><kbd>Ctrl K</kbd></label
        >
        <div class="top-actions">
          <button class="text-button guide-link" @click="navigate('guide')">
            写法指南</button
          ><button class="secondary submit-button" @click="newPrompt('', true)">
            <Icon name="Send" :size="16" /><span>投稿提示词</span></button
          ><button class="primary create-button" @click="newPrompt()">
            <Icon name="Plus" :size="17" /><span>新建提示词</span>
          </button>
          <details v-if="user" class="account-menu">
            <summary class="avatar" :aria-label="'账号：' + user.name">
              {{ user.name.slice(0, 1) }}
            </summary>
            <div class="account-dropdown">
              <strong>{{ user.name }}</strong><small>{{ user.email }}</small
              ><button @click="navigate('submissions')">我的投稿</button
              ><button v-if="isAdmin()" @click="navigate('admin')">
                后台管理</button
              ><button @click="passwordOpen = true">修改密码</button
              ><button @click="logout">退出登录</button>
            </div>
          </details>
          <button
            v-else
            class="text-button login-button"
            @click="authOpen = true"
          >
            登录
          </button>
        </div>
      </header>
      <main id="main-content">
        <template v-if="isList">
          <section class="library-heading">
            <div>
              <div class="title-row">
                <h1>{{ title }}</h1>
                <span class="seal">{{
                  view === "public"
                    ? "灵感"
                    : view === "favorites"
                      ? "珍藏"
                      : view === "mine"
                        ? "自得"
                        : "共赏"
                }}</span>
              </div>
              <p>{{ subtitle }}</p>
            </div>
            <img
              class="study-illustration"
              :src="assetUrl('study.svg')"
              alt="书卷与花枝的中式线条装饰"
              width="250"
              height="120"
            />
          </section>
          <div v-if="view === 'submissions'" class="notice submission-notice">
            <Icon name="Info" :size="20" /><span
              >遇到好用的提示词？点击“投稿提示词”即可分享。作者、来源可选，缺少作者时显示“佚名”，审核通过后进入公共库。</span
            ><button class="text-button" @click="newPrompt('', true)">
              我要投稿
            </button>
          </div>
          <section class="filters" aria-label="筛选提示词">
            <div class="filter-row">
              <strong>工具</strong>
              <div class="filter-options">
                <button
                  :class="{ active: !tool }"
                  @click="
                    tool = '';
                    filter();
                  "
                >
                  全部</button
                ><button
                  v-for="t in toolsList"
                  :key="t"
                  :class="{ active: tool === t }"
                  @click="
                    tool = t;
                    filter();
                  "
                >
                  {{ t }}
                </button>
              </div>
            </div>
            <div class="filter-row">
              <strong>领域</strong>
              <div class="filter-options domain-options">
                <button
                  :class="{ active: !domain }"
                  @click="
                    domain = '';
                    filter();
                  "
                >
                  全部</button
                ><button
                  v-for="d in domains.filter((v) => v !== '通用')"
                  :key="d"
                  :class="{ active: domain === d }"
                  @click="
                    domain = d;
                    filter();
                  "
                >
                  {{ d }}
                </button>
              </div>
              <select v-model="sort" aria-label="提示词排序" @change="filter">
                <option value="recommended">推荐排序</option>
                <option value="newest">最近更新</option>
                <option value="popular">最多复制</option>
              </select>
            </div>
          </section>
          <div
            v-if="view === 'favorites' && folders.length"
            class="folder-tabs"
          >
            <Icon name="Folder" :size="17" /><button
              :class="{ active: !folder }"
              @click="
                folder = '';
                filter();
              "
            >
              全部收藏夹</button
            ><button
              v-for="f in folders"
              :key="f.folder"
              :class="{ active: folder === f.folder }"
              @click="
                folder = f.folder;
                filter();
              "
            >
              {{ f.folder }} <span>{{ f.count }}</span>
            </button>
          </div>
          <div v-if="view === 'submissions'" class="folder-tabs">
            <button
              :class="{ active: !submissionStatus }"
              @click="
                submissionStatus = '';
                filter();
              "
            >
              全部投稿</button
            ><button
              v-for="s in ['pending', 'approved', 'rejected']"
              :key="s"
              :class="{ active: submissionStatus === s }"
              @click="
                submissionStatus = s;
                filter();
              "
            >
              {{ statuses[s] }}
            </button>
          </div>
          <div class="results-toolbar">
            <span
              >共 <b>{{ total }}</b> 条提示词<template v-if="category">
                · {{ activeCategory?.name }}</template
              ></span
            >
            <div class="button-row">
              <button
                v-if="view === 'mine'"
                class="text-button"
                @click="exportMine"
              >
                <Icon name="Download" :size="16" />导出</button
              ><button
                v-if="query || category || tool || domain || folder"
                class="text-button"
                @click="
                  query = '';
                  category = '';
                  tool = '';
                  domain = '';
                  folder = '';
                  filter();
                "
              >
                清除筛选
              </button>
              <div class="view-toggle">
                <button
                  :class="{ active: layout === 'grid' }"
                  :aria-pressed="layout === 'grid'"
                  aria-label="网格视图"
                  @click="layout = 'grid'"
                >
                  <Icon name="LayoutGrid" :size="18" /></button
                ><button
                  :class="{ active: layout === 'list' }"
                  :aria-pressed="layout === 'list'"
                  aria-label="列表视图"
                  @click="layout = 'list'"
                >
                  <Icon name="List" :size="19" />
                </button>
              </div>
            </div>
          </div>
          <div v-if="error" class="empty">
            <Icon name="CloudOff" :size="38" />
            <h2>暂时没有连上书房</h2>
            <p>{{ error }}</p>
            <button class="secondary" @click="loadAll">重新加载</button>
          </div>
          <div
            v-else-if="loading"
            class="prompt-grid"
            aria-busy="true"
            aria-label="正在加载提示词"
          >
            <div v-for="i in 6" :key="i" class="skeleton-card">
              <div></div>
              <div></div>
              <div></div>
            </div>
          </div>
          <div v-else-if="!items.length" class="empty">
            <Icon
              :name="view === 'favorites' ? 'Bookmark' : 'Search'"
              :size="42"
            />
            <h2>
              {{
                query || category || tool || domain
                  ? "还没有找到合适的提示词"
                  : view === "public"
                    ? "这个场景，等待新灵感"
                    : "这里，留给下一份灵感"
              }}
            </h2>
            <p>
              {{
                view === "favorites"
                  ? "点击卡片右上角的收藏图标，就能把好用的提示词留在这里。"
                  : view === "submissions"
                    ? "直接投稿，或从个人提示词卡片提交，审核结果将在这里展示。"
                    : "可以试试其他关键词，或写下自己的第一条提示词。"
              }}
            </p>
            <button
              v-if="view !== 'favorites'"
              class="primary"
              @click="newPrompt('', view === 'submissions')"
            >
              {{
                view === "submissions" ? "投稿提示词" : "新建提示词"
              }}</button><button
              v-else
              class="secondary"
              @click="navigate('public')"
            >
              去广场看看
            </button>
          </div>
          <div
            v-else
            class="prompt-grid"
            :class="{ 'list-layout': layout === 'list' }"
          >
            <PromptCard
              v-for="p in items"
              :key="p.id"
              :prompt="p"
              :category="categories.find((c) => c.id === p.category)"
              :mine="['mine', 'submissions'].includes(view)"
              @preview="preview"
              @copy="copy"
              @favorite="favorite"
              @edit="edit"
              @remove="deletion = $event"
              @submit="submitPrompt"
              @reviews="reviewDialog = $event"
              @folder="
                folderDialog = {
                  p: $event,
                  folder: $event.folder || '默认收藏',
                }
              "
            />
          </div>
          <div v-if="total > 6" class="pagination">
            <button
              class="secondary"
              :disabled="page <= 1 || loading"
              @click="
                page--;
                loadList();
              "
            >
              上一页</button
            ><span>{{ page }} / {{ Math.ceil(total / 6) }}</span
            ><button
              class="secondary"
              :disabled="page * 6 >= total || loading"
              @click="
                page++;
                loadList();
              "
            >
              下一页
            </button>
          </div>
          <button class="guide-banner" @click="navigate('guide')">
            <Icon name="PenTool" :size="28" /><strong
              >好提示词，从六个要素写起</strong
            ><span>角色 · 任务 · 背景 · 输入 · 约束 · 输出格式</span
            ><em><Icon name="BookOpen" :size="20" />查看可复制示范</em>
          </button>
        </template>
        <WritingGuide
          v-else-if="view === 'guide'"
          @toast="toast"
          @create="newPrompt($event)"
        />
        <FeedbackPanel v-else-if="view === 'feedback'" @toast="toast" />
        <AdminPanel
          v-else-if="view === 'admin' && isAdmin()"
          ref="adminRef"
          :categories="categories"
          @toast="toast"
          @edit="edit"
          @preview="preview"
          @new="newPrompt()"
          @reviews="reviewDialog = $event"
          @categories="loadCategories().then(refresh)"
        />
        <footer class="site-footer">
          <span>言匣 · 灵感有归处</span
          ><span>模板是起点，好表达来自你的思考。</span>
        </footer>
      </main>
    </div>
  </div>
  <PasswordModal
    v-if="passwordOpen"
    :required="user?.mustChangePassword"
    @close="passwordOpen = false"
    @saved="
      passwordOpen = false;
      loadCategories().then(authenticated);
      toast('密码已更新');
    "
  />
  <ReviewHistory
    v-if="reviewDialog"
    :prompt="reviewDialog"
    @close="reviewDialog = null"
    @changed="refresh"
    @toast="toast"
  />
  <AuthModal
    v-if="authOpen"
    @close="authOpen = false"
    @success="authenticated"
  />
  <EditorModal
    v-if="editor"
    :prompt="editor.prompt"
    :submit-mode="editor.submitMode"
    :review-policy="reviewPolicy"
    :categories="categories"
    @close="editor = null"
    @saved="saved"
  />
  <DetailModal
    v-if="detail"
    :prompt="detail"
    :category="categories.find((c) => c.id === detail.category)"
    @close="detail = null"
    @favorite="favorite"
    @clone="clone"
    @toast="toast"
  />
  <Modal v-if="deletion" title="删除这条私有提示词？" @close="deletion = null"
    ><div class="modal-body form-stack">
      <p>
        「{{ deletion.title }}」将移入回收站。已通过审核的公共版本不会因此删除。
      </p>
      <button class="primary" :disabled="busy" @click="deletePrompt">
        确认删除
      </button>
    </div></Modal
  >
  <Modal v-if="submitting" title="投稿到公共提示词库" @close="submitting = null"
    ><div class="modal-body form-stack">
      <div class="notice">
        <Icon name="Send" :size="20" /><span
          >{{
            reviewPolicy.enabled
              ? "提交后将通过 DeepSeek API 初审，仅发送投稿内容；轻微问题可自动修正收录，有疑问转人工。"
              : "稿件将进入人工审核队列。"
          }}审核通过后，其他用户可以预览、复制和收藏。</span
        >
      </div>
      <h3>{{ submitting.title }}</h3>
      <p class="muted">
        作者：{{ submitting.sourceAuthor || "佚名" }}<br />出处：{{
          submitting.sourceNote || "未提供出处"
        }}
      </p>
      <pre class="prompt-full">{{ submitting.content }}</pre>
      <p class="fineprint">
        只提交你愿意公开的内容，请勿包含账号密钥或他人隐私。
      </p>
      <button class="primary" :disabled="busy" @click="confirmSubmit">
        {{ busy ? "提交中…" : "确认投稿" }}
      </button>
    </div></Modal
  >
  <Modal v-if="folderDialog" title="移动到收藏夹" @close="folderDialog = null"
    ><form class="modal-body form-stack" @submit.prevent="moveFavorite">
      <p>{{ folderDialog.p.title }}</p>
      <label
        >选择已有收藏夹或输入新名称<input
          v-model="folderDialog.folder"
          list="favorite-folders"
          required
          maxlength="40" /><datalist id="favorite-folders">
          <option
            v-for="f in folders"
            :key="f.folder"
            :value="f.folder"
          /></datalist></label
      ><button class="primary" :disabled="busy">保存</button>
    </form></Modal
  >
  <Teleport to="body"
    ><Transition name="toast"
      ><div v-if="notification" class="toast-message" role="status">
        <Icon name="Info" :size="18" />{{ notification }}
      </div></Transition
    ></Teleport
  >
</template>
