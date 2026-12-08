import { ref } from "vue";
export const user = ref(null),
  csrf = ref(null);
const apiBase = (import.meta.env.VITE_API_BASE_URL || "/api").replace(
  /\/$/,
  "",
);
export const assetUrl = (name) => import.meta.env.BASE_URL + name;
export const apiUrl = (path) => apiBase + path;
export function feedbackEvents(scope) {
  return new EventSource(apiUrl("/feedback/events?scope=" + scope), {
    withCredentials: true,
  });
}
export async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "yanxia",
        ...(csrf.value ? { "X-CSRF-Token": csrf.value } : {}),
        ...options.headers,
      },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new Error(
      "无法连接服务，请检查网络后重试；若刚才正在提交，请先刷新确认是否已保存。",
    );
  }
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error("接口暂不可用，请检查后端服务和接口地址配置。");
  const data = await res.json();
  if (!res.ok) {
    const error = new Error(
      data.fields?.length
        ? data.fields.map((f) => f.message).join("；")
        : data.error || "请求失败",
    );
    error.status = res.status;
    throw error;
  }
  return data;
}
export async function session() {
  const d = await api("/session");
  user.value = d.user;
  csrf.value = d.csrf;
}
export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {}
  }
  const t = document.createElement("textarea");
  t.value = text;
  t.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.append(t);
  t.select();
  const ok = document.execCommand("copy");
  t.remove();
  if (!ok) throw new Error("浏览器未允许复制，请手动选择文本复制");
}
export function downloadJson(data, name) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const statuses = {
  draft: "私有草稿",
  pending: "待审核",
  approved: "已收录",
  rejected: "已退回",
  published: "已发布",
  archived: "已下架",
  trashed: "回收站",
  unavailable: "已不可用",
};
export const toolsList = ["通用对话", "图像", "视频", "音频"],
  domains = ["通用", "校园", "内容创作", "电商", "产品设计", "职场", "生活"];
export const permissionDefinitions = {
  content: "公共内容管理",
  review: "投稿审核",
  categories: "场景分类管理",
  users: "查看用户",
  audit: "操作记录",
  feedback: "用户反馈管理",
};
export const can = (permission) =>
  user.value?.role === "superadmin" ||
  (user.value?.role === "admin" &&
    user.value.permissions?.includes(permission));
export const isAdmin = () => ["admin", "superadmin"].includes(user.value?.role);
