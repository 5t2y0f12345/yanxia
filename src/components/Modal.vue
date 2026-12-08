<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { modalStack, previousOverflow, rememberOverflow } from "../modal-stack";
import Icon from "./Icon.vue";
const props = defineProps({
  title: String,
  wide: Boolean,
  drawer: Boolean,
  dismissible: { type: Boolean, default: true },
});
const emit = defineEmits(["close"]);
const panel = ref(null);
let lastFocus;
const close = () => {
  if (props.dismissible) emit("close");
};
const key = (e) => {
  if (modalStack.at(-1) !== panel.value) return;
  if (e.key === "Escape") {
    e.preventDefault();
    close();
  }
  if (e.key === "Tab") {
    const nodes = [
      ...panel.value.querySelectorAll(
        'button,input,textarea,select,a[href],[tabindex="0"]',
      ),
    ].filter((n) => !n.disabled && n.offsetParent !== null);
    if (!nodes.length) return;
    const first = nodes[0],
      last = nodes.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (
      !e.shiftKey &&
      (document.activeElement === last ||
        document.activeElement === panel.value)
    ) {
      e.preventDefault();
      first.focus();
    }
  }
};
onMounted(() => {
  lastFocus = document.activeElement;
  if (!modalStack.length) rememberOverflow(document.body.style.overflow);
  modalStack.push(panel.value);
  document.body.style.overflow = "hidden";
  document.addEventListener("keydown", key);
  panel.value.focus();
});
onUnmounted(() => {
  const index = modalStack.indexOf(panel.value);
  if (index >= 0) modalStack.splice(index, 1);
  if (!modalStack.length) document.body.style.overflow = previousOverflow;
  document.removeEventListener("keydown", key);
  if (modalStack.length) modalStack.at(-1).focus();
  else if (lastFocus?.isConnected) lastFocus.focus();
});
</script>
<template>
  <Teleport to="body"
    ><div class="modal-backdrop" :class="{ drawer }" @click.self="close">
      <section
        ref="panel"
        class="modal"
        :class="{ wide }"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        tabindex="-1"
      >
        <header class="modal-header">
          <h2>{{ title }}</h2>
          <button
            class="icon-button"
            aria-label="关闭"
            @click="close"
            :disabled="!dismissible"
          >
            <Icon name="X" />
          </button>
        </header>
        <slot />
      </section></div
  ></Teleport>
</template>
