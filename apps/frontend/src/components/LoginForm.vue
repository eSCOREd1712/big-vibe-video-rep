<script setup>
import AuthForm from './AuthForm.vue';

defineProps({
  onSubmit: { type: Function, required: true },
  notice: { type: String, default: '' }, // надпись над формой (ТЗ 04)
});
const emit = defineEmits(['switch']);
</script>

<template>
  <AuthForm
    mode="login"
    submit-label="Войти"
    switch-label="Нет аккаунта? Зарегистрироваться"
    :notice="notice"
    :on-submit="onSubmit"
    @switch="emit('switch')"
  />
</template>
