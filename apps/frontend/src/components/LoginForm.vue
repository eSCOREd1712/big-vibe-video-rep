<script setup>
import AuthForm from './AuthForm.vue';

defineProps({
  onSubmit: { type: Function, required: true },
});
const emit = defineEmits(['switch']);
</script>

<template>
  <AuthForm
    mode="login"
    submit-label="Войти"
    switch-label="Нет аккаунта? Зарегистрироваться"
    :on-submit="onSubmit"
    @switch="emit('switch')"
  />
</template>
