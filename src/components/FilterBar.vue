<script setup>
defineProps({
  filters: { type: Array, required: true },
  counts: { type: Object, required: true },
});

const filter = defineModel({ type: String, required: true });
const emit = defineEmits(['clear-done']);
</script>

<template>
  <div class="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <div class="flex min-w-0 gap-1 overflow-x-auto rounded-xl bg-white/5 p-1">
      <button
        v-for="f in filters"
        :key="f.id"
        type="button"
        class="filter-btn flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition"
        :class="filter === f.id ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:text-slate-200'"
        @click="filter = f.id"
      >
        {{ f.label }}
        <span
          class="filter-count rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
          :class="filter === f.id ? 'bg-white/25' : 'bg-white/10'"
        >{{ counts[f.id] }}</span>
      </button>
    </div>
    <button
      type="button"
      class="ml-auto shrink-0 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 transition hover:text-rose-300"
      @click="emit('clear-done')"
    >
      Удалить выполненные
    </button>
  </div>
</template>
