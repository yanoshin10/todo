/**
 * TODO アプリの画面制御。
 *
 * 一覧の操作ロジックは todo-core.js（window.TodoCore）に任せ、
 * ここでは描画・イベント処理・localStorage への保存だけを扱う。
 */
(function () {
  'use strict';

  const Core = window.TodoCore;

  const STORAGE_KEY = 'todo-app:todos:v1';
  const FILTER_KEY = 'todo-app:filter:v1';
  const TOAST_DURATION_MS = 6000;
  const EMPTY_MESSAGES = {
    all: 'タスクはまだありません。上の入力欄から追加しましょう。',
    active: '未完了のタスクはありません。おつかれさまでした！',
    completed: '完了したタスクはまだありません。',
  };

  const byId = (id) => document.getElementById(id);
  const els = {
    today: byId('today'),
    form: byId('new-todo-form'),
    title: byId('new-todo-title'),
    due: byId('new-todo-due'),
    filters: byId('filters'),
    list: byId('todo-list'),
    empty: byId('empty-message'),
    footer: byId('panel-footer'),
    progress: byId('progress'),
    progressText: byId('progress-text'),
    progressBar: byId('progress-bar'),
    clearCompleted: byId('clear-completed'),
    toast: byId('toast'),
    toastMessage: byId('toast-message'),
    toastUndo: byId('toast-undo'),
    announcer: byId('announcer'),
    itemTemplate: byId('todo-item-template'),
    editTemplate: byId('todo-edit-template'),
  };
  const filterButtons = Array.from(els.filters.querySelectorAll('[data-filter]'));
  const longDateFormat = new Intl.DateTimeFormat('ja-JP', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });

  const state = {
    todos: Core.deserialize(readStorage(STORAGE_KEY)),
    filter: Core.normalizeFilter(readStorage(FILTER_KEY)),
    /** 編集中の TODO の id */
    editingId: null,
  };

  /** 「元に戻す」で復元する状態。トーストが消えるか、別の操作をすると破棄する。 */
  let undoSnapshot = null;
  let toastTimer = 0;
  /** 描画済みの行（id → { todo, editing, day, el }）。内容が変わらない行は DOM を使い回す。 */
  let renderedRows = new Map();
  let renderedDay = '';
  let isRendering = false;

  // ------------------------------------------------------------ 保存

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      console.warn(`localStorage への保存に失敗しました（${key}）`, error);
      return false;
    }
  }

  /**
   * 一覧を新しい状態にして、保存・再描画する。
   * @param {Array} next 新しい一覧（変更がなければ state.todos と同じ参照）
   * @param {object} [options]
   * @param {string} [options.announce] 読み上げる文言
   * @param {string} [options.undoMessage] 指定すると「元に戻す」付きのトーストを出す
   * @param {{ id?: string, part: string, index?: number }} [options.focus] 描画後にフォーカスする場所
   * @param {string} [options.enteringId] 追加アニメーションを付ける行
   * @returns {boolean} 変更があったかどうか
   */
  function commit(next, options = {}) {
    if (next === state.todos) return false;

    const previous = state.todos;
    state.todos = next;
    const saved = writeStorage(STORAGE_KEY, Core.serialize(next));
    render(options);

    if (!saved) {
      undoSnapshot = null;
      showToast('保存できませんでした。ブラウザのストレージ設定を確認してください。');
    } else if (options.undoMessage) {
      // 削除が続いた場合は、最初の削除の前まで戻せるようにスナップショットを保つ
      const continuing = undoSnapshot !== null;
      if (!continuing) undoSnapshot = previous;
      const removedCount = undoSnapshot.length - next.length;
      showToast(continuing ? `${removedCount} 件のタスクを削除しました` : options.undoMessage, {
        undoable: true,
      });
    } else {
      hideToast();
      if (options.announce) announce(options.announce);
    }
    return true;
  }

  // ------------------------------------------------------------ 描画

  function render(options = {}) {
    const now = new Date();
    const todayKey = Core.toDateKey(now);
    renderedDay = todayKey;
    els.today.textContent = longDateFormat.format(now);
    els.today.dateTime = todayKey;

    if (state.editingId && !state.todos.some((todo) => todo.id === state.editingId)) {
      state.editingId = null;
    }

    const visible = Core.filterTodos(state.todos, state.filter);
    renderList(visible, todayKey, options.enteringId);

    const stats = Core.getStats(state.todos);
    const counts = { all: stats.total, active: stats.active, completed: stats.completed };
    for (const button of filterButtons) {
      const filter = button.dataset.filter;
      button.setAttribute('aria-pressed', String(filter === state.filter));
      button.querySelector('.filter-count').textContent = String(counts[filter]);
    }

    els.empty.hidden = visible.length > 0;
    els.empty.textContent = EMPTY_MESSAGES[stats.total === 0 ? 'all' : state.filter];

    els.footer.hidden = stats.total === 0;
    els.progressText.textContent = `${stats.completed} / ${stats.total} 件完了`;
    els.progressBar.style.width = `${stats.total === 0 ? 0 : (stats.completed / stats.total) * 100}%`;
    els.progress.classList.toggle('is-complete', stats.total > 0 && stats.active === 0);
    els.clearCompleted.disabled = stats.completed === 0;

    if (options.focus) focusRow(options.focus);
  }

  /** 表示する行を並べる。内容が変わっていない行は既存の要素をそのまま残す。 */
  function renderList(visible, todayKey, enteringId) {
    const nextRows = new Map();
    const elements = visible.map((todo) => {
      const editing = todo.id === state.editingId;
      const cached = renderedRows.get(todo.id);
      const reusable =
        cached && cached.todo === todo && cached.editing === editing && cached.day === todayKey;
      const el = reusable ? cached.el : editing ? createEditRow(todo) : createRow(todo, todayKey);
      el.classList.toggle('is-entering', todo.id === enteringId);
      nextRows.set(todo.id, { todo, editing, day: todayKey, el });
      return el;
    });
    renderedRows = nextRows;

    // 要素を外すとフォーカスが動いて focusout が起きるため、その間は編集の確定を止める
    isRendering = true;
    try {
      let cursor = els.list.firstElementChild;
      for (const el of elements) {
        if (el === cursor) {
          cursor = cursor.nextElementSibling;
        } else {
          els.list.insertBefore(el, cursor);
        }
      }
      while (cursor) {
        const next = cursor.nextElementSibling;
        cursor.remove();
        cursor = next;
      }
    } finally {
      isRendering = false;
    }
  }

  function createRow(todo, todayKey) {
    const row = els.itemTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.id = todo.id;
    row.classList.toggle('is-completed', todo.completed);

    const toggle = row.querySelector('.todo-toggle');
    toggle.checked = todo.completed;
    toggle.setAttribute('aria-label', todo.title);

    row.querySelector('.todo-title').textContent = todo.title;

    const due = row.querySelector('.todo-due');
    const status = Core.getDueStatus(todo, todayKey);
    if (status) {
      const label = Core.formatDueDate(todo.dueDate, todayKey);
      due.textContent = status === 'overdue' ? `期限切れ・${label}` : `${label}まで`;
      due.dateTime = todo.dueDate;
      due.classList.add(`is-${status}`);
      due.hidden = false;
    }

    row.querySelector('.todo-edit').setAttribute('aria-label', `「${todo.title}」を編集`);
    row.querySelector('.todo-delete').setAttribute('aria-label', `「${todo.title}」を削除`);
    return row;
  }

  function createEditRow(todo) {
    const row = els.editTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.id = todo.id;
    row.querySelector('.edit-title').value = todo.title;
    row.querySelector('.edit-due').value = todo.dueDate ?? '';
    return row;
  }

  /**
   * 描画後のフォーカス位置を決める。対象の行が見えなくなっていたら、
   * 同じ位置にある行（なければ入力欄）へ移す。
   */
  function focusRow({ id, part, index }) {
    let row = id ? renderedRows.get(id)?.el : null;
    let selector = `.${part}`;
    if (!row && Number.isInteger(index) && els.list.children.length > 0) {
      row = els.list.children[Math.min(index, els.list.children.length - 1)];
      selector = '.todo-toggle';
    }
    const target = row?.querySelector(selector);
    if (!target) {
      els.title.focus();
      return;
    }
    target.focus();
    if (target instanceof HTMLInputElement && target.type === 'text') {
      const end = target.value.length;
      target.setSelectionRange(end, end);
    }
  }

  // ---------------------------------------------- トースト・読み上げ

  function announce(message) {
    els.announcer.textContent = '';
    // 同じ文言が続いても読み上げられるよう、いったん空にしてから入れ直す
    window.setTimeout(() => {
      els.announcer.textContent = message;
    }, 50);
  }

  function showToast(message, { undoable = false } = {}) {
    els.toastMessage.textContent = message;
    els.toastUndo.hidden = !undoable;
    els.toast.classList.add('is-visible');
    announce(message);
    scheduleToastHide();
  }

  function scheduleToastHide() {
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      // ポインターやフォーカスがトースト上にある間は消さない
      if (els.toast.matches(':hover') || els.toast.contains(document.activeElement)) {
        scheduleToastHide();
      } else {
        hideToast();
      }
    }, TOAST_DURATION_MS);
  }

  function hideToast() {
    window.clearTimeout(toastTimer);
    undoSnapshot = null;
    els.toast.classList.remove('is-visible');
  }

  function undo() {
    if (!undoSnapshot) return;
    const focusWasInToast = els.toast.contains(document.activeElement);
    commit(undoSnapshot, { announce: '元に戻しました' });
    if (focusWasInToast) els.title.focus();
  }

  // ------------------------------------------------------------ 操作

  function addFromForm() {
    const next = Core.addTodo(state.todos, els.title.value, { dueDate: els.due.value });
    if (next === state.todos) {
      els.title.focus();
      return;
    }
    const added = next[0];
    // 「完了」タブのままだと追加したタスクが見えないので「すべて」に切り替える
    if (state.filter === 'completed') setFilter('all', { render: false });
    commit(next, { announce: `「${added.title}」を追加しました`, enteringId: added.id });
    els.form.reset();
    els.title.focus();
  }

  function toggleTodo(id, index) {
    const todo = state.todos.find((item) => item.id === id);
    if (!todo) return;
    commit(Core.toggleTodo(state.todos, id), {
      announce: todo.completed
        ? `「${todo.title}」を未完了に戻しました`
        : `「${todo.title}」を完了にしました`,
      focus: { id, part: 'todo-toggle', index },
    });
  }

  function deleteTodo(id, index) {
    const todo = state.todos.find((item) => item.id === id);
    if (!todo) return;
    commit(Core.removeTodo(state.todos, id), {
      undoMessage: `「${truncate(todo.title, 24)}」を削除しました`,
      focus: { id, part: 'todo-toggle', index },
    });
  }

  function clearCompleted() {
    const { completed } = Core.getStats(state.todos);
    const hadFocus = document.activeElement === els.clearCompleted;
    commit(Core.clearCompleted(state.todos), {
      undoMessage: `完了済みのタスク ${completed} 件を削除しました`,
    });
    // ボタンが無効になるので、フォーカスを入力欄へ逃がす
    if (hadFocus) els.title.focus();
  }

  function setFilter(filter, { render: shouldRender = true } = {}) {
    const next = Core.normalizeFilter(filter);
    if (next === state.filter) return;
    state.filter = next;
    writeStorage(FILTER_KEY, next);
    if (shouldRender) render();
  }

  function startEditing(id) {
    if (state.editingId === id) return;
    if (state.editingId) stopEditing({ save: true, focus: false });
    state.editingId = id;
    render({ focus: { id, part: 'edit-title' } });
  }

  /**
   * 編集を終える。
   * @param {{ save: boolean, focus?: boolean }} options
   *   save: 入力内容を保存するか / focus: 終了後にその行の編集ボタンへフォーカスを戻すか
   */
  function stopEditing({ save, focus = true }) {
    const id = state.editingId;
    if (!id) return;

    const form = els.list.querySelector('.todo-edit-form');
    const values = form && {
      title: form.querySelector('.edit-title').value,
      dueDate: form.querySelector('.edit-due').value,
    };
    state.editingId = null;

    const focusRequest = focus ? { id, part: 'todo-edit' } : undefined;
    if (save && values) {
      const next = Core.updateTodo(state.todos, id, values);
      if (commit(next, { announce: 'タスクを更新しました', focus: focusRequest })) return;
    }
    render({ focus: focusRequest });
  }

  // ------------------------------------------------------------ イベント

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    addFromForm();
  });

  els.filters.addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (button) setFilter(button.dataset.filter);
  });

  els.list.addEventListener('change', (event) => {
    if (!event.target.classList.contains('todo-toggle')) return;
    const row = event.target.closest('.todo-item');
    toggleTodo(row.dataset.id, rowIndex(row));
  });

  els.list.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    const row = button?.closest('.todo-item');
    if (!row) return;
    const { id } = row.dataset;
    if (button.classList.contains('todo-edit')) {
      startEditing(id);
    } else if (button.classList.contains('todo-delete')) {
      deleteTodo(id, rowIndex(row));
    } else if (button.classList.contains('edit-cancel')) {
      stopEditing({ save: false });
    }
  });

  els.list.addEventListener('dblclick', (event) => {
    const title = event.target.closest('.todo-title');
    if (title) startEditing(title.closest('.todo-item').dataset.id);
  });

  els.list.addEventListener('submit', (event) => {
    if (!event.target.classList.contains('todo-edit-form')) return;
    event.preventDefault();
    stopEditing({ save: true });
  });

  els.list.addEventListener('keydown', (event) => {
    // 日本語入力の変換中の Esc は変換の取り消しなので、編集はキャンセルしない
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
    if (!event.target.closest('.todo-edit-form')) return;
    event.preventDefault();
    stopEditing({ save: false });
  });

  // 編集フォームの外にフォーカスが移ったら、入力内容を保存して編集を終える
  els.list.addEventListener('focusout', (event) => {
    if (isRendering || !state.editingId) return;
    const form = event.target.closest('.todo-edit-form');
    if (!form || (event.relatedTarget && form.contains(event.relatedTarget))) return;
    if (!document.hasFocus()) return; // 別のウィンドウに切り替えただけなら編集を続ける
    stopEditing({ save: true, focus: false });
  });

  // 編集フォームのボタンを押したときに入力欄からフォーカスが外れないようにする
  // （Safari ではボタンがフォーカスを受け取らないため、押す前に focusout で編集が終わってしまう）
  els.list.addEventListener('mousedown', (event) => {
    if (event.target.closest('.todo-edit-form button')) event.preventDefault();
  });

  els.clearCompleted.addEventListener('click', clearCompleted);
  els.toastUndo.addEventListener('click', undo);

  // 別のタブでの変更を反映する
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    state.todos = Core.reuseUnchanged(state.todos, Core.deserialize(readStorage(STORAGE_KEY)));
    hideToast();
    render();
  });

  // 日付が変わったら「今日」「期限切れ」の表示を更新する
  function refreshIfDayChanged() {
    if (!state.editingId && Core.toDateKey(new Date()) !== renderedDay) render();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshIfDayChanged();
  });
  window.setInterval(refreshIfDayChanged, 60 * 1000);

  // ------------------------------------------------------------ ユーティリティ

  function rowIndex(row) {
    return Array.prototype.indexOf.call(els.list.children, row);
  }

  /** 文字数（サロゲートペアを考慮）で切り詰める。 */
  function truncate(text, maxLength) {
    const chars = Array.from(text);
    return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join('')}…` : text;
  }

  render();
})();
