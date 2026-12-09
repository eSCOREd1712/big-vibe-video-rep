<script setup>
import { ref } from 'vue';

const emit = defineEmits(['add']);
const newTask = ref('');

function submit() {
  const text = newTask.value.trim();
  if (!text) return;
  emit('add', text);
  newTask.value = '';
}
</script>

<template>
  <form class="mb-5 flex gap-2" @submit.prevent="submit">
    <input
      id="new-task"
      v-model="newTask"
      name="task"
      type="text"
      autocomplete="off"
      placeholder="Что нужно сделать?"
      class="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-6 py-3 text-base text-slate-100 shadow-inner outline-none transition placeholder:text-slate-500 focus:border-indigo-400/60 focus:bg-white/10 focus:ring-2 focus:ring-indigo-500/30"
    />
    <button
      type="submit"
      :disabled="!newTask.trim()"
      class="rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400 active:scale-95 disabled:opacity-40"
    >
      Добавить
    </button>
  </form>
</template>
