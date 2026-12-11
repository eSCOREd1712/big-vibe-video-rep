<script setup>
import { ref, onMounted } from 'vue';
import PasswordModal from './PasswordModal.vue';

const props = defineProps({
  me: { type: Object, required: true },
});

const emit = defineEmits(['back', 'renamed']);

const users = ref([]);
const loading = ref(false);
const error = ref('');
const renamingId = ref(null);
const newName = ref('');
const deletingId = ref(null);
const passwordUserId = ref(null); // id пользователя с открытым окном «Пароль»

const labelOf = (user) => user.name?.trim() || user.email;

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const res = await fetch('/api/admin/users');
    if (!res.ok) throw new Error(await res.text() || `HTTP ${res.status}`);
    const data = await res.json();
    users.value = Array.isArray(data) ? data : (data.users ?? []);
  } catch (err) {
    error.value = err.message || 'не удалось загрузить список';
  } finally {
    loading.value = false;
  }
}

function startRename(user) {
  renamingId.value = user.id;
  newName.value = labelOf(user);
}

function cancelRename() {
  renamingId.value = null;
  newName.value = '';
}

async function submitRename(user) {
  try {
    const res = await fetch(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.value }),
    });
    if (!res.ok) throw new Error((await res.json())?.error || `HTTP ${res.status}`);
    renamingId.value = null;
    newName.value = '';
    await load();
    emit('renamed'); // если имя изменилось у себя — обновляем шапку
  } catch (err) {
    error.value = err.message || 'не удалось изменить имя';
  }
}

async function confirmRemove(user) {
  if (deletingId.value !== user.id) {
    deletingId.value = user.id;
    return;
  }
  deletingId.value = null;
  try {
    const res = await fetch(`/api/admin/users/${user.id}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 204) throw new Error((await res.json())?.error || `HTTP ${res.status}`);
    await load();
    emit('renamed'); // список мог изменить состав админов/сессий
  } catch (err) {
    error.value = err.message || 'не удалось удалить пользователя';
  }
}

onMounted(load);
</script>

<template>
  <section class="flex min-h-screen flex-col px-4 py-10 sm:py-16">
    <header class="mb-6 flex items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">
          <span class="bg-linear-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">Админ</span>
        </h1>
        <p class="mt-1 text-sm text-slate-400">
          Пользователей: {{ users.length }} {{ users.length === 1 ? 'пользователь' : 'пользователей' }}
        </p>
      </div>
      <div class="flex items-center gap-3">
        <div class="text-right text-sm text-slate-300">
          <div class="max-w-40 truncate">{{ labelOf(me) }}</div>
          <div class="text-[11px] uppercase tracking-widest text-slate-500">вы</div>
        </div>
        <button
          type="button"
          class="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition hover:border-white/25 hover:bg-white/5"
          @click="emit('back')"
        >В задачи</button>
      </div>
    </header>

    <p
      v-if="error"
      class="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
    >
      {{ error }}
    </p>

    <p
      v-else-if="loading"
      class="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-500"
    >
      Загружаю…
    </p>

    <div v-else class="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.03]">
      <table class="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead>
          <tr class="border-b border-white/10 text-[11px] uppercase tracking-widest text-slate-500">
            <th class="px-4 py-3">Пользователь</th>
            <th class="px-4 py-3">Роль</th>
            <th class="px-4 py-3">Задач</th>
            <th class="px-4 py-3">Зарегистрирован</th>
            <th class="px-4 py-3 text-right">Действия</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="user in users"
            :key="user.id"
            class="border-b border-white/5 last:border-0 hover:bg-white/[0.03]"
          >
            <td class="px-4 py-3">
              <template v-if="renamingId === user.id">
                <input
                  v-model="newName"
                  type="text"
                  maxlength="100"
                  autofocus
                  class="w-full rounded-lg border border-indigo-400/50 bg-black/40 px-2 py-1 text-sm text-slate-100 outline-none focus:border-indigo-300"
                  @keyup.enter="submitRename(user)"
                  @keyup.esc="cancelRename"
                />
              </template>
              <template v-else>
                <div class="font-medium text-slate-200">{{ labelOf(user) }}</div>
                <div class="text-xs text-slate-500">{{ user.email }}</div>
              </template>
            </td>
            <td class="px-4 py-3">
              <span
                v-if="user.is_admin"
                class="inline-block rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-medium text-amber-300"
              >администратор</span>
              <span v-else class="text-xs text-slate-500">пользователь</span>
            </td>
            <td class="px-4 py-3 tabular-nums text-slate-300">{{ user.tasksCount }}</td>
            <td class="px-4 py-3 text-xs text-slate-500">{{ user.createdAt }}</td>
            <td class="px-4 py-3 text-right">
              <template v-if="renamingId === user.id">
                <button
                  type="button"
                  class="mr-1 rounded-lg bg-indigo-500/20 px-2 py-1 text-xs text-indigo-200 transition hover:bg-indigo-500/30"
                  @click="submitRename(user)"
                >Сохранить</button>
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 text-xs text-slate-400 transition hover:bg-white/5"
                  @click="cancelRename"
                >Отмена</button>
              </template>
              <template v-else>
                <button
                  type="button"
                  class="mr-1 rounded-lg px-2 py-1 text-xs text-slate-300 transition hover:bg-white/10"
                  :disabled="deletingId === user.id"
                  @click="startRename(user)"
                >Переименовать</button>
                <!-- Пароль: себе тоже можно (сессия сохранится), удаление себя — нельзя (ТЗ 04) -->
                <button
                  type="button"
                  class="mr-1 rounded-lg px-2 py-1 text-xs text-slate-300 transition hover:bg-white/10"
                  :disabled="deletingId === user.id"
                  @click="passwordUserId = passwordUserId === user.id ? null : user.id"
                >Пароль</button>
                <button
                  v-if="user.id !== me.id"
                  type="button"
                  class="rounded-lg px-2 py-1 text-xs transition"
                  :class="
                    deletingId === user.id
                      ? 'bg-rose-500/30 text-rose-100'
                      : 'text-rose-300 hover:bg-rose-500/10'
                  "
                  @click="confirmRemove(user)"
                >
                  {{ deletingId === user.id ? 'Удалить? Да' : 'Удалить' }}
                </button>
                <span v-else class="text-[11px] text-slate-500">себя удалить нельзя</span>

                <!-- Окно на строку: создаётся заново на каждое открытие, состояния независимы (ТЗ 04) -->
                <PasswordModal
                  v-if="passwordUserId === user.id"
                  :key="user.id"
                  :user="user"
                  @close="passwordUserId = null"
                />
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="renamingId === null && users.length > 0" class="mt-3 text-xs text-slate-500">
      «Удалить» — подтвердить вторым нажатием; «Пароль» — окно со сменой и генерацией пароля.
    </p>
  </section>
</template>