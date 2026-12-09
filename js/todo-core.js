/**
 * TODO アプリのコアロジック。
 *
 * DOM に依存しない純粋関数だけを置き、ブラウザでは window.TodoCore として、
 * Node.js（テスト）では require() で読み込めるようにしている。
 *
 * 一覧を更新する関数は元の配列を書き換えず、新しい配列を返す。
 * 何も変わらなかったときは受け取った配列をそのまま返すので、
 * 呼び出し側は `next === todos` で変更の有無を判定できる。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.TodoCore = api;
  }
})(globalThis, function () {
  'use strict';

  /**
   * @typedef {object} Todo
   * @property {string} id
   * @property {string} title
   * @property {boolean} completed
   * @property {string | null} dueDate 期限（ローカル日付の "YYYY-MM-DD"）
   * @property {number} createdAt 作成日時（エポックミリ秒）
   */

  /** @typedef {'all' | 'active' | 'completed'} Filter */

  const FILTERS = Object.freeze(['all', 'active', 'completed']);
  const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
  const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
  const MS_PER_DAY = 24 * 60 * 60 * 1000;

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /** 前後の空白を取り除いたタイトルを返す。文字列以外は空文字として扱う。 */
  function normalizeTitle(title) {
    return typeof title === 'string' ? title.trim() : '';
  }

  // ------------------------------------------------------------------ 日付

  /**
   * Date をローカル時刻の "YYYY-MM-DD" に変換する。
   * （toISOString() は UTC 基準なので、日本時間の午前 0〜9 時には前日になってしまう）
   * @param {Date} date
   */
  function toDateKey(date) {
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * "YYYY-MM-DD" を分解する。存在しない日付（2月30日など）は null。
   * 日数の計算がタイムゾーンや夏時間に左右されないよう、UTC 上の日付として扱う。
   */
  function parseDateKey(key) {
    const match = typeof key === 'string' ? DATE_KEY_PATTERN.exec(key) : null;
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(0);
    // Date.UTC() は 0〜99 年を 1900 年代と解釈するので setUTCFullYear() を使う
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return null;
    }
    return { year, month, day, weekday: date.getUTCDay(), time: date.getTime() };
  }

  /** "YYYY-MM-DD" として正しい日付かどうか。 */
  function isValidDateKey(value) {
    return parseDateKey(value) !== null;
  }

  function normalizeDueDate(value) {
    return isValidDateKey(value) ? value : null;
  }

  /** fromKey から toKey までの日数（toKey が後なら正）。どちらかが不正なら NaN。 */
  function daysBetween(fromKey, toKey) {
    const from = parseDateKey(fromKey);
    const to = parseDateKey(toKey);
    if (!from || !to) return NaN;
    return Math.round((to.time - from.time) / MS_PER_DAY);
  }

  /**
   * 期限の状態。期限なしは null、完了済みは 'done'。
   * @param {Todo} todo
   * @param {string} todayKey 今日の "YYYY-MM-DD"
   * @returns {'overdue' | 'today' | 'upcoming' | 'done' | null}
   */
  function getDueStatus(todo, todayKey) {
    if (!todo.dueDate) return null;
    if (todo.completed) return 'done';
    const diff = daysBetween(todayKey, todo.dueDate);
    if (Number.isNaN(diff)) return null;
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    return 'upcoming';
  }

  /**
   * 期限を表示用の文字列にする。
   * 例: 今日 / 明日 / 昨日 / 12/24(木) / 2027/1/4(月)（今年以外は年も付ける）
   */
  function formatDueDate(dueKey, todayKey) {
    const due = parseDateKey(dueKey);
    const today = parseDateKey(todayKey);
    if (!due || !today) return '';
    const diff = Math.round((due.time - today.time) / MS_PER_DAY);
    if (diff === 0) return '今日';
    if (diff === 1) return '明日';
    if (diff === -1) return '昨日';
    const monthDay = `${due.month}/${due.day}(${WEEKDAYS[due.weekday]})`;
    return due.year === today.year ? monthDay : `${due.year}/${monthDay}`;
  }

  // ------------------------------------------------------------ TODO の操作

  /**
   * TODO を 1 件作る。タイトルが空なら null。
   * @param {string} title
   * @param {{ dueDate?: string | null, id?: string, now?: number }} [options]
   * @returns {Todo | null}
   */
  function createTodo(title, options = {}) {
    const normalized = normalizeTitle(title);
    if (!normalized) return null;
    return {
      id: options.id ?? generateId(),
      title: normalized,
      completed: false,
      dueDate: normalizeDueDate(options.dueDate),
      createdAt: options.now ?? Date.now(),
    };
  }

  /** 一覧の先頭に TODO を追加する。タイトルが空なら何もしない。 */
  function addTodo(todos, title, options) {
    const todo = createTodo(title, options);
    return todo ? [todo, ...todos] : todos;
  }

  /**
   * TODO の内容を変更する。空のタイトルは無視して元のタイトルを残す。
   * @param {Todo[]} todos
   * @param {string} id
   * @param {{ title?: string, dueDate?: string | null, completed?: boolean }} changes
   */
  function updateTodo(todos, id, changes) {
    const index = todos.findIndex((todo) => todo.id === id);
    if (index === -1) return todos;

    const current = todos[index];
    const updated = { ...current };
    if ('title' in changes) {
      const title = normalizeTitle(changes.title);
      if (title) updated.title = title;
    }
    if ('dueDate' in changes) updated.dueDate = normalizeDueDate(changes.dueDate);
    if ('completed' in changes) updated.completed = Boolean(changes.completed);

    if (
      updated.title === current.title &&
      updated.dueDate === current.dueDate &&
      updated.completed === current.completed
    ) {
      return todos;
    }
    const next = todos.slice();
    next[index] = updated;
    return next;
  }

  /** 完了状態を切り替える。 */
  function toggleTodo(todos, id) {
    const target = todos.find((todo) => todo.id === id);
    return target ? updateTodo(todos, id, { completed: !target.completed }) : todos;
  }

  function removeTodo(todos, id) {
    const next = todos.filter((todo) => todo.id !== id);
    return next.length === todos.length ? todos : next;
  }

  /** 完了済みの TODO をすべて取り除く。 */
  function clearCompleted(todos) {
    const next = todos.filter((todo) => !todo.completed);
    return next.length === todos.length ? todos : next;
  }

  // ------------------------------------------------------- 表示・集計

  /** @returns {Filter} 不明な値は 'all' */
  function normalizeFilter(value) {
    return FILTERS.includes(value) ? value : 'all';
  }

  function filterTodos(todos, filter) {
    switch (normalizeFilter(filter)) {
      case 'active':
        return todos.filter((todo) => !todo.completed);
      case 'completed':
        return todos.filter((todo) => todo.completed);
      default:
        return todos;
    }
  }

  function getStats(todos) {
    const completed = todos.reduce((count, todo) => count + (todo.completed ? 1 : 0), 0);
    return { total: todos.length, active: todos.length - completed, completed };
  }

  // ------------------------------------------------------------ 保存形式

  function serialize(todos) {
    return JSON.stringify(todos);
  }

  /** 保存データの 1 件を検証し、正しい形の Todo にする。使えないものは null。 */
  function sanitizeTodo(value) {
    if (!value || typeof value !== 'object') return null;
    if (typeof value.id !== 'string' || value.id === '') return null;
    const title = normalizeTitle(value.title);
    if (!title) return null;
    return {
      id: value.id,
      title,
      completed: value.completed === true,
      dueDate: normalizeDueDate(value.dueDate),
      createdAt: Number.isFinite(value.createdAt) ? value.createdAt : 0,
    };
  }

  /**
   * 保存データ（JSON 文字列）を読み込む。
   * 壊れたデータや不正な要素、重複した ID は取り除く。
   * @returns {Todo[]}
   */
  function deserialize(json) {
    if (!json) return [];
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      return [];
    }
    if (!Array.isArray(data)) return [];

    const seen = new Set();
    const todos = [];
    for (const item of data) {
      const todo = sanitizeTodo(item);
      if (todo && !seen.has(todo.id)) {
        seen.add(todo.id);
        todos.push(todo);
      }
    }
    return todos;
  }

  /**
   * incoming のうち previous と内容が同じ要素は previous 側のオブジェクトに差し替える。
   * 別タブでの変更を読み込んだとき、変わっていない行を描き直さずに済むようにするため。
   */
  function reuseUnchanged(previous, incoming) {
    const byId = new Map(previous.map((todo) => [todo.id, todo]));
    return incoming.map((todo) => {
      const old = byId.get(todo.id);
      const same =
        old &&
        old.title === todo.title &&
        old.completed === todo.completed &&
        old.dueDate === todo.dueDate &&
        old.createdAt === todo.createdAt;
      return same ? old : todo;
    });
  }

  return Object.freeze({
    FILTERS,
    createTodo,
    addTodo,
    updateTodo,
    toggleTodo,
    removeTodo,
    clearCompleted,
    normalizeFilter,
    filterTodos,
    getStats,
    toDateKey,
    isValidDateKey,
    daysBetween,
    getDueStatus,
    formatDueDate,
    serialize,
    deserialize,
    reuseUnchanged,
  });
});
