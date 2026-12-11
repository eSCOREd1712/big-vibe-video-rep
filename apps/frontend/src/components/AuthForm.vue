<script setup>
import { ref } from 'vue';

const props = defineProps({
  mode: { type: String, required: true }, // 'login' | 'register'
  submitLabel: { type: String, required: true },
  switchLabel: { type: String, required: true },
  onSubmit: { type: Function, required: true }, // async ({email, password}) -> void
  notice: { type: String, default: '' }, // надпись над формой (например, «сессия завершена…», ТЗ 04)
});
const emit = defineEmits(['switch']);

const email = ref('');
const password = ref('');
const error = ref(null);
const busy = ref(false);

async function submit() {
  if (busy.value) return;
  error.value = null;
  busy.value = true;
  try {
    await props.onSubmit({ email: email.value.trim(), password: password.value });
    email.value = '';
    password.value = '';
  } catch (err) {
    error.value = err.message || 'что-то пошло не так';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="mx-auto flex min-h-screen w-full max-w-sm flex-col items-center justify-center px-4">
    <h1 class="mb-1 text-3xl font-bold tracking-tight">
      <span class="bg-linear-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">Задачи</span>
    </h1>
    <p class="mb-8 text-sm text-slate-400">
      {{ mode === 'login' ? 'Войдите, чтобы продолжить' : 'Создайте аккаунт — и вперёд' }}
    </p>

    <p
      v-if="notice"
      class="mb-6 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
    >
      {{ notice }}
    </p>

    <form class="w-full" @submit.prevent="submit">
      <label class="mb-1 block text-xs font-medium text-slate-400" for="auth-email">Email</label>
      <input
        id="auth-email"
        v-model="email"
        name="email"
        type="email"
        autocomplete="email"
        required
        placeholder="you@example.com"
        class="mb-4 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[15px] text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-indigo-400/60 focus:bg-white/10 focus:ring-2 focus:ring-indigo-500/30"
      />

      <label class="mb-1 block text-xs font-medium text-slate-400" for="auth-password">Пароль</label>
      <input
        id="auth-password"
        v-model="password"
        name="password"
        type="password"
        :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
        required
        :minlength="mode === 'register' ? 8 : 1"
        :placeholder="mode === 'register' ? 'минимум 8 символов' : 'пароль'"
        class="mb-4 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[15px] text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-indigo-400/60 focus:bg-white/10 focus:ring-2 focus:ring-indigo-500/30"
      />

      <p v-if="error" class="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
        {{ error }}
      </p>

      <button
        type="submit"
        :disabled="busy || !email.trim() || !password"
        class="w-full rounded-xl bg-indigo-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400 active:scale-[0.98] disabled:opacity-40"
      >
        {{ submitLabel }}
      </button>
    </form>

    <button
      type="button"
      class="mt-6 text-sm text-slate-400 transition hover:text-indigo-300"
      @click="emit('switch')"
    >
      {{ switchLabel }}
    </button>
  </div>
</template>
