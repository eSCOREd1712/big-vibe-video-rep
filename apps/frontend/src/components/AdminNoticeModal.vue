<script setup>
/**
 * Модальное окно «Пароль изменён администратором» (ТЗ 04).
 * Закрывается только кнопкой «Понятно»; при следующем входе появится снова,
 * пока пользователь сам не сменит пароль в личном кабинете.
 */
const emit = defineEmits(['ack']);
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
    role="dialog"
    aria-modal="true"
  >
    <div class="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
      <h2 class="text-lg font-semibold text-slate-100">Пароль изменён администратором</h2>
      <p class="mt-2 text-sm text-slate-400">
        Войдите с паролем, который выдал администратор, и смените его в личном кабинете.
      </p>
      <button
        type="button"
        class="mt-5 w-full rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400 active:scale-[0.98]"
        @click="emit('ack')"
      >Понятно</button>
    </div>
  </div>
</template>
