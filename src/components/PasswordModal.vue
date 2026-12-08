<script setup>
import { ref } from "vue";
import Modal from "./Modal.vue";
import { api, user, csrf } from "../api";
const props = defineProps({ required: Boolean });
const emit = defineEmits(["close", "saved"]);
const oldPassword = ref(""),
  password = ref(""),
  confirmation = ref(""),
  error = ref(""),
  busy = ref(false);
async function submit() {
  error.value = "";
  busy.value = true;
  try {
    if (password.value !== confirmation.value)
      throw new Error("两次新密码不一致");
    const d = await api("/auth/password", {
      method: "POST",
      body: { oldPassword: oldPassword.value, password: password.value },
    });
    user.value = d.user;
    csrf.value = d.csrf;
    emit("saved");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal
    :title="required ? '设置最高管理员正式密码' : '修改密码'"
    @close="!required && emit('close')"
    ><form class="modal-body form-stack" @submit.prevent="submit">
      <p class="notice">
        {{
          required
            ? "首次登录需更换初始化密码，完成后才能使用管理功能。"
            : "修改密码后，其他设备上的登录会话会失效。"
        }}
      </p>
      <label
        >{{ required ? "初始化密码" : "原密码"
        }}<input
          v-model="oldPassword"
          type="password"
          minlength="8"
          maxlength="128"
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="至少 8 位，包含大写、小写字母和数字"
          required
          autocomplete="current-password" /></label
      ><label
        >新密码<input
          v-model="password"
          type="password"
          minlength="8"
          maxlength="128"
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="至少 8 位，包含大写、小写字母和数字"
          required
          autocomplete="new-password" /></label
      ><label
        >再次输入新密码<input
          v-model="confirmation"
          type="password"
          minlength="8"
          maxlength="128"
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="至少 8 位，包含大写、小写字母和数字"
          required
          autocomplete="new-password"
      /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button class="primary" :disabled="busy">
        {{ busy ? "保存中…" : "设置密码" }}
      </button>
    </form></Modal
  >
</template>
