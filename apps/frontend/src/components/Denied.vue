<script setup>
defineProps({
  email: { type: String, default: '' },
});
</script>

<template>
  <main class="mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
    <div class="text-5xl">🔒</div>
    <h1 class="mt-4 text-2xl font-bold sm:text-3xl">Доступ запрещён</h1>
    <p class="mt-2 text-sm text-slate-400">
      <template v-if="email">{{ email }}</template>
      нет прав администратора для этой страницы.
    </p>
  </main>
</template>