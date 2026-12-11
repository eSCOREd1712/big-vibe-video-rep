<script setup>
import { computed, onMounted, ref } from 'vue';
import { useAuth } from '@/composables/useAuth';

const props = defineProps({
  me: { type: Object, required: true },
});

const emit = defineEmits(['back']);
const auth = useAuth();

const username = computed(() => props.me.name?.trim() || props.me.email);

// ---------- статистика (/api/stats/me) ----------
const stats = ref(null);
const statsError = ref('');

async function loadStats() {
  statsError.value = '';
  try {
    const res = await fetch('/api/stats/me');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    stats.value = await res.json();
  } catch (err) {
    statsError.value = err.message || 'не удалось загрузить статистику';
  }
}

onMounted(loadStats);

// ---------- смена имени (ТЗ 06) ----------
// Поле предзаполнено текущим именем; в БД может быть пусто (старые пользователи) —
// тогда поле пустое, просто вводим новое и сохраняем.
const newName = ref(props.me.name ?? '');
const renaming = ref(false);
const renameError = ref('');
const renameSuccess = ref('');

async function submitRename() {
  renameSuccess.value = '';
  renameError.value = '';
  renaming.value = true;
  try {
    await auth.renameName(newName.value);
    renameSuccess.value = 'имя изменено';
    // имя обновилось везде через реактивность auth.user (App.vue передаёт :me)
  } catch (err) {
    // 400 — ошибка в форме; 401 — сессию уже завершил renameName по общим
    // правилам ТЗ 04 (вид переключится на форму входа, баннер тут не нужен)
    renameError.value = err.message || 'не удалось изменить имя';
  } finally {
    renaming.value = false;
  }
}

// ---------- смена пароля ----------
const oldPassword = ref('');
const newPassword = ref('');
const newPassword2 = ref('');
const changing = ref(false);
const changeError = ref('');
const changeSuccess = ref('');

function pluralDone(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'задача';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'задачи';
  return 'задач';
}

async function submitChange() {
  changeSuccess.value = '';
  changeError.value = '';

  // клиентская сверка двух вводов нового пароля — запрос не отправляется
  if (newPassword.value !== newPassword2.value) {
    changeError.value = 'пароли не совпадают';
    return;
  }

  changing.value = true;
  try {
    await auth.changePassword(oldPassword.value, newPassword.value);
    changeSuccess.value = 'пароль изменён';
    oldPassword.value = '';
    newPassword.value = '';
    newPassword2.value = '';
  } catch (err) {
    changeError.value = err.message || 'не удалось сменить пароль';
  } finally {
    changing.value = false;
  }
}
</script>

<template>
  <section class="mx-auto flex min-h-screen w-full max-w-xl flex-col px-4 py-10 sm:py-16">
    <header class="mb-8 flex items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">
          <span class="bg-linear-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">Кабинет</span>
        </h1>
        <p class="mt-1 text-sm text-slate-400">личный кабинет</p>
      </div>
      <button
        type="button"
        class="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition hover:border-white/25 hover:bg-white/5"
        @click="emit('back')"
      >В задачи</button>
    </header>

    <!-- Профиль + статистика -->
    <div class="mb-6 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4">
      <div class="flex items-baseline justify-between gap-4">
        <div class="min-w-0">
          <div class="truncate text-lg font-semibold text-slate-200">{{ username }}</div>
          <div class="text-xs text-slate-500">{{ me.email }}</div>
        </div>
        <div class="shrink-0 text-right" v-if="stats">
          <div class="text-2xl font-semibold tabular-nums text-emerald-300">{{ stats.doneCount }}</div>
          <div class="text-[11px] uppercase tracking-widest text-slate-500">
            выполнено {{ pluralDone(stats.doneCount) }}
          </div>
        </div>
      </div>
      <p v-if="statsError" class="mt-2 text-xs text-rose-300">{{ statsError }}</p>
    </div>

    <!-- Смена имени (ТЗ 06) -->
    <form
      class="mb-6 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-5"
      @submit.prevent="submitRename"
    >
      <h2 class="mb-4 text-sm font-semibold uppercase tracking-widest text-slate-400">Сменить имя</h2>

      <label class="mb-4 block">
        <span class="mb-1 block text-xs text-slate-400">Имя</span>
        <input
          v-model="newName"
          type="text"
          required
          autocomplete="name"
          class="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
        />
      </label>

      <p v-if="renameError" class="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
        {{ renameError }}
      </p>
      <p v-else-if="renameSuccess" class="mb-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
        {{ renameSuccess }}
      </p>

      <button
        type="submit"
        :disabled="renaming"
        class="w-full rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
      >
        {{ renaming ? 'Сохраняю…' : 'Сохранить' }}
      </button>

      <p class="mt-3 text-xs text-slate-500">Имя обязательно и не длиннее 100 символов.</p>
    </form>

    <!-- Смена пароля -->
    <form
      class="rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-5"
      @submit.prevent="submitChange"
    >
      <h2 class="mb-4 text-sm font-semibold uppercase tracking-widest text-slate-400">Сменить пароль</h2>

      <label class="mb-3 block">
        <span class="mb-1 block text-xs text-slate-400">Старый пароль</span>
        <input
          v-model="oldPassword"
          type="password"
          required
          autocomplete="current-password"
          class="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
        />
      </label>

      <label class="mb-3 block">
        <span class="mb-1 block text-xs text-slate-400">Новый пароль</span>
        <input
          v-model="newPassword"
          type="password"
          required
          autocomplete="new-password"
          class="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
        />
      </label>

      <label class="mb-4 block">
        <span class="mb-1 block text-xs text-slate-400">Новый пароль ещё раз</span>
        <input
          v-model="newPassword2"
          type="password"
          required
          autocomplete="new-password"
          class="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
        />
      </label>

      <p v-if="changeError" class="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
        {{ changeError }}
      </p>
      <p v-else-if="changeSuccess" class="mb-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
        {{ changeSuccess }}
      </p>

      <button
        type="submit"
        :disabled="changing"
        class="w-full rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
      >
        {{ changing ? 'Меняю…' : 'Сменить пароль' }}
      </button>

      <p class="mt-3 text-xs text-slate-500">
        После смены пароля все другие ваши сессии будут разлогинены.
      </p>
    </form>
  </section>
</template>