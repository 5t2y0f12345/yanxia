<script setup>
import Icon from "./Icon.vue";
import { statuses } from "../api";
defineProps({ prompt: Object, category: Object, mine: Boolean });
defineEmits([
  "preview",
  "copy",
  "favorite",
  "edit",
  "remove",
  "folder",
  "submit",
  "reviews",
]);
</script>
<template>
  <article class="prompt-card" :class="'color-' + (prompt.category || 'chat')">
    <div class="card-top">
      <span class="card-category"
        ><span class="category-icon"
          ><Icon :name="category?.icon" :size="19" /></span
        >{{ category?.name || "提示词" }}</span
      ><button
        class="icon-button bookmark"
        :class="{ saved: prompt.favorite }"
        :aria-label="prompt.favorite ? '取消收藏' : '收藏提示词'"
        :aria-pressed="prompt.favorite"
        @click="$emit('favorite', prompt)"
      >
        <Icon name="Bookmark" :size="19" />
      </button>
    </div>
    <button class="card-title" @click="$emit('preview', prompt)">
      {{ prompt.title }}
    </button>
    <p class="card-summary">
      {{ prompt.summary || "该内容已下架或删除，可移出收藏。" }}
    </p>
    <div v-if="prompt.content" class="prompt-snippet">{{ prompt.content }}</div>
    <div class="tags">
      <span v-for="tag in prompt.tags?.slice(0, 3)" :key="tag">{{ tag }}</span
      ><span v-if="mine" class="status-tag" :class="prompt.status">{{
        prompt.status === "pending" && prompt.reviewStage === "ai"
          ? "AI 初审中"
          : statuses[prompt.status]
      }}</span>
    </div>
    <p v-if="prompt.reviewNote && mine" class="review-note">
      审核反馈：{{ prompt.reviewNote }}
    </p>
    <div v-if="mine" class="mine-actions">
      <button
        v-if="['draft', 'rejected', 'approved'].includes(prompt.status)"
        class="text-button"
        @click="$emit('submit', prompt)"
      >
        <Icon name="Send" :size="15" />{{
          prompt.status === "approved" ? "再次投稿" : "投稿"
        }}</button
      ><span v-else-if="prompt.status === 'pending'" class="muted small"
        >审核中，修改后需重新投稿</span
      ><button
        v-if="prompt.status !== 'draft'"
        class="text-button"
        @click="$emit('reviews', prompt)"
      >
        审核记录</button
      ><button class="text-button danger" @click="$emit('remove', prompt)">
        删除
      </button>
    </div>
    <div class="card-footer">
      <span class="card-format"
        >{{ prompt.sourceAuthor || "佚名"
        }}<template v-if="prompt.folder"> · {{ prompt.folder }}</template></span
      >
      <div class="card-actions">
        <button v-if="mine" class="text-button" @click="$emit('edit', prompt)">
          编辑</button
        ><button
          v-if="prompt.folder"
          class="icon-button"
          title="移动到收藏夹"
          aria-label="移动到收藏夹"
          @click="$emit('folder', prompt)"
        >
          <Icon name="FolderInput" :size="17" /></button
        ><button
          class="text-button"
          :disabled="prompt.status === 'unavailable'"
          @click="$emit('preview', prompt)"
        >
          预览</button
        ><button
          class="copy-button"
          :disabled="prompt.status === 'unavailable'"
          @click="$emit('copy', prompt)"
        >
          <Icon name="Copy" :size="15" />复制
        </button>
      </div>
    </div>
  </article>
</template>
