<script setup>
import { computed, ref } from 'vue';

/**
 * Модальное окно «Пароль» (ТЗ 04): админ задаёт пользователю новый пароль.
 * Своё состояние на строку — компонент создаётся заново на каждое открытие.
 */
const props = defineProps({
  user: { type: Object, required: true },
});

const emit = defineEmits(['close']);

const password = ref('');
const error = ref('');
const busy = ref(false);
const confirming = ref(false); // первый клик по «Сохранить» → «Точно сменить?»
const saved = ref(false); // пароль сменён — показываем его один раз
const copied = ref(false);

const label = computed(() => props.user.name?.trim() || props.user.email);

/** Случайный 16-символьный пароль из безопасного алфавита (без Math.random). */
function generate() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+';
  const bytes = new Uint32Array(16);
  crypto.getRandomValues(bytes);
  password.value = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  error.value = '';
  confirming.value = false;
}

/** Валидация 8–100 — те же правила, что у сервера и кабинета. */
function validationError() {
  if (password.value.length < 8) return 'пароль минимум 8 символов';
  if (password.value.length > 100) return 'пароль длиннее 100 символов';
  return null;
}

function requestSave() {
  if (busy.value || saved.value) return;
  const problem = validationError();
  if (problem) {
    error.value = problem;
    confirming.value = false;
    return;
  }
  error.value = '';
  if (!confirming.value) {
    confirming.value = true; // второй клик подтвердит
    return;
  }
  doSave();
}

async function doSave() {
  busy.value = true;
  error.value = '';
  try {
    const res = await fetch(`/api/admin/users/${props.user.id}/password`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password.value }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    confirming.value = false;
    saved.value = true; // показываем пароль один раз
  } catch (err) {
    error.value = err.message || 'не удалось сменить пароль';
    confirming.value = false;
  } finally {
    busy.value = false;
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(password.value);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    // Буфер может быть запрещён — фолбэк: выделяем пароль, админ скопирует сам
    document.getElementById('admin-generated-password')?.select();
  }
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
    role="dialog"
    aria-modal="true"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
      <h2 class="text-lg font-semibold text-slate-100">Пароль пользователя</h2>
      <p class="mt-1 text-sm text-slate-400">{{ label }}</p>

      <template v-if="!saved">
        <label class="mb-1 mt-4 block text-xs font-medium text-slate-400" for="admin-new-password">
          Новый пароль (8–100 символов)
        </label>
        <input
          id="admin-new-password"
          v-model="password"
          type="text"
          autocomplete="off"
          spellcheck="false"
          class="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 font-mono text-sm text-slate-100 outline-none transition focus:border-indigo-400/60 focus:bg-white/10 focus:ring-2 focus:ring-indigo-500/30"
          @input="confirming = false"
        />

        <button
          type="button"
          class="mt-2 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:border-white/25 hover:bg-white/5"
          @click="generate"
        >Сгенерировать</button>

        <p
          v-if="error"
          class="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
        >
          {{ error }}
        </p>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="rounded-lg px-3 py-2 text-sm text-slate-400 transition hover:bg-white/5"
            @click="emit('close')"
          >Отмена</button>
          <button
            type="button"
            :disabled="busy || !password"
            class="rounded-xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400 disabled:opacity-40"
            @click="requestSave"
          >
            {{ confirming ? 'Точно сменить?' : 'Сохранить' }}
          </button>
        </div>
      </template>

      <template v-else>
        <p class="mt-4 text-sm text-slate-300">
          пароль пользователя теперь:
          <input
            id="admin-generated-password"
            :value="password"
            readonly
            class="mt-2 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 font-mono text-sm text-emerald-300 outline-none"
            @focus="$event.target.select()"
          />
        </p>
        <p class="mt-2 text-xs text-slate-500">
          Больше этот пароль нигде не показывается — передайте его пользователю.
        </p>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition hover:border-white/25 hover:bg-white/5"
            @click="copy"
          >
            {{ copied ? 'Скопировано!' : 'Скопировать' }}
          </button>
          <button
            type="button"
            class="rounded-xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400"
            @click="emit('close')"
          >Готово</button>
        </div>
      </template>
    </div>
  </div>
</template>
