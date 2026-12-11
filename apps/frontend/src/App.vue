<script setup>
import { computed, onMounted, ref } from 'vue';
import AdminNoticeModal from '@/components/AdminNoticeModal.vue';
import AdminPanel from '@/components/AdminPanel.vue';
import Cabinet from '@/components/Cabinet.vue';
import Denied from '@/components/Denied.vue';
import FilterBar from '@/components/FilterBar.vue';
import LoginForm from '@/components/LoginForm.vue';
import RegisterForm from '@/components/RegisterForm.vue';
import TaskForm from '@/components/TaskForm.vue';
import TaskItem from '@/components/TaskItem.vue';
import { useAuth } from '@/composables/useAuth';
import { useTasks } from '@/composables/useTasks';
import { plural } from '@/utils/plural';

const auth = useAuth();
const {
  tasks, filter, filters, activeCount, doneCount, counts, visibleTasks,
  loading, error, refresh, reset, addTask, updateTask, removeTask, clearDone,
} = useTasks();

// 'login' | 'register' — какой экран показывать неавторизованному
const authScreen = ref('login');
// 'tasks' | 'admin' | 'cabinet' — экран авторизованного
const view = ref('tasks');

// Окно «Пароль изменён администратором» показывается после входа, пока флаг
// установлен и пользователь не нажал «Понятно»; состояние — в памяти (ТЗ 04):
// при следующем входе окно вернётся, пока пользователь не сменит пароль сам.
const adminNoticeAcked = ref(false);

const displayName = computed(() => {
  const user = auth.user.value;
  return user?.name?.trim() || user?.email || '';
});

onMounted(async () => {
  await auth.init();
  if (auth.user.value) refresh();
  // URL-состояние не используем — маршрутизация по состоянию сессии
});

// Счётчики (ТЗ 07) показываются при наличии задач; при 0 — подсказка вместо трёх нулей
const emptyHint = 'Пока пусто — добавьте первую задачу';

const emptyMessage = computed(() =>
  tasks.value.length === 0 ? 'Список пуст — добавьте задачу выше' : 'В этом фильтре задач нет',
);

async function handleLogin({ email, password }) {
  await auth.login(email, password);
  adminNoticeAcked.value = false; // окно уведомления — заново на каждую сессию
  refresh();
}

async function handleRegister({ email, password }) {
  await auth.register(email, password);
  adminNoticeAcked.value = false;
  refresh();
}

async function handleLogout() {
  await auth.logout();
  reset(); // чужие задачи следующего пользователя не должны мелькнуть
  view.value = 'tasks';
}

async function openAdmin() {
  if (!auth.user.value?.is_admin) {
    view.value = 'denied';
    return;
  }
  view.value = 'admin';
}

function backToTasks() {
  view.value = 'tasks';
}

function openCabinet() {
  view.value = 'cabinet';
}

function onRenamed() {
  // админ изменил своё имя — обновляем шапку
  auth.refresh();
}
</script>

<template>
  <!-- Неавторизованный: вход / регистрация -->
  <template v-if="auth.ready.value && !auth.user.value">
    <LoginForm
      v-if="authScreen === 'login'"
      :on-submit="handleLogin"
      :notice="auth.sessionEnded.value || ''"
      @switch="authScreen = 'register'"
    />
    <RegisterForm v-else :on-submit="handleRegister" @switch="authScreen = 'login'" />
  </template>

  <!-- Ожидание проверки сессии -->
  <main v-else-if="!auth.ready.value" class="flex min-h-screen items-center justify-center">
    <p class="text-sm text-slate-500">Проверяю сессию…</p>
  </main>

  <!-- Не-админ открыл /admin -->
  <Denied
    v-else-if="auth.user.value && !auth.user.value.is_admin && view === 'admin'"
    :email="displayName"
  />

  <!-- Личный кабинет (все авторизованные) -->
  <Cabinet
    v-else-if="view === 'cabinet'"
    :me="auth.user.value"
    @back="backToTasks"
  />

  <!-- Админ: админ-панель -->
  <AdminPanel
    v-else-if="auth.user.value && auth.user.value.is_admin && view === 'admin'"
    :me="auth.user.value"
    @back="backToTasks"
    @renamed="onRenamed"
  />

  <!-- Авторизованный: список задач пользователя -->
  <main v-else class="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-10 sm:py-16">
    <!-- Header: строка 1 — заголовок + счётчики ↔ имя/«Выйти»; строка 2 — кабинет/админ (ТЗ 05, 07) -->
    <header class="mb-8 flex flex-col gap-4">
      <!-- Строка 1 -->
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">
            <span class="bg-linear-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">Задачи</span>
          </h1>
          <!-- Счётчики одной строкой: всего · выполнено · осталось (ТЗ 07) -->
          <div
            v-if="tasks.length"
            class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-400"
          >
            <span>
              <span class="font-medium tabular-nums text-slate-300">{{ tasks.length }}</span>
              {{ plural(tasks.length, 'задача', 'задачи', 'задач') }}
            </span>
            <span class="h-3 w-px bg-slate-600/60" aria-hidden="true"></span>
            <span>
              выполнено
              <span class="font-medium tabular-nums text-emerald-300">{{ doneCount }}</span>
            </span>
            <span class="h-3 w-px bg-slate-600/60" aria-hidden="true"></span>
            <span>
              осталось
              <span class="font-medium tabular-nums text-indigo-300">{{ activeCount }}</span>
            </span>
          </div>
          <p v-else class="mt-1 text-sm text-slate-400">{{ emptyHint }}</p>
        </div>
        <div class="ml-auto flex min-w-0 flex-col items-end gap-0.5">
          <div class="max-w-40 truncate text-sm text-slate-300">{{ displayName }}</div>
          <button
            type="button"
            class="text-[11px] uppercase tracking-widest text-slate-500 transition hover:text-rose-300"
            @click="handleLogout"
          >Выйти</button>
        </div>
      </div>

      <!-- Строка 2: две разные кнопки с фиксированным зазором -->
      <div class="flex flex-wrap items-center gap-3">
        <!-- Личный кабинет: рамка, нейтральный/indigo стиль -->
        <button
          type="button"
          class="max-w-36 truncate rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/20"
          title="Личный кабинет"
          @click="openCabinet"
        >личный кабинет</button>

        <!-- Админ: кнопка в админ-панель, красный акцент -->
        <button
          v-if="auth.user.value.is_admin"
          type="button"
          class="max-w-44 truncate rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
          :title="'Перейти в админ панель (админ: ' + displayName + ')'"
          @click="openAdmin"
        >Перейти в админ панель</button>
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
  </main>

  <!-- Окно «Пароль изменён администратором»: закрывается только «Понятно» (ТЗ 04) -->
  <AdminNoticeModal
    v-if="auth.user.value?.password_changed_by_admin && !adminNoticeAcked"
    @ack="adminNoticeAcked = true"
  />
</template>