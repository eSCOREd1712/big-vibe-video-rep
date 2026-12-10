<script setup>
import { computed } from 'vue';
import FilterBar from '@/components/FilterBar.vue';
import TaskForm from '@/components/TaskForm.vue';
import TaskItem from '@/components/TaskItem.vue';
import { useTasks } from '@/composables/useTasks';
import { plural } from '@/utils/plural';

const {
  tasks, filter, filters, activeCount, doneCount, counts, visibleTasks,
  loading, error, refresh, addTask, updateTask, removeTask, clearDone,
} = useTasks();

refresh();

const subtitle = computed(() => {
  const total = tasks.value.length;
  if (total === 0) return 'Пока пусто — добавьте первую задачу';
  return `${total} ${plural(total, 'задача', 'задачи', 'задач')}, выполнено ${doneCount.value}`;
});

const emptyMessage = computed(() =>
  tasks.value.length === 0 ? 'Список пуст — добавьте задачу выше' : 'В этом фильтре задач нет',
);
</script>

<template>
  <main class="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-10 sm:py-16">
    <!-- Header -->
    <header class="mb-8 flex items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">
          <span class="bg-linear-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">Задачи</span>
        </h1>
        <p class="mt-1 text-sm text-slate-400">{{ subtitle }}</p>
      </div>
      <div class="shrink-0 text-right">
        <div class="text-2xl font-semibold tabular-nums text-indigo-300">{{ activeCount }}</div>
        <div class="text-[11px] uppercase tracking-widest text-slate-500">осталось</div>
      </div>
    </header>

    <TaskForm @add="addTask" />

    <FilterBar v-model="filter" :filters="filters" :counts="counts" @clear-done="clearDone" />

    <!-- List -->
    <ul class="flex flex-col gap-2">
      <TaskItem
        v-for="task in visibleTasks"
        :key="task.id"
        :task="task"
        @toggle="updateTask(task, { done: $event })"
        @rename="updateTask(task, { text: $event })"
        @remove="removeTask(task)"
      />
    </ul>

    <p
      v-if="error"
      class="mb-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
    >
      {{ error }}
    </p>

    <p
      v-else-if="loading"
      class="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-500"
    >
      Загружаю…
    </p>

    <p
      v-else-if="visibleTasks.length === 0"
      class="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-500"
    >
      {{ emptyMessage }}
    </p>

    <footer class="mt-auto pt-10 text-center text-[11px] text-slate-600">
      Двойной клик по тексту — редактировать · Enter — сохранить · Esc — отмена
    </footer>
  </main>
</template>
