<script setup lang="ts">
import mermaid from 'mermaid';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps<{ code: string }>();
const container = ref<HTMLDivElement>();
const modalContainer = ref<HTMLDivElement>();
const showModal = ref(false);

let renderCount = 0;
let lastSvgString = '';

// 关闭 max-width，让 SVG 保留原始尺寸，便于弹框中完整展示
mermaid.initialize({ startOnLoad: false, theme: 'default', useMaxWidth: false });

/** 渲染图表到页面内容器 */
async function render(): Promise<void> {
  if (!container.value) return;
  const id = `mermaid-${Math.random().toString(36).slice(2, 8)}-${renderCount++}`;
  try {
    const { svg } = await mermaid.render(id, props.code);
    lastSvgString = svg;
    container.value.innerHTML = svg;
  } catch (error) {
    console.error('[Mermaid] render failed:', error);
    container.value.textContent = '图表渲染失败，请查看控制台';
  }
}

/** 打开弹框：直接将 SVG 字符串渲染进弹框容器 */
async function openModal(): Promise<void> {
  if (!lastSvgString) return;
  showModal.value = true;
  await nextTick();
  if (modalContainer.value) {
    modalContainer.value.innerHTML = lastSvgString;
  }
}

function closeModal(): void {
  showModal.value = false;
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeModal();
}

onMounted(() => {
  void render();
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});

watch(
  () => props.code,
  () => {
    showModal.value = false;
    void render();
  },
);
</script>

<template>
  <div class="mermaid-panel" title="点击放大查看" @click="openModal">
    <div ref="container" class="mermaid" />
    <span class="mermaid-badge">🔍 点击放大</span>
  </div>

  <Teleport to="body">
    <div v-if="showModal" class="mermaid-modal" @click.self="closeModal">
      <div class="mermaid-modal-box" role="dialog" aria-modal="true" aria-label="图表预览">
        <button type="button" class="mermaid-close" title="关闭 (Esc)" @click="closeModal">
          ×
        </button>
        <div ref="modalContainer" class="mermaid-modal-content" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mermaid-panel {
  position: relative;
  margin: 1rem 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  padding: 12px;
  overflow-x: auto;
  cursor: zoom-in;
  background: var(--vp-c-bg);
}

.mermaid-panel:hover {
  border-color: var(--vp-c-brand);
}

.mermaid :deep(svg) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}

.mermaid-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--vp-c-text-3);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  opacity: 0.7;
  pointer-events: none;
  transition: opacity 0.2s;
}

.mermaid-panel:hover .mermaid-badge {
  opacity: 1;
}

.mermaid-modal {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(2px);
}

.mermaid-modal-box {
  position: relative;
  max-width: 92vw;
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: var(--vp-c-bg);
  border-radius: 10px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
  overflow: hidden;
}

.mermaid-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  transition:
    background 0.2s,
    color 0.2s;
}

.mermaid-close:hover {
  background: var(--vp-c-brand);
  color: var(--vp-c-bg);
}

.mermaid-modal-content {
  overflow: auto;
  padding: 24px;
}

/* 弹框中展示原始尺寸，覆盖 mermaid 内联的 max-width 限制 */
.mermaid-modal-content :deep(svg) {
  display: block;
  max-width: none !important;
  width: auto !important;
  height: auto !important;
}
</style>
