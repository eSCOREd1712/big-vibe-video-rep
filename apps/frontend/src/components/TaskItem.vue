<script setup>
import { computed, nextTick, ref } from 'vue';

const props = defineProps({
  task: { type: Object, required: true },
});
const emit = defineEmits(['toggle', 'rename', 'remove']);

const done = computed(() => props.task.done);
const text = computed(() => props.task.text);

const editing = ref(false);
const draft = ref('');
const input = ref(null);

async function startEdit() {
  draft.value = text.value;
  editing.value = true;
  await nextTick();
  input.value?.focus();
  input.value?.select();
}

function commit() {
  if (!editing.value) return;
  const value = draft.value.trim();
  if (value && value !== text.value) emit('rename', value);
  editing.value = false;
}

function cancel() {
  editing.value = false;
}
</script>

<template>
  <li
    class="task-enter group flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-3 shadow-sm transition hover:border-white/20 hover:bg-white/10"
  >
    <input
      :id="'done-' + task.id"
      :checked="done"
      type="checkbox"
      :aria-label="`Выполнено: ${text}`"
      @change="emit('toggle', $event.target.checked)"
      class="todo-check h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-full border-2 border-slate-500 bg-transparent transition checked:border-indigo-500 checked:bg-indigo-500 hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
    />

    <input
      v-if="editing"
      :id="'text-' + task.id"
      ref="input"
      v-model="draft"
      aria-label="Текст задачи"
      class="todo-edit min-w-0 flex-1 rounded-lg border border-indigo-400/60 bg-slate-900 px-2 py-1 text-[15px] text-slate-100 outline-none ring-2 ring-indigo-500/30"
      @keydown.enter.prevent="commit"
      @keydown.esc="cancel"
      @blur="commit"
    />
    <span
      v-else
      class="todo-text min-w-0 flex-1 break-words text-[15px] leading-snug"
      :class="done ? 'text-slate-500 line-through' : 'text-slate-100'"
      @dblclick="startEdit"
    >{{ text }}</span>

    <button
      type="button"
      title="Удалить"
      class="todo-delete shrink-0 rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-400 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
      @click="emit('remove')"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4">
        <path
          fill-rule="evenodd"
          d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.52.149.023a.75.75 0 0 0 .23-1.482 41.03 41.03 0 0 0-2.365-.298V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4ZM8.58 7.72a.75.75 0 0 0-1.5.06l.3 7.5a.75.75 0 1 0 1.5-.06l-.3-7.5Zm4.34.06a.75.75 0 1 0-1.5-.06l-.3 7.5a.75.75 0 1 0 1.5.06l.3-7.5Z"
          clip-rule="evenodd"
        />
      </svg>
    </button>
  </li>
</template>
