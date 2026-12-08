<script setup>
import { ref, onMounted, onUnmounted, computed } from "vue";
import Modal from "./Modal.vue";
import Icon from "./Icon.vue";
import { api, user, csrf } from "../api";
const emit = defineEmits(["close", "success"]);
const mode = ref("login"),
  email = ref(""),
  password = ref(""),
  confirmPassword = ref(""),
  code = ref(""),
  name = ref(""),
  busy = ref(false),
  sending = ref(false),
  error = ref(""),
  message = ref(""),
  cooldown = ref(0),
  emailEnabled = ref(true);
let timer;
const title = computed(
  () =>
    ({
      login: "欢迎回到言匣",
      register: "创建你的言匣账号",
      reset: "找回账号密码",
    })[mode.value],
);
onMounted(async () => {
  try {
    emailEnabled.value = (await api("/auth/config")).emailEnabled;
  } catch {}
  timer = setInterval(() => {
    if (cooldown.value > 0) cooldown.value--;
  }, 1000);
});
onUnmounted(() => clearInterval(timer));
function changeMode(next) {
  mode.value = next;
  error.value = "";
  message.value = "";
  code.value = "";
  password.value = "";
  confirmPassword.value = "";
}
async function sendCode() {
  error.value = "";
  message.value = "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
    error.value = "请先填写有效邮箱";
    return;
  }
  sending.value = true;
  try {
    const data = await api("/auth/code", {
      method: "POST",
      body: {
        email: email.value,
        purpose: mode.value === "reset" ? "reset" : "register",
      },
    });
    cooldown.value = 60;
    message.value = data.message;
  } catch (e) {
    error.value = e.message;
  } finally {
    sending.value = false;
  }
}
async function submit() {
  busy.value = true;
  error.value = "";
  try {
    if (mode.value !== "login" && password.value !== confirmPassword.value)
      throw new Error("两次输入的密码不一致");
    if (mode.value === "reset") {
      await api("/auth/reset", {
        method: "POST",
        body: {
          email: email.value,
          password: password.value,
          code: code.value,
        },
      });
      user.value = null;
      csrf.value = null;
      changeMode("login");
      message.value = "密码已更新，旧登录已失效，请使用新密码登录。";
      return;
    }
    const d = await api(mode.value === "register" ? "/register" : "/login", {
      method: "POST",
      body: {
        email: email.value,
        password: password.value,
        ...(mode.value === "register"
          ? { name: name.value, code: code.value }
          : {}),
      },
    });
    user.value = d.user;
    csrf.value = d.csrf;
    emit("success");
    emit("close");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal :title="title" @close="emit('close')"
    ><form class="modal-body form-stack" @submit.prevent="submit">
      <p class="muted">
        {{
          mode === "reset"
            ? "通过注册邮箱接收六位验证码，重新设置密码。"
            : "收藏好用的表达，慢慢建立自己的提示词库。"
        }}
      </p>
      <label v-if="mode === 'register'"
        >用户名<input
          v-model="name"
          required
          minlength="2"
          maxlength="4"
          autocomplete="nickname"
          placeholder="2–4 个字符，例如：向南" /></label
      ><label
        >{{ mode === "login" ? "邮箱或管理员账号" : "邮箱"
        }}<input
          v-model="email"
          :type="mode === 'login' ? 'text' : 'email'"
          required
          :autocomplete="mode === 'login' ? 'username' : 'email'"
          :placeholder="
            mode === 'login' ? '用户名或邮箱' : '支持 QQ、网易、Gmail 等邮箱'
          " /></label
      ><template v-if="mode !== 'login'"
        ><p v-if="!emailEnabled" class="notice">
          站点尚未配置验证码发件邮箱，注册与找回暂不可用。请联系管理员完成配置。
        </p>
        <label
          >六位数字验证码
          <div class="code-field">
            <input
              v-model="code"
              inputmode="numeric"
              pattern="[0-9]{6}"
              minlength="6"
              maxlength="6"
              required
              autocomplete="one-time-code"
              placeholder="六位验证码"
            /><button
              class="secondary"
              type="button"
              :disabled="sending || cooldown > 0 || !emailEnabled"
              @click="sendCode"
            >
              {{
                sending
                  ? "发送中…"
                  : cooldown > 0
                    ? cooldown + " 秒后重发"
                    : "获取验证码"
              }}
            </button>
          </div></label
        ></template
      ><label
        >{{ mode === "reset" ? "新密码" : "密码"
        }}<input
          v-model="password"
          type="password"
          required
          minlength="8"
          maxlength="128"
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="至少 8 位，包含大写、小写字母和数字"
          :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
          placeholder="至少 8 位，含大写、小写字母与数字" /></label
      ><label v-if="mode !== 'login'"
        >确认密码<input
          v-model="confirmPassword"
          type="password"
          required
          minlength="8"
          maxlength="128"
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="至少 8 位，包含大写、小写字母和数字"
          autocomplete="new-password"
          placeholder="再次输入密码"
      /></label>
      <p v-if="message" class="notice" role="status">{{ message }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button
        class="primary full"
        :disabled="busy || (mode !== 'login' && !emailEnabled)"
      >
        {{
          busy
            ? "处理中…"
            : mode === "register"
              ? "验证并注册"
              : mode === "reset"
                ? "重设密码"
                : "登录"
        }}
      </button>
      <div class="button-row" style="justify-content: space-between">
        <button
          type="button"
          class="text-button"
          @click="changeMode(mode === 'login' ? 'register' : 'login')"
        >
          {{ mode === "login" ? "还没有账号？注册" : "返回登录" }}</button
        ><button
          v-if="mode === 'login'"
          type="button"
          class="text-button"
          @click="changeMode('reset')"
        >
          忘记密码？
        </button>
      </div>
      <p class="fineprint">
        私有内容仅本人和最高管理员可见；投稿后有审核权限的管理员可查看。通过审核才公开。
      </p>
    </form></Modal
  >
</template>
