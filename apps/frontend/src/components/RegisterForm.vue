<script setup>
import AuthForm from './AuthForm.vue';

defineProps({
  onSubmit: { type: Function, required: true },
});
const emit = defineEmits(['switch']);
</script>

<template>
  <AuthForm
    mode="register"
    submit-label="Зарегистрироваться"
    switch-label="Уже есть аккаунт? Войти"
    :on-submit="onSubmit"
    @switch="emit('switch')"
  />
</template>
